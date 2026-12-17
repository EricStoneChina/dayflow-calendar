import Darwin
import Foundation

@MainActor
final class CalendarExchange {
    private static let maxRequestBytes = 32 * 1024
    private static let requestSuffix = ".request.json"
    private static let responseSuffix = ".response.json"
    private let directory: URL
    private var watcher: (any DispatchSourceFileSystemObject)?
    private var lockDescriptor: Int32 = -1
    private var session: String?
    private var processing = false
    private var scanAgain = false
    private var handle: ((String, Double) async -> String)?

    var isRunning: Bool { session != nil }
    private var sessionURL: URL { directory.appendingPathComponent("session.json") }

    init(directory: URL = FileManager.default.temporaryDirectory.appendingPathComponent("dayflow-mcp", isDirectory: true)) {
        self.directory = directory
    }

    func start(handler: @escaping (String, Double) async -> String) throws {
        guard !isRunning else { return }
        guard mkdir(directory.path, 0o700) == 0 || errno == EEXIST else { throw CocoaError(.fileWriteNoPermission) }
        var info = stat()
        guard lstat(directory.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR,
              info.st_uid == getuid(), info.st_mode & 0o077 == 0 else {
            throw CocoaError(.fileWriteNoPermission)
        }

        let descriptor = open(directory.appendingPathComponent("server.lock").path, O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw CocoaError(.fileWriteNoPermission) }
        guard flock(descriptor, LOCK_EX | LOCK_NB) == 0 else {
            close(descriptor)
            throw CocoaError(.fileLocking)
        }
        lockDescriptor = descriptor

        let directoryDescriptor = open(directory.path, O_EVTONLY | O_CLOEXEC | O_DIRECTORY | O_NOFOLLOW)
        guard directoryDescriptor >= 0 else {
            stop()
            throw CocoaError(.fileReadNoPermission)
        }

        let nextSession = UUID().uuidString
        let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: directoryDescriptor, eventMask: [.write, .rename, .delete], queue: .main)
        source.setCancelHandler { close(directoryDescriptor) }
        source.setEventHandler { [weak self] in
            // The source is configured to run on the main queue.
            MainActor.assumeIsolated { self?.drain() }
        }
        watcher = source
        source.activate()

        do {
            removeExchangeFiles()
            let state = try JSONSerialization.data(withJSONObject: ["session": nextSession, "pid": getpid()])
            try state.write(to: sessionURL, options: .atomic)
            handle = handler
            session = nextSession
            drain()
        } catch {
            stop()
            throw error
        }
    }

    func stop() {
        session = nil
        handle = nil
        processing = false
        scanAgain = false
        watcher?.cancel()
        watcher = nil
        if lockDescriptor >= 0 {
            try? FileManager.default.removeItem(at: sessionURL)
            removeExchangeFiles()
            close(lockDescriptor)
            lockDescriptor = -1
        }
    }

    private func exchangeFiles() -> [URL] {
        (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []
    }

    private func requestID(_ url: URL, suffix: String) -> String? {
        let filename = url.lastPathComponent
        guard filename.hasSuffix(suffix) else { return nil }
        let id = String(filename.dropLast(suffix.count))
        return UUID(uuidString: id) == nil ? nil : id
    }

    private func removeExchangeFiles() {
        for file in exchangeFiles() where requestID(file, suffix: Self.requestSuffix) != nil || requestID(file, suffix: Self.responseSuffix) != nil {
            _ = unlink(file.path)
        }
    }

    private func drain() {
        guard let session, let handle else { return }
        if processing {
            scanAgain = true
            return
        }
        processing = true
        Task { @MainActor [self] in
            for file in exchangeFiles() {
                guard self.session == session else { return }
                guard let id = requestID(file, suffix: Self.requestSuffix), let request = takeRequest(file) else { continue }
                guard request.session == session, request.expiresAt > Date().timeIntervalSince1970 * 1000 else { continue }

                let response = await handle(request.command, request.expiresAt)
                guard self.session == session else { return }
                guard request.expiresAt > Date().timeIntervalSince1970 * 1000 else { continue }
                let reply = directory.appendingPathComponent(id + Self.responseSuffix)
                try? Data(response.utf8).write(to: reply, options: .atomic)
                DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
                    _ = unlink(reply.path)
                }
            }
            guard self.session == session else { return }
            processing = false
            if scanAgain {
                scanAgain = false
                drain()
            }
        }
    }

    private struct Request: Decodable {
        let session: String
        let expiresAt: Double
        let command: String
    }

    private func takeRequest(_ file: URL) -> Request? {
        var info = stat()
        guard lstat(file.path, &info) == 0 else { return nil }
        // Removing a request before executing ensures each file is handled at most once.
        defer { _ = unlink(file.path) }
        guard info.st_mode & S_IFMT == S_IFREG, info.st_size <= Self.maxRequestBytes,
              let input = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? input.close() }
        guard let data = try? input.read(upToCount: Self.maxRequestBytes + 1),
              data.count <= Self.maxRequestBytes else { return nil }
        return try? JSONDecoder().decode(Request.self, from: data)
    }
}
