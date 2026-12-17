import Foundation

@main
struct CalendarExchangeHarness {
    @MainActor
    static func main() async throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let exchange = CalendarExchange(directory: directory)
        try exchange.start { command, _ in
            FileHandle.standardOutput.write(Data((command + "\n").utf8))
            return readLine() ?? #"{"error":"The test handler closed."}"#
        }
        FileHandle.standardOutput.write(Data("ready\n".utf8))
        while true {
            try await Task.sleep(for: .seconds(60))
        }
    }
}
