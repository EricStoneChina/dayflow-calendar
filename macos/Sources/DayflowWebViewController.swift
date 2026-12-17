import AppKit
import WebKit

@MainActor
final class DayflowWebViewController: NSViewController, WKNavigationDelegate, WKUIDelegate {
    private static let initialURL = URL(string: "dayflow://app/index.html")!
    private static let calendarAccessPreference = "calendarAccessEnabled"

    private let notificationManager: NotificationManager
    private let schemeHandler = DayflowSchemeHandler()
    private let calendarExchange: CalendarExchange
    private let registrationProvider: () -> MCPRegistration
    private let websiteDataStore: WKWebsiteDataStore
    private var chatGPTURL: URL? {
        let home = FileManager.default.homeDirectoryForCurrentUser
        return [URL(fileURLWithPath:"/Applications/ChatGPT.app"),home.appendingPathComponent("Applications/ChatGPT.app")]
            .first { FileManager.default.fileExists(atPath:$0.path) }
    }
    private var dayflowWebView: WKWebView?
    private var checkingMCP = false
    private var generating = false
    private var isBridgeReady = false
    private var calendarAccessError: String?
    private var queuedNativeActions: [NativeAction] = []

    init(notificationManager: NotificationManager, calendarExchange: CalendarExchange = CalendarExchange(),
         websiteDataStore: WKWebsiteDataStore = .default(), registrationProvider: @escaping () -> MCPRegistration = MCPRegistration.local) {
        self.notificationManager = notificationManager
        self.calendarExchange = calendarExchange
        self.websiteDataStore = websiteDataStore
        self.registrationProvider = registrationProvider
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("DayflowWebViewController does not support NSCoder")
    }

    override func loadView() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = websiteDataStore
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.setURLSchemeHandler(schemeHandler, forURLScheme: "dayflow")
        configuration.userContentController.add(
            ScriptMessageProxy(target: self),
            name: "dayflow"
        )

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.allowsMagnification = true
        dayflowWebView = webView
        view = webView
    }

    func loadInitialApp() {
        loadAppURL(Self.initialURL)
    }

    func loadExternalURL(_ url: URL) {
        guard url.scheme?.lowercased() == "dayflow" else { return }
        var destination = URLComponents(url: Self.initialURL, resolvingAgainstBaseURL: false)
        destination?.percentEncodedQuery = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQuery
        loadAppURL(destination?.url ?? Self.initialURL)
    }

    private func loadAppURL(_ url: URL) {
        isBridgeReady = false
        _ = dayflowWebView?.load(URLRequest(url: url))
    }

    func stopCalendarAccess() {
        calendarExchange.stop()
    }

    func dispatchNativeAction(_ action: NativeAction) {
        guard isBridgeReady else {
            queuedNativeActions.append(action)
            return
        }
        deliverNativeAction(action)
    }

    private func flushNativeActions() {
        let actions = queuedNativeActions
        queuedNativeActions.removeAll()
        for action in actions {
            deliverNativeAction(action)
        }
    }

    private func deliverNativeAction(_ action: NativeAction) {
        guard let webView = dayflowWebView else { return }
        do {
            let data = try JSONSerialization.data(withJSONObject: action.jsonObject)
            guard let detailJSON = String(data: data, encoding: .utf8) else { return }
            let script = "window.dispatchEvent(new CustomEvent('dayflow:native-action',{detail:\(detailJSON)}));"
            webView.evaluateJavaScript(script) { _, error in
                if let error {
                    NSLog("Dayflow native action delivery failed: \(error.localizedDescription)")
                }
            }
        } catch {
            NSLog("Dayflow native action encoding failed: \(error.localizedDescription)")
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }

        switch url.scheme?.lowercased() {
        case "http", "https":
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
        case "dayflow", "about":
            decisionHandler(.allow)
        default:
            if navigationAction.navigationType == .linkActivated {
                NSWorkspace.shared.open(url)
            }
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        isBridgeReady = false
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        if url.scheme?.lowercased() == "dayflow" {
            loadExternalURL(url)
        } else if let scheme = url.scheme?.lowercased(), ["http", "https", "mailto"].contains(scheme) {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "Dayflow"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        let completion: (NSApplication.ModalResponse) -> Void = { _ in completionHandler() }
        if let window = view.window {
            alert.beginSheetModal(for: window, completionHandler: completion)
        } else {
            completion(alert.runModal())
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "Dayflow"
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: "继续")
        alert.addButton(withTitle: "取消")
        let completion: (NSApplication.ModalResponse) -> Void = { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
        if let window = view.window {
            alert.beginSheetModal(for: window, completionHandler: completion)
        } else {
            completion(alert.runModal())
        }
    }

    fileprivate func handleScriptMessage(_ message: WKScriptMessage) {
        guard message.name == "dayflow" else { return }
        guard let body = message.body as? [String: Any],
              let id = body["id"] as? String,
              !id.isEmpty,
              let type = body["type"] as? String else {
            NSLog("Dayflow ignored a malformed script message")
            return
        }
        guard let payload = body["payload"] as? [String: Any] else {
            reply(id: id, result: ["error": "payload must be an object"])
            return
        }

        switch type {
        case "app.ready":
            guard isAppFrame(message.frameInfo) else { return }
            isBridgeReady = true
            if let window = message.webView?.window as? DayflowWindow {
                window.updateControlInsets(fullScreen:window.styleMask.contains(.fullScreen))
            }
            if UserDefaults.standard.bool(forKey: Self.calendarAccessPreference) {
                startCalendarAccess()
            }
            reply(id: id, result: ["status": "ready"])
            flushNativeActions()
        case "window.drag":
            guard isBridgeReady, isAppFrame(message.frameInfo), message.webView === dayflowWebView else { return }
            (message.webView?.window as? DayflowWindow)?.beginHeaderDrag()
            reply(id:id, result:[:])
        case "planner.status", "planner.configure", "planner.forget", "planner.generate":
            guard isBridgeReady, isAppFrame(message.frameInfo), message.webView === dayflowWebView else {
                reply(id: id, result: ["error":"请重新打开 Dayflow 后重试。"])
                return
            }
            do {
                if type == "planner.generate" {
                    guard !generating, let text = payload["text"] as? String else {
                        throw PlannerError("请等待上次请求完成。")
                    }
                    let key = try PlannerKey.read()
                    generating = true
                    Task { @MainActor [weak self] in
                        defer { self?.generating = false }
                        do {
                            let json = try await GPTPlanner.generate(text: text, key: key)
                            self?.reply(id: id, result: ["plan":json])
                        } catch {
                            self?.reply(id: id, result: ["error":error.localizedDescription])
                        }
                    }
                } else {
                    if type == "planner.configure" { try PlannerKey.prompt() }
                    if type == "planner.forget" { try PlannerKey.forget() }
                    reply(id: id, result: ["configured":try PlannerKey.exists()])
                }
            } catch {
                reply(id: id, result: ["error":error.localizedDescription])
            }
        case "mcp.status", "mcp.connect", "mcp.test":
            guard isBridgeReady, isAppFrame(message.frameInfo), message.webView === dayflowWebView,
                  !checkingMCP else {
                reply(id:id, result:["error":"请等待上次检查完成。"])
                return
            }
            checkingMCP = true
            Task { @MainActor [weak self] in
                guard let self else { return }
                defer { self.checkingMCP = false }
                let registration = self.registrationProvider()
                let status = await Task.detached { registration.inspect(register: type == "mcp.connect") }.value
                guard self.isBridgeReady else { return }
                if type == "mcp.connect", status.state == "bound" {
                    self.startCalendarAccess()
                    UserDefaults.standard.set(self.calendarExchange.isRunning, forKey: Self.calendarAccessPreference)
                }
                var result = self.calendarAccessStatus()
                result["state"] = status.state
                result["hasChatGPT"] = self.chatGPTURL != nil
                result["message"] = status.message
                result["node"] = status.node
                if registration.installed { result["bridge"] = registration.bridge }
                if (type == "mcp.test" || type == "mcp.connect"), status.state == "bound", self.calendarExchange.isRunning {
                    result["verified"] = await Task.detached { registration.probe() }.value
                }
                self.reply(id:id, result:result)
            }
        case "mcp.openClient":
            guard isBridgeReady, isAppFrame(message.frameInfo), message.webView === dayflowWebView,
                  let app = chatGPTURL else {
                reply(id:id, result:["opened":false])
                return
            }
            Task { @MainActor [weak self] in
                let running = try? await NSWorkspace.shared.openApplication(at:app, configuration:.init())
                self?.reply(id:id, result:["opened":running != nil])
            }
        case "calendar.accessStatus":
            guard isAppFrame(message.frameInfo) else { return }
            reply(id: id, result: calendarAccessStatus())
        case "calendar.setAccess":
            guard isAppFrame(message.frameInfo), let enabled = payload["enabled"] as? Bool else { return }
            if enabled {
                startCalendarAccess()
            } else {
                stopCalendarAccess()
                calendarAccessError = nil
            }
            UserDefaults.standard.set(calendarExchange.isRunning, forKey: Self.calendarAccessPreference)
            reply(id: id, result: calendarAccessStatus())
        case "notifications.getPermission":
            notificationManager.getPermission { @MainActor [weak self] permission in
                self?.reply(id: id, result: ["permission": permission.rawValue])
            }
        case "notifications.requestPermission":
            notificationManager.requestPermission { @MainActor [weak self] permission, error in
                if let error {
                    self?.reply(id: id, result: ["error": error])
                } else if let permission {
                    self?.reply(id: id, result: ["permission": permission.rawValue])
                } else {
                    self?.reply(id: id, result: ["error": "Permission request did not complete"])
                }
            }
        case "notifications.reconcile":
            do {
                let items = try notificationManager.parseScheduleItems(payload: payload)
                notificationManager.reconcile(items: items) { @MainActor [weak self] outcome in
                    if let error = outcome.error {
                        self?.reply(id: id, result: ["error": error])
                    } else {
                        self?.reply(id: id, result: ["status": "scheduled", "count": outcome.count])
                    }
                }
            } catch {
                reply(id: id, result: ["error": error.localizedDescription])
            }
        case "notifications.test":
            notificationManager.scheduleTest { @MainActor [weak self] error in
                if let error {
                    self?.reply(id: id, result: ["error": error])
                } else {
                    self?.reply(id: id, result: ["status": "scheduled"])
                }
            }
        case "notifications.openSettings":
            if notificationManager.openNotificationSettings() {
                reply(id: id, result: ["status": "opened"])
            } else {
                reply(id: id, result: ["error": "Unable to open notification settings"])
            }
        case "clipboard.copy":
            guard isAppFrame(message.frameInfo), let text = payload["text"] as? String else { return }
            NSPasteboard.general.clearContents()
            reply(id:id, result:["copied": NSPasteboard.general.setString(text, forType: .string)])
        case "files.save":
            saveFile(id: id, payload: payload)
        default:
            reply(id: id, result: ["error": "Unsupported message type: \(type)"])
        }
    }

    private func isAppFrame(_ frame: WKFrameInfo) -> Bool {
        frame.isMainFrame && frame.request.url?.scheme == "dayflow" && frame.request.url?.host == "app"
    }

    private func calendarAccessStatus() -> [String: Any] {
        var status: [String: Any] = ["enabled": calendarExchange.isRunning]
        if let calendarAccessError { status["error"] = calendarAccessError }
        return status
    }

    private func startCalendarAccess() {
        do {
            try calendarExchange.start { [weak self] command, expiresAt in
                guard let self else { return #"{"error":"Dayflow is closed."}"# }
                return await self.dispatchCalendarCommand(command, expiresAt: expiresAt)
            }
            calendarAccessError = nil
        } catch {
            calendarAccessError = "无法开启日历访问。请确认只运行一个 Dayflow，再试一次。"
        }
    }

    private func dispatchCalendarCommand(_ command: String, expiresAt: Double) async -> String {
        guard isBridgeReady, calendarExchange.isRunning, let webView = dayflowWebView,
              webView.url?.scheme == "dayflow", webView.url?.host == "app" else {
            return #"{"error":"Open Dayflow and wait for the calendar to finish loading."}"#
        }
        let script = """
            if (Date.now() >= expiresAt) return JSON.stringify({ error: 'The calendar request expired.' });
            if (typeof window.__dayflowCalendarCommand !== 'function') {
                return JSON.stringify({ error: 'Dayflow is still loading.' });
            }
            return JSON.stringify(window.__dayflowCalendarCommand(JSON.parse(command)));
            """
        do {
            let result = try await webView.callAsyncJavaScript(script, arguments: ["command": command, "expiresAt": expiresAt], in: nil, contentWorld: .page)
            return result as? String ?? #"{"error":"Dayflow could not return the calendar result."}"#
        } catch {
            return #"{"error":"Dayflow could not complete the calendar request. Check the calendar before retrying a write."}"#
        }
    }

    private func reply(id: String, result: [String: Any]) {
        guard let webView = dayflowWebView else { return }
        do {
            let idData = try JSONSerialization.data(withJSONObject: id, options: .fragmentsAllowed)
            let resultData = try JSONSerialization.data(withJSONObject: result)
            guard let idJSON = String(data: idData, encoding: .utf8),
                  let resultJSON = String(data: resultData, encoding: .utf8) else {
                throw NSError(domain: "com.dayflow.app.bridge", code: 1)
            }
            let script = "window.__dayflowNativeResolve(\(idJSON),\(resultJSON));"
            webView.evaluateJavaScript(script) { _, error in
                if let error {
                    NSLog("Dayflow bridge reply failed: \(error.localizedDescription)")
                }
            }
        } catch {
            NSLog("Dayflow bridge response encoding failed: \(error.localizedDescription)")
        }
    }

    private func saveFile(id: String, payload: [String: Any]) {
        guard let filename = payload["filename"] as? String,
              let base64 = payload["base64"] as? String,
              payload["mimeType"] is String else {
            reply(id: id, result: ["error": "filename, base64 and mimeType are required"])
            return
        }
        guard let data = Data(base64Encoded: base64) else {
            reply(id: id, result: ["error": "Invalid base64 data"])
            return
        }

        let panel = NSSavePanel()
        panel.title = "保存文件"
        panel.prompt = "保存"
        panel.nameFieldStringValue = Self.safeFilename(filename)
        panel.canCreateDirectories = true

        let completion: (NSApplication.ModalResponse) -> Void = { [weak self, weak panel] response in
            guard let self else { return }
            guard response == .OK else {
                self.reply(id: id, result: ["saved": false])
                return
            }
            guard let url = panel?.url else {
                self.reply(id: id, result: ["error": "No destination was selected"])
                return
            }
            do {
                try data.write(to: url, options: .atomic)
                self.reply(id: id, result: ["saved": true, "path": url.path])
            } catch {
                self.reply(id: id, result: ["error": error.localizedDescription])
            }
        }

        if let window = view.window {
            panel.beginSheetModal(for: window, completionHandler: completion)
        } else {
            panel.begin(completionHandler: completion)
        }
    }

    private static func safeFilename(_ filename: String) -> String {
        let invalid = CharacterSet(charactersIn: "/\\").union(.controlCharacters)
        var safe = filename.components(separatedBy: invalid).joined(separator: "_")
        safe = safe.trimmingCharacters(in: .whitespacesAndNewlines)
        if safe.isEmpty || safe == "." || safe == ".." {
            safe = "Dayflow-export"
        }
        if safe.count > 240 {
            safe = String(safe.suffix(240))
        }
        return safe
    }
}

@MainActor
private final class ScriptMessageProxy: NSObject, WKScriptMessageHandler {
    private weak var target: DayflowWebViewController?

    init(target: DayflowWebViewController) {
        self.target = target
        super.init()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        target?.handleScriptMessage(message)
    }
}
