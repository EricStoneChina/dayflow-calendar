import AppKit
import WebKit

@MainActor
class DayflowWindow: NSWindow {
    private var headerMouseDown: NSEvent?

    init(dayflowSize size: NSSize) {
        super.init(contentRect:NSRect(origin:.zero, size:size),
                   styleMask:[.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                   backing:.buffered, defer:false)
        // Retain the name for the Window menu and accessibility, but draw the
        // app all the way to the top. AppKit continues to own the window buttons.
        title = "Dayflow"
        titleVisibility = .hidden
        titlebarAppearsTransparent = true
        titlebarSeparatorStyle = .none
        contentMinSize = NSSize(width:980, height:680)
        backgroundColor = .windowBackgroundColor
        isReleasedWhenClosed = false
    }

    // Reserve the actual button footprint in the sidebar, or to the left of
    // the toolbar with the sidebar closed. Never inset the entire web view.
    func updateControlInsets(fullScreen: Bool) {
        guard let webView = contentView as? WKWebView else { return }
        var left = 16, top = 12
        if !fullScreen {
            for type in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
                guard let button = standardWindowButton(type) else { continue }
                let bounds = button.convert(button.bounds, to:nil)
                left = max(left, Int(ceil(bounds.maxX)) + 16)
                top = max(top, Int(ceil(frame.height - bounds.minY)) + 14)
            }
        }
        let script = """
          document.documentElement.style.setProperty('--window-button-width','\(left)px');
          document.documentElement.style.setProperty('--window-button-height','\(top)px');
        """
        webView.evaluateJavaScript(script, completionHandler:nil)
    }

    // WebKit identifies which part of the toolbar was pressed. Keep the
    // original event only while the press is active, as required by AppKit.
    override func sendEvent(_ event: NSEvent) {
        switch event.type {
        case .leftMouseDown:
            let fromTop = frame.height - event.locationInWindow.y
            headerMouseDown = (0...64).contains(fromTop) ? event : nil
        case .leftMouseUp:
            headerMouseDown = nil
        default:
            break
        }
        super.sendEvent(event)
    }

    func beginHeaderDrag() {
        guard let down = headerMouseDown, !styleMask.contains(.fullScreen),
              ProcessInfo.processInfo.systemUptime - down.timestamp < 1 else { return }
        headerMouseDown = nil
        if down.clickCount == 2 { performZoom(nil) }
        else { performDrag(with:down) }
    }
}
