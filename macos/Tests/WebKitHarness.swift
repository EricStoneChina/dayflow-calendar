import AppKit
import WebKit

// Run against the compiled Web resources from a test bundle with an independent
// identifier. The ephemeral store, stub responses and fixed fixture are test-only.
@main
@MainActor
final class WebKitHarness: NSObject, WKScriptMessageHandler {
    var ready = false
    var plans = 0
    var bound = false
    var access = false
    var binds = 0
    var probes = 0
    var opens = 0
    var mainFrame = true
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String:Any], let type = body["type"] as? String,
              let id = body["id"] as? String else { return }
        mainFrame = mainFrame && message.frameInfo.isMainFrame && message.frameInfo.request.url?.host == "app"
        var answer: [String:Any] = [:]
        switch type {
        case "app.ready": ready = true
        case "notifications.getPermission": answer["permission"] = "denied"
        case "mcp.status", "mcp.connect", "mcp.test", "calendar.setAccess":
            if type == "mcp.connect" { binds += 1; bound = true; access = true }
            if type == "mcp.test" { probes += 1; answer["verified"] = bound && access }
            if type == "calendar.setAccess" { access = (body["payload"] as? [String:Any])?["enabled"] as? Bool ?? false }
            answer["enabled"] = access
            answer["state"] = bound ? "bound" : "missing"
            answer["bridge"] = "/Applications/Dayflow.app/Contents/Resources/dayflow-mcp.mjs"
            answer["node"] = "/usr/local/bin/node"
        case "mcp.openClient":
            opens += 1
            answer["opened"] = true
        case "planner.status": answer["configured"] = true
        case "planner.generate":
            let data = body["payload"] as! [String:Any]
            guard data.count == 1, data["text"] is String else { exit(4) }
            plans += 1
            answer["plan"] = #"{"events":[{"title":"模拟排程","start":"2027-01-31T09:00","end":"2027-01-31T09:10","repeat":"weekly","calendar":"study"},{"title":"模拟排程","start":"2027-01-31T09:00","end":"2027-01-31T09:10","repeat":"weekly","calendar":"study"}]}"#
        default: break
        }
        message.webView?.callAsyncJavaScript("window.__dayflowNativeResolve(id,answer);",arguments:["id":id,"answer":answer],in:nil,in:.page,completionHandler:nil)
    }

    static func main() async {
        let _ = NSApplication.shared
        let fixture = WebKitHarness()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .none }
        config.userContentController.add(fixture,name:"dayflow")
        config.setURLSchemeHandler(DayflowSchemeHandler(),forURLScheme:"dayflow")
        let view = WKWebView(frame:NSRect(x:0,y:0,width:1280,height:860),configuration:config)
        view.load(URLRequest(url:URL(string:"dayflow://app/index.html")!))
        do {
            for _ in 0..<120 {
                if fixture.ready { break }
                try await Task.sleep(for:.milliseconds(100))
            }
            guard fixture.ready,fixture.mainFrame else {
                print("FAIL: web app did not initialize the bridge",view.url?.absoluteString ?? "no url")
                exit(2)
            }
            func snapshot(_ name: String) async throws {
                guard let path = ProcessInfo.processInfo.environment["DAYFLOW_SNAPSHOTS"] else { return }
                try await Task.sleep(for:.milliseconds(350))
                let config = WKSnapshotConfiguration()
                config.snapshotWidth = NSNumber(value: view.bounds.width / (NSScreen.main?.backingScaleFactor ?? 1))
                let bitmap = try await view.takeSnapshot(configuration: config)
                let png = NSBitmapImageRep(data:bitmap.tiffRepresentation!)!.representation(using:.png, properties:[:])!
                try png.write(to:URL(fileURLWithPath:path).appendingPathComponent(name + ".png"))
            }
            let setup = #"""
              // Offscreen WebKit can suspend CSS animations midway through opening a dialog.
              const sheet = document.head.appendChild(document.createElement('style'))
              sheet.textContent='*,*::before,*::after{animation:none!important;transition:none!important}'
              window.$ = s => document.querySelector(s)
              window.checkGrid = (expected) => {
                const grid = $('.month-grid'), bounds = grid.getBoundingClientRect()
                const cells = Array.from(grid.children)
                if((expected && cells.length!==expected) || bounds.bottom>innerHeight+.5 ||
                  bounds.bottom>$('.month-view').getBoundingClientRect().bottom+.5 ||
                  grid.scrollHeight>grid.clientHeight+1 || document.body.scrollWidth>innerWidth+1)
                  throw Error('Month outside viewport '+JSON.stringify({count:cells.length,expected,bounds,w:innerWidth,h:innerHeight}))
                for (const cell of cells) {
                  const rect = cell.getBoundingClientRect()
                  if(rect.bottom>bounds.bottom+1 || rect.height<32 || cell.scrollHeight>cell.clientHeight+1)
                    throw Error('Cell clipped '+JSON.stringify([cell.getAttribute('data-date'),rect,cell.scrollHeight,cell.clientHeight]))
                }
              }
              window.waitFor = async (f,why) => {
                for(let i=0;i<60;i++){if(f())return; await new Promise(resolve=>setTimeout(resolve,60))}
                throw Error(why)
              }
              window.press = (name) => [...document.querySelectorAll('button')].find(el=>el.textContent.trim()===name)
              checkGrid()
              if ($('.app-sidebar .brand, .app-sidebar img') || $('.app-sidebar').innerText.includes('Dayflow')) throw Error('Sidebar still has branding')
              if ($('.top-toolbar').getBoundingClientRect().top!==0) throw Error('Toolbar is below a title strip')
              const task = $('.inspector-task [role=checkbox]')
              const oldState = task.getAttribute('aria-checked')
              task.click()
              await waitFor(()=>task.getAttribute('aria-checked')!==oldState,'Check reminder failed')
              task.click()
              await waitFor(()=>task.getAttribute('aria-checked')===oldState,'Uncheck reminder failed')
              $('.inspector-toggle').click()
              await waitFor(()=>!$('.calendar-screen > .day-inspector'),'Inspector did not hide')
              checkGrid()
              $('.inspector-toggle').click()
              await waitFor(()=>$('.calendar-screen > .day-inspector'),'Inspector did not reopen')
            """#
            _ = try await view.callAsyncJavaScript(setup, arguments:[:], in:nil,contentWorld:.page)
            let addUndated = #"""
              window.undatedTitle = '整理物理实验笔记'
              window.storedTasks = () => JSON.parse(localStorage.getItem('dayflow-library-v3')).reminders
              window.sampleTask = () => storedTasks().find(item=>item.title===undatedTitle)
              window.containsTask = selector => [...document.querySelectorAll(selector)].some(el=>el.textContent.includes(undatedTitle) && el.getBoundingClientRect().height>0)
              window.navTo = label => [...document.querySelectorAll('.desktop-sidebar .primary-nav button')].find(el=>el.textContent.startsWith(label)).click()
              window.dismissAll = async () => {
                document.querySelectorAll('[data-sonner-toast] [data-close-button]').forEach(button=>button.click())
                await waitFor(()=>!document.querySelector('[data-sonner-toast]'),'Notifications could not be dismissed')
              }
              window.dispatchEvent(new KeyboardEvent('keydown',{key:'r',bubbles:true}))
              await waitFor(()=>$('.reminder-dialog input.title-input'),'Missing reminder editor')
              const title = $('.reminder-dialog input.title-input')
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(title,undatedTitle)
              title.dispatchEvent(new Event('input',{bubbles:true}))
              await waitFor(()=>title.value===undatedTitle,'Unable to edit reminder')
              $('.reminder-dialog [type=submit]').click()
              await waitFor(()=>sampleTask() && !$('.reminder-dialog'),'Unable to save undated reminder')
              if(sampleTask().due) throw Error('Unexpected deadline')
              await dismissAll()
              if(!containsTask('.inspector-task')) throw Error('Missing undated task in inspector')
              if($('.top-toolbar .toolbar-ai-button') || [...document.querySelectorAll('.top-toolbar button')].some(b=>b.textContent.includes('AI 导入'))) throw Error('Top AI button still present')
              if(!$('.desktop-sidebar .primary-nav').innerText.includes('AI 导入')) throw Error('Sidebar import missing')
              checkGrid()
            """#
            _ = try await view.callAsyncJavaScript(addUndated,arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("calendar")
            let settingsOnly = #"""
              $('.desktop-sidebar .settings-button').click()
              await waitFor(()=>$('.settings-dialog'),'Settings missing')
              const panel = $('.settings-dialog')
              if(panel.textContent.includes('日历与标签') || panel.querySelector('.calendar-editor-list,.new-calendar-button'))
                throw Error('Calendar editor still appears in Settings')
              if(!panel.querySelector('.settings-segmented') || !panel.textContent.includes('系统通知') ||
                 panel.querySelectorAll('.data-actions button').length!==3 || !panel.querySelector('.mcp-settings'))
                throw Error('Missing settings controls')
            """#
            _ = try await view.callAsyncJavaScript(settingsOnly,arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("settings")
            let openLabels = #"""
              window.closePanel = async selector => {
                $(selector+' [data-slot="dialog-close"]').click()
                await waitFor(()=>!$(selector),'Failed to close '+selector)
              }
              window.openLabels = async sidebar => {
                $(sidebar+' [aria-label="编辑日历标签"]').click()
                await waitFor(()=>$('.calendar-labels-dialog .calendar-editor-row'),'Missing calendar editor')
                const panel = $('.calendar-labels-dialog')
                if($('.settings-dialog,.mobile-sidebar-overlay') || panel.querySelector('.data-actions') ||
                   panel.scrollWidth>panel.clientWidth+1) throw Error('Wrong calendar editor layout')
              }
              await closePanel('.settings-dialog')
              await openLabels('.desktop-sidebar')
            """#
            _ = try await view.callAsyncJavaScript(openLabels,arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("labels")
            let editLabels = #"""
              const calendars = () => JSON.parse(localStorage.getItem('dayflow-library-v3')).calendars
              const fill = (input,value) => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value)
                input.dispatchEvent(new Event('input',{bubbles:true}))
              }
              const original = calendars().work
              fill($('.calendar-editor-row .calendar-name-input'),'样例分类')
              await waitFor(()=>$('.desktop-sidebar .calendar-filter-name').textContent==='样例分类','Sidebar did not update')
              $('.calendar-editor-row .color-presets [title="蓝色"]').click()
              await waitFor(()=>calendars().work.color==='#0A84FF' && calendars().work.name==='样例分类','Failed to save changes')
              await closePanel('.calendar-labels-dialog')
              await openLabels('.desktop-sidebar')
              if($('.calendar-editor-row .calendar-name-input').value!=='样例分类') throw Error('Edit lost on reopen')
              press('恢复默认').click()
              await waitFor(()=>calendars().work.name===original.name && calendars().work.color===original.color,'Reset failed')
              $('.new-calendar-button').click()
              await waitFor(()=>$('.new-calendar-form input.calendar-name-input'),'Create form missing')
              fill($('.new-calendar-form input.calendar-name-input'),'样例项目')
              await waitFor(()=>!$('.new-calendar-form [type=submit]').disabled,'Create still disabled')
              $('.new-calendar-form [type=submit]').click()
              await waitFor(()=>$('[aria-label="删除样例项目"]'),'Create failed')
              const confirm = window.confirm
              try {
                window.confirm = () => true
                $('[aria-label="删除样例项目"]').click()
                await waitFor(()=>!Object.values(calendars()).some(c=>c.name==='样例项目'),'Remove failed')
              } finally { window.confirm = confirm }
              await closePanel('.calendar-labels-dialog')
              await dismissAll()
              checkGrid()
            """#
            _ = try await view.callAsyncJavaScript(editLabels,arguments:[:],in:nil,contentWorld:.page)
            print("PASS: separate settings and calendar editor, rename, recolor, reopen, reset, create and remove")
            let dailyCheck = #"""
              $('[aria-label="下一时间段"]').click()
              await waitFor(()=>containsTask('.inspector-task'),'Not visible next month')
              $('.today-button').click()
              await waitFor(()=>$('.date-number.today[aria-pressed="true"]'),'Failed to return to today')
              $('.date-number.today').click()
              await waitFor(()=>containsTask('.day-detail-dialog .inspector-task'),'Not in day sheet')
              $('.day-detail-dialog [data-slot="dialog-close"]').click()
              await waitFor(()=>!$('.day-detail-dialog'),'Day sheet did not close')
              press('日').click()
              await waitFor(()=>$('.day-view'),'No day view')
              $('.inspector-toggle').click()
              await waitFor(()=>containsTask('.day-view .inspector-task'),'No daily list with inspector closed')
              $('[aria-label="下一时间段"]').click()
              await waitFor(()=>containsTask('.day-view .inspector-task'),'Missing shared task tomorrow')
            """#
            _ = try await view.callAsyncJavaScript(dailyCheck,arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("day")
            let todayCheck = #"""
              $('.inspector-toggle').click()
              await waitFor(()=>$('.calendar-screen > .day-inspector'),'Missing sidebar')
              press('月').click()
              $('.today-button').click()
              navTo('今天')
              await waitFor(()=>containsTask('.today-task'),'Missing from overview')
            """#
            _ = try await view.callAsyncJavaScript(todayCheck,arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("today")
            let listCheck = #"""
              navTo('提醒事项')
              await waitFor(()=>containsTask('.reminder-row'),'Missing on today tab')
              window.selectTab = name=>[...document.querySelectorAll('.reminder-stat')].find(el=>el.textContent.endsWith(name)).click()
              selectTab('已计划')
              await waitFor(()=>!containsTask('.reminder-row'),'Scheduled filter includes undated task')
              selectTab('今天')
              await waitFor(()=>containsTask('.reminder-row'),'Not restored on today tab')
              document.querySelector('[aria-label="完成 '+undatedTitle+'"]').click()
              await waitFor(()=>sampleTask().completed && !containsTask('.reminder-row'),'Not removed after completion')
              navTo('日历')
              await waitFor(()=>$('.calendar-screen .inspector-title'),'Lost calendar')
              if(containsTask('.inspector-task')) throw Error('Completed undated task still on calendar')
              navTo('提醒事项')
              await waitFor(()=>$('.reminders-view'),'No reminder view')
              selectTab('已完成')
              await waitFor(()=>containsTask('.reminder-row'),'Missing from completed tab')
              document.querySelector('[aria-label="恢复 '+undatedTitle+'"]').click()
              await waitFor(()=>!sampleTask().completed,'Restore failed')
              navTo('日历')
              await waitFor(()=>containsTask('.inspector-task'),'Restore did not repopulate calendar')
              if(storedTasks().filter(t=>t.title===undatedTitle).length!==1) throw Error('Duplicated shared task')
              const editTime = async () => {
                const task = [...document.querySelectorAll('.inspector-task-name')].find(el=>el.textContent.includes(undatedTitle))
                task.click()
                await waitFor(()=>$('.reminder-dialog .apple-switch'),'No edit reminder switch')
                $('.reminder-dialog .apple-switch').click()
                await new Promise(resolve=>setTimeout(resolve,80))
                $('.reminder-dialog [type=submit]').click()
                await waitFor(()=>!$('.reminder-dialog'),'Reminder not saved')
                await dismissAll()
              }
              await editTime()
              if(!sampleTask().due) throw Error('Could not set time')
              press('周').click()
              await waitFor(()=>$('.week-view') && document.querySelectorAll('.week-header button').length===7,'Week layout')
              $('[aria-label="下一时间段"]').click()
              await waitFor(()=>!containsTask('.inspector-task'),'Scheduled task leaked to another week')
              $('.today-button').click()
              await waitFor(()=>containsTask('.inspector-task'),'Timed reminder missing on due date')
              await editTime()
              await waitFor(()=>!sampleTask().due && containsTask('.undated-tasks'),'Removed deadline not reflected')
              press('月').click()
              await waitFor(()=>$('.month-view'),'Did not return to month view')
              await dismissAll()
            """#
            _ = try await view.callAsyncJavaScript(listCheck,arguments:[:],in:nil,contentWorld:.page)
            print("PASS: saved, displayed, completed and restored one undated reminder across dates and views, no toolbar import")
            let connect = #"""
              $('.mcp-entry').click()
              await waitFor(()=>press('一键绑定并开启') && !press('一键绑定并开启').disabled,'Cannot bind')
            """#
            _ = try await view.callAsyncJavaScript(connect, arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("connect")
            guard fixture.binds == 0 else { exit(5) }
            let controls = #"""
              press('一键绑定并开启').click()
              await waitFor(()=>press('测试连接') && !press('测试连接').disabled,'No test')
              press('测试连接').click()
              await waitFor(()=>$('.mcp-success') && !press('暂停访问').disabled,'No probe result')
            """#
            _ = try await view.callAsyncJavaScript(controls, arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("connected")
            let pause = #"""
              press('打开 ChatGPT').click()
              await waitFor(()=>document.querySelector('.mcp-dialog')!==null,'Lost dialog')
              press('暂停访问').click()
              await waitFor(()=>press('恢复访问') && !press('恢复访问').disabled,'Pause failed')
              press('恢复访问').click()
              await waitFor(()=>press('暂停访问') && !press('暂停访问').disabled,'Resume failed')
              $('.mcp-dialog [data-slot="dialog-close"]').click()
              await waitFor(()=>!$('.mcp-dialog'),'MCP dialog still visible')
            """#
            _ = try await view.callAsyncJavaScript(pause, arguments:[:],in:nil,contentWorld:.page)
            guard fixture.binds == 1,fixture.probes >= 1,fixture.opens == 1,fixture.access else { exit(6) }
            let script = #"""
              const wait = async (f,why) => {
                for(let i=0;i<60;i++){ if(f())return; await new Promise(resolve=>setTimeout(resolve,60)) }
                throw Error(why)
              }
              const button = name => [...document.querySelectorAll('button')].find(el=>el.textContent.trim()===name)
              const stored = () => JSON.parse(localStorage.getItem('dayflow-library-v3')).events
              const count = stored().length
              button('AI 导入').click()
              await wait(()=>button('试用示例') && button('生成并预览'),'Planner unavailable')
              button('试用示例').click()
              await wait(()=>!button('生成并预览').disabled,'Planner disabled')
              button('生成并预览').click()
              await wait(()=>button('加入日历'),'Preview unavailable')
              if(stored().length!==count) throw Error('Unexpected automatic write')
              if(document.querySelectorAll('.preview-item input:checked').length!==1) throw Error('Duplicates selected')
              button('加入日历').click()
              await wait(()=>stored().length===count+1 && document.querySelector('.calendar-heading'),'Failed to save')
              if(!stored().some(e=>e.title==='模拟排程')) throw Error('Wrong saved item')
              document.querySelector('[aria-label="下一时间段"]').click()
              await wait(()=>document.querySelector('.calendar-heading h1').textContent.includes('2027年2月'),'Skipped February')
              const answer=window.__dayflowCalendarCommand({name:'list_events',args:{query:'模拟排程',start:'2027-02-07T00:00',end:'2027-02-08T00:00'}})
              if(answer.result.events[0]?.occurrenceEnd!=='2027-02-07T09:10') throw Error('Wrong MCP occurrence')
              return true
            """#
            let result = try await view.callAsyncJavaScript(script,arguments:[:],in:nil,contentWorld:.page)
            guard result as? Bool == true,fixture.plans == 1,fixture.mainFrame else { exit(3) }
            try await Task.sleep(for: .milliseconds(250))
            _ = try await view.evaluateJavaScript("checkGrid(28);true")
            let move = #"""
              for (const month of [3,4,5]) {
                $('[aria-label="下一时间段"]').click()
                await waitFor(()=>$('.calendar-heading h1').textContent.includes('2027年'+month+'月'),'Wrong month')
                checkGrid(month===5 ? 42 : 35)
              }
              for (const [i,title] of ['数学练习','小组讨论','阅读笔记','复习力学','预约场地','图书馆还书','篮球训练','整理明日计划'].entries()) {
                const h = String(9+i).padStart(2,'0')
                const response=window.__dayflowCalendarCommand({name:'create_event',args:{event:{title,start:'2027-05-31T'+h+':00',end:'2027-05-31T'+h+':45',calendar:['study','work','personal','health'][i%4]}}})
                if(response.error) throw Error(response.error)
                await new Promise(resolve=>setTimeout(resolve,30))
              }
            """#
            _ = try await view.callAsyncJavaScript(move,arguments:[:],in:nil,contentWorld:.page)
            for (w,h) in [(1280,860),(980,680),(1440,800),(1181,680),(1021,680),(768,650),(390,740),(980,680)] {
                view.setFrameSize(NSSize(width:w,height:h))
                try await Task.sleep(for:.milliseconds(350))
                let verify = #"""
                  checkGrid(42)
                  if(innerWidth!==w || innerHeight!==h) throw Error('Viewport did not resize')
                  if(w===390) {
                    $('.mobile-menu-button').click()
                    await waitFor(()=>$('.mobile-sidebar-overlay'),'Mobile navigation missing')
                    await openLabels('.mobile-sidebar-overlay')
                    await closePanel('.calendar-labels-dialog')
                    checkGrid(42)
                  }
                  const cell = $('[data-date="2027-05-31"]')
                  const pills = cell.querySelectorAll('.month-event')
                  const more = cell.querySelector('.more-events')
                  if(w>=980 && (pills.length<2 || !more || more.getBoundingClientRect().height<15 || Number(more.textContent.slice(1))+pills.length!==8)) throw Error('Missing overflow control '+cell.innerText)
                """#
                _ = try await view.callAsyncJavaScript(verify,arguments:["w":w,"h":h],in:nil,contentWorld:.page)
            }
            let dismiss = #"""
              const notices = [...document.querySelectorAll('[data-sonner-toast]')]
              if(notices.filter(item=>item.textContent.includes('ChatGPT 已新建')).length>1) throw Error('Duplicate notifications')
              document.querySelectorAll('[data-sonner-toast] [data-close-button]').forEach(button=>button.click())
              await waitFor(()=>!document.querySelector('[data-sonner-toast]'),'Notifications could not be dismissed')
              const target = $('[data-date="2027-05-31"] .more-events')
              const box = target.getBoundingClientRect()
              if(!target.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))) throw Error('Overflow control obscured')
            """#
            _ = try await view.callAsyncJavaScript(dismiss,arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("compact")
            let overflow = #"""
              $('[data-date="2027-05-31"] .more-events').click()
              await waitFor(()=>document.querySelectorAll('.day-detail-dialog .inspector-event').length===8,'Incomplete day details')
              if (!containsTask('.day-detail-dialog .undated-tasks')) throw Error('Missing shared task in compact overflow')
              $('.day-detail-dialog [data-slot="dialog-close"]').click()
              await waitFor(()=>!$('.day-detail-dialog'),'Details still visible')
              document.documentElement.classList.add('dark')
              checkGrid(42)
            """#
            _ = try await view.callAsyncJavaScript(overflow,arguments:[:],in:nil,contentWorld:.page)
            try await snapshot("dark")
            let settings = #"""
              $('.settings-button').click()
              await waitFor(()=>press('管理接入'),'No settings entry')
              press('管理接入').click()
              await waitFor(()=>press('测试连接') && !$('.settings-dialog'),'No connection dialog')
              if ($('.mcp-dialog').scrollWidth > $('.mcp-dialog').clientWidth+1) throw Error('Dialog width')
              $('.mcp-manual summary').click()
              await waitFor(()=>document.querySelectorAll('.mcp-copy').length===3,'No manual fallback')
            """#
            _ = try await view.callAsyncJavaScript(settings,arguments:[:],in:nil,contentWorld:.page)
            print("PASS: 4/5/6 weeks, full month at seven viewport sizes, overflow list and MCP bind/test/pause/resume")
            print("PASS: bundled WebKit UI, simulated GPT preview, batch deduplication, explicit save, month navigation and MCP readback")
        } catch {
            print("FAIL:",(error as NSError).userInfo)
            exit(1)
        }
    }
}
