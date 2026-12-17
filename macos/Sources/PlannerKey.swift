import AppKit
import Security

// The web view can request a native prompt, but never receives the credential.
@MainActor
enum PlannerKey {
    private static var query: [String:Any] {
        [kSecClass as String:kSecClassGenericPassword,
         kSecAttrService as String:"com.dayflow.app.openai",
         kSecAttrAccount as String:"OpenAI API"]
    }

    private static func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else { throw PlannerError("无法访问 macOS 钥匙串。请检查是否已解锁并允许 Dayflow 访问。") }
    }

    static func exists() throws -> Bool {
        var request = query
        request[kSecReturnAttributes as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &item)
        if status == errSecItemNotFound { return false }
        try check(status)
        return true
    }

    static func read() throws -> String {
        var request = query
        request[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &item)
        if status == errSecItemNotFound { throw PlannerError("请先设置 OpenAI API 密钥。") }
        try check(status)
        guard let data = item as? Data, let key = String(data:data,encoding:.utf8) else {
            throw PlannerError("密钥读取失败，请重新设置。")
        }
        return key
    }

    static func prompt() throws {
        let alert = NSAlert()
        alert.messageText = "设置 OpenAI API 密钥"
        alert.informativeText = "密钥仅保存在这台 Mac 的登录钥匙串。点击生成日程时，Dayflow 会直接向 OpenAI 发送输入内容、当前时间与时区。API 单独计费。"
        let field = NSSecureTextField(frame: NSRect(x:0,y:0,width:360,height:26))
        field.placeholderString = "sk-…"
        alert.accessoryView = field
        alert.addButton(withTitle: "存入钥匙串")
        alert.addButton(withTitle: "取消")
        alert.window.initialFirstResponder = field
        defer { field.stringValue = "" }
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let key = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard key.hasPrefix("sk-"), (15...1024).contains(key.count), key.allSatisfy({$0.isASCII && !$0.isWhitespace}) else {
            throw PlannerError("请粘贴完整的 OpenAI API 密钥。")
        }
        let attributes: [String:Any] = [kSecValueData as String:Data(key.utf8)]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var entry = query
            entry[kSecValueData as String] = Data(key.utf8)
            entry[kSecAttrLabel as String] = "Dayflow · OpenAI API"
            try check(SecItemAdd(entry as CFDictionary,nil))
        } else { try check(status) }
    }

    static func forget() throws {
        let alert = NSAlert()
        alert.messageText = "从本机钥匙串移除 Dayflow 的密钥？"
        alert.informativeText = "这不会注销 OpenAI 平台上的密钥，也不会影响日程。"
        alert.addButton(withTitle:"移除")
        alert.addButton(withTitle:"取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let result = SecItemDelete(query as CFDictionary)
        if result != errSecItemNotFound { try check(result) }
    }
}
