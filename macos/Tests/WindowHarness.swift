import AppKit
import WebKit

// Uses the actual window style with an independent, nonpersistent WKWebView.
// Capture drag hand-off without sending any mouse events to the desktop.
@MainActor
private final class TestWindow: DayflowWindow {
    var receivedDrag = false
    override func performDrag(with event: NSEvent) {
        receivedDrag = event.type == .leftMouseDown && event.window === self
    }
}

@main
@MainActor
final class WindowHarness: NSObject, WKScriptMessageHandler {
    var ready = false
    var dragRequests = 0

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String:Any], let id = body["id"] as? String,
              let type = body["type"] as? String else { return }
        var result: [String:Any] = [:]
        if type == "app.ready" { ready = true }
        if type == "window.drag" {
            dragRequests += 1
            (message.webView?.window as? DayflowWindow)?.beginHeaderDrag()
        }
        if type == "notifications.getPermission" { result["permission"] = "denied" }
        if type == "mcp.status" { result = ["state":"missing","enabled":false] }
        message.webView?.callAsyncJavaScript("window.__dayflowNativeResolve(id,result)",
            arguments:["id":id,"result":result],in:nil,in:.page,completionHandler:nil)
    }

    static func main() async {
        _ = NSApplication.shared
        let fixture = WindowHarness()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .none }
        config.userContentController.add(fixture,name:"dayflow")
        config.setURLSchemeHandler(DayflowSchemeHandler(),forURLScheme:"dayflow")
        let view = WKWebView(frame:.zero,configuration:config)
        let window = TestWindow(dayflowSize:NSSize(width:1280,height:860))
        let controller = NSViewController()
        controller.view = view
        window.contentViewController = controller
        defer { window.close() }
        func require(_ condition: Bool, _ message: String) {
            if !condition { print("FAIL:",message); exit(1) }
        }
        require(window.styleMask.contains(.fullSizeContentView) && window.titleVisibility == .hidden &&
                window.titlebarAppearsTransparent && window.titlebarSeparatorStyle == .none, "titlebar still visible")
        require(window.styleMask.isSuperset(of:[.titled,.closable,.miniaturizable,.resizable]), "missing native controls")
        view.load(URLRequest(url:URL(string:"dayflow://app/index.html")!))
        do {
            for _ in 0..<100 {
                if fixture.ready { break }
                try await Task.sleep(for:.milliseconds(100))
            }
            require(fixture.ready,"web view did not initialize")
            let script = #"""
              const $ = s=>document.querySelector(s)
              const toggle=$('.desktop-sidebar-toggle')
              if (Boolean($('.sidebar-hidden'))!==collapsed) toggle.click()
              await new Promise(resolve=>setTimeout(resolve,100))
              const header=$('.top-toolbar').getBoundingClientRect()
              const nav=$('.primary-nav').getBoundingClientRect()
              const box=toggle.getBoundingClientRect()
              if($('.app-sidebar img, .brand') || $('.app-sidebar').innerText.includes('Dayflow')) throw Error('Sidebar branding')
              if(header.top!==0 || innerHeight!==height || innerWidth!==width) throw Error('Viewport has extra strip '+JSON.stringify({header,innerWidth,innerHeight,width,height}))
              if(!collapsed && (nav.top<bottom || nav.top>bottom+20)) throw Error('Sidebar top '+nav.top+' controls bottom '+bottom)
              if(collapsed && (box.left<right || box.left>right+26)) throw Error('Toolbar x '+box.left+' controls right '+right)
              if($('.month-grid').getBoundingClientRect().bottom>innerHeight) throw Error('Month clipped')
              for(const button of document.querySelectorAll('.top-toolbar button')){
                const b=button.getBoundingClientRect()
                if (!b.width) continue
                if(b.left<right && b.top<bottom || b.right>innerWidth || !button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))) throw Error('Obscured control '+button.outerHTML)
              }
              return 'toolbar top '+header.top+', sidebar top '+nav.top+', toggle x '+box.left
            """#
            for (w,h,full) in [(1280,860,false),(980,680,false),(1440,900,true),(1280,860,false)] {
                window.setContentSize(NSSize(width:w,height:h))
                window.layoutIfNeeded()
                window.updateControlInsets(fullScreen:full)
                try await Task.sleep(for:.milliseconds(180))
                require(abs(view.frame.height-window.frame.height)<1, "Window still reserves space above WebKit")
                var right = 0, bottom = 0
                for type in [NSWindow.ButtonType.closeButton,.miniaturizeButton,.zoomButton] {
                    guard let b = window.standardWindowButton(type) else { print("FAIL: missing system button"); exit(1) }
                    let rect = b.convert(b.bounds,to:nil)
                    require(!b.isHidden && rect.minX>=0 && rect.width>0 && rect.maxY<=window.frame.height, "Clipped system button")
                    if !full {
                        right = max(right,Int(rect.maxX.rounded(.up)))
                        bottom = max(bottom,Int((window.frame.height - rect.minY).rounded(.up)))
                    }
                }
                for collapsed in [true,false] {
                    let info = try await view.callAsyncJavaScript(script,arguments:["collapsed":collapsed,"right":right,"bottom":bottom,"width":w,"height":h],in:nil,contentWorld:.page)
                    print("PASS:",w,h,full ? "fullscreen layout" : "window",collapsed ? "collapsed":"expanded","controls",right,bottom,info ?? "")
                }
            }
            let dragTest = #"""
              const down = selector => document.querySelector(selector).dispatchEvent(new MouseEvent('mousedown',{button:0,clientY:30,bubbles:true,cancelable:true}))
              down('.today-button')
              down('.date-nav button svg')
              down('.view-segmented button')
              down('.desktop-sidebar-toggle')
              down('.month-cell')
              down('.toolbar-spacer')
              down('.calendar-heading h1')
              return true
            """#
            _ = try await view.callAsyncJavaScript(dragTest,arguments:[:],in:nil,contentWorld:.page)
            try await Task.sleep(for:.milliseconds(200))
            require(fixture.dragRequests==2,"Drag must start from blank toolbar/title only, got \(fixture.dragRequests)")
            let point = NSPoint(x:550,y:window.frame.height-30)
            let down = NSEvent.mouseEvent(with:.leftMouseDown,location:point,modifierFlags:[],
                timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,
                context:nil,eventNumber:1,clickCount:1,pressure:1)!
            window.sendEvent(down)
            window.beginHeaderDrag()
            require(window.receivedDrag,"Original mouse-down was not passed to AppKit")
            print("PASS: header drag routing and native drag event handoff")
        } catch {
            print("FAIL:",(error as NSError).userInfo)
            exit(1)
        }
    }
}
