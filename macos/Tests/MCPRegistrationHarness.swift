import Foundation

@main
struct RegistrationTests {
    @MainActor
    static func main() async throws {
        let args = CommandLine.arguments
        let root = URL(fileURLWithPath: args[0]).deletingLastPathComponent()
        let profile = root.appendingPathComponent("test-profile")
        let exchangePath = root.appendingPathComponent("test-exchange")
        precondition(root.lastPathComponent.hasPrefix("dayflow-registration."))
        precondition(ProcessInfo.processInfo.environment["CODEX_HOME"] == profile.path)
        precondition(ProcessInfo.processInfo.environment["DAYFLOW_MCP_DIRECTORY"] == exchangePath.path)
        let config = profile.appendingPathComponent("config.toml")
        let registration = MCPRegistration(cli: args[1], nodes: [args[2]], bridge: args[3], installed: true)
        let uninstalled = MCPRegistration(cli: args[1], nodes: [args[2]], bridge: args[3], installed: false)
        precondition(uninstalled.inspect(register: true).state == "install")
        precondition(registration.inspect().state == "missing")
        precondition(!FileManager.default.fileExists(atPath: config.path))
        precondition(registration.inspect(register: true).state == "bound")
        let original = try Data(contentsOf: config)
        precondition(registration.inspect(register: true).state == "bound")
        let repeated = try Data(contentsOf: config)
        precondition(original == repeated)
        let exchange = CalendarExchange(directory: exchangePath)
        var calls = 0
        try exchange.start { raw, _ in
            let json = try! JSONSerialization.jsonObject(with: Data(raw.utf8)) as! [String:Any]
            precondition(json["name"] as? String == "get_calendar_context")
            calls += 1
            return #"{"result":{"calendars":[],"timeZone":"UTC"}}"#
        }
        let worked = await Task.detached { registration.probe() }.value
        precondition(worked && calls == 1)
        exchange.stop()
        precondition(!registration.probe())
        for (text, status) in [
            ("[mcp_servers.dayflow]\ncommand=\"/bin/false\"\nargs=[]\n", "conflict"),
            (String(decoding:original,as:UTF8.self) + "\nenabled=false\n", "disabled"),
            ("[broken", "error")
        ] {
            let input = Data(text.utf8)
            try input.write(to:config)
            let actual = registration.inspect(register:true)
            precondition(actual.state == status, "Expected \(status) got \(actual)")
            let remaining = try Data(contentsOf:config)
            precondition(input == remaining)
        }
        print("PASS: isolated MCP registration, idempotence, live read-only probe, disabled, conflicting and invalid profiles")
    }
}
