import AppKit
import WebKit

// Test the real renderer, Swift handler, bundled bridge and CLI together.
// Both registration and the calendar exchange are isolated from the user.
@main
@MainActor
struct NativeConnectionHarness {
    static func main() async throws {
        _ = NSApplication.shared
        let root = Bundle.main.bundleURL.deletingLastPathComponent()
        let profile = root.appendingPathComponent("test-profile")
        let exchangeDir = root.appendingPathComponent("test-exchange")
        guard Bundle.main.bundleIdentifier == "com.dayflow.native-connect-test",
              root.lastPathComponent.hasPrefix("dayflow-native."),
              ProcessInfo.processInfo.environment["CODEX_HOME"] == profile.path,
              ProcessInfo.processInfo.environment["DAYFLOW_MCP_DIRECTORY"] == exchangeDir.path else {
            print("Refusing to run outside the temporary test bundle"); exit(1)
        }
        let config = profile.appendingPathComponent("config.toml")
        precondition(!FileManager.default.fileExists(atPath:config.path))
        let local = MCPRegistration.local()
        guard local.cli != nil, !local.nodes.isEmpty else { print("Requires a local Codex CLI and Node runtime"); exit(1) }
        let registration = MCPRegistration(cli:local.cli, nodes:local.nodes, bridge:local.bridge, installed:true)
        UserDefaults.standard.removeObject(forKey:"calendarAccessEnabled")
        defer { UserDefaults.standard.removeObject(forKey:"calendarAccessEnabled") }
        for launch in 1...2 {
            let controller = DayflowWebViewController(notificationManager:NotificationManager(),
                calendarExchange:CalendarExchange(directory:exchangeDir), websiteDataStore:.nonPersistent(),
                registrationProvider:{ registration })
            let view = controller.view as! WKWebView
            view.setFrameSize(NSSize(width:980,height:680))
            if #available(macOS 14.0, *) { view.configuration.preferences.inactiveSchedulingPolicy = .none }
            controller.loadInitialApp()
            let script = #"""
              const find = name => [...document.querySelectorAll('button')].find(el=>el.textContent.trim()===name)
              const wait = async (f) => {
                for(let i=0;i<140;i++){ if(f()) return; await new Promise(resolve=>setTimeout(resolve,100)) }
                throw Error(document.querySelector('.mcp-dialog')?.innerText || 'Connection entry did not load')
              }
              await wait(()=>document.querySelector('.mcp-entry'))
              document.querySelector('.mcp-entry').click()
              const action = launch === 1 ? '一键绑定并开启' : '测试连接'
              await wait(()=>find(action) && !find(action).disabled)
              find(action).click()
              await wait(()=>document.querySelector('.mcp-success'))
              if(launch===2){
                find('暂停访问').click()
                await wait(()=>find('恢复访问'))
              }
              return true
            """#
            do {
                for _ in 0..<200 {
                    if !view.isLoading && view.url?.host == "app" { break }
                    try await Task.sleep(for:.milliseconds(50))
                }
                let result = try await view.callAsyncJavaScript(script,arguments:["launch":launch],in:nil,contentWorld:.page)
                guard result as? Bool == true, UserDefaults.standard.bool(forKey:"calendarAccessEnabled") == (launch == 1),
                      FileManager.default.fileExists(atPath:config.path) else { exit(4) }
            } catch {
                print("FAIL:",(error as NSError).userInfo)
                exit(1)
            }
            controller.stopCalendarAccess()
        }
        print("PASS: installed-style native UI to local CLI, real MCP context probe, reopen, restore and pause under an isolated test profile")
    }
}
