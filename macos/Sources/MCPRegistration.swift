import Foundation

// Only fixed local executables and the current bundle's bridge are candidates.
// No command, path or process arguments are accepted from the WebView.
struct MCPRegistration: Sendable {
    let cli: String?
    let nodes: [String]
    let bridge: String
    let installed: Bool

    struct Status: Sendable {
        let state: String
        let message: String
        let node: String?
    }

    static func local() -> Self {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let roots = ["/Applications", home + "/Applications"]
        let bundle = Bundle.main.bundlePath
        let clients = roots.flatMap { root in
            [root + "/ChatGPT.app/Contents/Resources", root + "/Codex.app/Contents/Resources"]
        }
        let commands = clients.flatMap { base in
            [base + "/codex-cli/CodexCLI.app/Contents/MacOS/codex", base + "/codex"]
        } + ["/opt/homebrew/bin/codex", "/usr/local/bin/codex", home + "/.local/bin/codex"]
        let runtimes = [home + "/.local/bin/node", "/opt/homebrew/bin/node", "/usr/local/bin/node"]
            + clients.map { $0 + "/node" }
        return Self(
            cli: commands.first(where: FileManager.default.isExecutableFile(atPath:)),
            nodes: runtimes.filter(FileManager.default.isExecutableFile(atPath:)),
            bridge: bundle + "/Contents/Resources/dayflow-mcp.mjs",
            installed: roots.contains { bundle == $0 + "/Dayflow.app" }
        )
    }

    private struct Server: Decodable {
        struct Transport: Decodable {
            let type: String
            let command: String?
            let args: [String]?
        }
        let name: String
        let enabled: Bool
        let transport: Transport
    }

    func inspect(register: Bool = false) -> Status {
        func status(_ state: String, _ message: String = "", node: String? = nil) -> Status {
            Status(state: state, message: message, node: node ?? nodes.first)
        }
        guard installed else {
            return status("install", "请先将 Dayflow 拖入「应用程序」，保持名称为 Dayflow，再从那里打开。")
        }
        guard FileManager.default.isReadableFile(atPath: bridge) else {
            return status("error", "应用内的接入文件缺失。请重新安装完整的 Dayflow。")
        }
        guard let cli else {
            return status("client", "未找到桌面客户端。请安装或更新本机 ChatGPT 或 Codex，打开并登录后再检查。")
        }
        let failed = status("error", "无法读取 MCP 配置。请在桌面客户端的「设置 → MCP 服务器」中检查 dayflow，再点重新检查。")
        guard let result = run(cli, ["mcp", "get", "dayflow", "--json"]) else { return failed }
        if result.code == 0 {
            guard let item = try? JSONDecoder().decode(Server.self, from: result.output),
                  item.name == "dayflow" else { return failed }
            guard item.enabled else {
                return status("disabled", "请在桌面客户端的「设置 → MCP 服务器」中启用 dayflow，再点重新检查。")
            }
            guard item.transport.type == "stdio", item.transport.args == [bridge],
                  let command = item.transport.command, nodes.contains(command) else {
                return status("conflict", "已有同名配置，路径与当前安装不一致，已保留原设置。请核对下方路径，确认旧配置不再使用后，可在客户端移除旧的 dayflow 再绑定。")
            }
            return status("bound", node: command)
        }
        // A failed or unsupported query must never be treated as absence.
        guard result.error.split(separator: "\n").contains("Error: No MCP server named 'dayflow' found.") else { return failed }
        guard let node = nodes.first(where: supportsBridge) else {
            return status("runtime", "没有找到可用的 Node.js。请更新桌面客户端，或安装 Node.js 20 及以上版本后再检查。")
        }
        guard register else { return status("missing", node: node) }
        guard run(cli, ["mcp", "add", "dayflow", "--", node, bridge])?.code == 0 else {
            return status("error", "登记未完成。请检查桌面客户端的 MCP 设置，或使用下方的手动配置。")
        }
        return inspect()
    }

    private func supportsBridge(_ path: String) -> Bool {
        guard let version = run(path, ["--version"]), version.code == 0,
              let string = String(data: version.output, encoding: .utf8), string.hasPrefix("v"),
              let major = Int(string.dropFirst().prefix(while: \.isNumber)) else { return false }
        return major >= 20
    }

    // A read-only round trip. Never trust an executable taken from the CLI
    // configuration unless it also matches a local candidate above.
    func probe() -> Bool {
        let current = inspect()
        guard current.state == "bound", let node = current.node else { return false }
        let request = #"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_calendar_context","arguments":{}}}"#
        guard let reply = run(node, [bridge], input: request + "\n", timeout: 15), reply.code == 0,
              let json = try? JSONSerialization.jsonObject(with: reply.output) as? [String:Any],
              let result = json["result"] as? [String:Any], result["isError"] as? Bool != true,
              let data = result["structuredContent"] as? [String:Any] else { return false }
        return data["calendars"] is [Any] && data["timeZone"] is String
    }

    private struct Output {
        let code: Int32
        let output: Data
        let error: String
    }

    // Called on a worker task. Use a deadline even if a subprocess stalls.
    private func run(_ path: String, _ arguments: [String], input: String? = nil, timeout: Int = 5) -> Output? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath:path)
        process.arguments = arguments
        process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        environment.removeValue(forKey:"NODE_OPTIONS")
        process.environment = environment
        let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        process.standardInput = stdin
        process.standardOutput = stdout
        process.standardError = stderr
        let done = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in done.signal() }
        do {
            if let input { try stdin.fileHandleForWriting.write(contentsOf: Data(input.utf8)) }
            try stdin.fileHandleForWriting.close()
            try process.run()
        } catch { return nil }
        if done.wait(timeout: .now() + .seconds(timeout)) == .timedOut {
            if process.isRunning { process.terminate() }
            if done.wait(timeout: .now() + .milliseconds(600)) == .timedOut, process.isRunning {
                kill(process.processIdentifier, SIGKILL)
            }
            return nil
        }
        let output = stdout.fileHandleForReading.readDataToEndOfFile()
        let error = stderr.fileHandleForReading.readDataToEndOfFile()
        return Output(code:process.terminationStatus, output:output, error:String(decoding:error, as:UTF8.self))
    }
}
