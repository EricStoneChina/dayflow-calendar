import { useRef } from 'react'
import { BellRing, Check, Download, FileJson, Link2, Moon, RotateCcw, Sun, Upload } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { isNativeApp, isNativeMacApp, isWindowsApp } from '@/lib/nativeBridge'

interface Props {
  open: boolean
  onOpenMCP: () => void
  mcpLabel: string
  onOpenChange: (open: boolean) => void
  theme: 'light' | 'dark'
  onThemeChange: (theme: 'light' | 'dark') => void
  notificationState: NotificationPermission | 'unsupported'
  notificationBusy: boolean
  onDisableNotifications: () => void
  onEnableNotifications: () => void
  onTestNotification: () => void
  onOpenNotificationSettings: () => void
  onExportICS: () => void
  onExportJSON: () => void
  onImportJSON: (file: File) => void
  onReset: () => void
}

export function SettingsDialog(props: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  return <Dialog open={props.open} onOpenChange={props.onOpenChange}><DialogContent className="schedule-dialog settings-dialog">
    <DialogHeader><DialogTitle>设置与数据</DialogTitle><DialogDescription>调整外观和通知，管理本地数据。</DialogDescription></DialogHeader>
    {isNativeApp() && <div className="settings-row mcp-settings">
      <div className="settings-row-icon"><Link2 size={19} /></div>
      <div><strong>ChatGPT 接入</strong><span>本机 MCP · {props.mcpLabel}</span></div>
      <button className="small-button" onClick={props.onOpenMCP}>管理接入</button>
    </div>}
    <div className="settings-group"><div className="settings-label">外观</div><div className="settings-segmented"><button className={props.theme === 'light' ? 'active' : ''} onClick={() => props.onThemeChange('light')}><Sun size={16} />浅色</button><button className={props.theme === 'dark' ? 'active' : ''} onClick={() => props.onThemeChange('dark')}><Moon size={16} />深色</button></div></div>

    <div className="settings-group">
      <div className="settings-label">通知</div>
      <div className="settings-row">
        <div className="settings-row-icon"><BellRing size={19} /></div>
        <div>
          <strong>系统通知</strong>
          <span>{props.notificationState === 'granted'
            ? isWindowsApp() ? '关闭窗口后留在系统托盘，完全退出后停止提醒'
            : isNativeMacApp() ? '已允许，退出应用后仍可由 macOS 送达提醒' : '已允许，应用打开时会检查到期提醒'
            : props.notificationState === 'denied'
              ? isNativeMacApp() ? '已在 macOS 通知设置中关闭' : '已被浏览器阻止，请在网站设置中开启'
              : props.notificationState === 'unsupported'
                ? '当前环境不支持系统通知'
                : isWindowsApp() ? '开启后，关闭窗口仍可在系统托盘接收提醒'
                : isNativeMacApp() ? '允许后，即使退出 Dayflow 也能接收提醒' : '允许后接收日程与待办提醒'}</span>
        </div>
        {props.notificationState === 'granted'
          ? <><button className="small-button" onClick={props.onTestNotification}>测试</button>
            {isWindowsApp() && <button className="small-button" disabled={props.notificationBusy} onClick={props.onDisableNotifications}>关闭</button>}</>
          : props.notificationState === 'denied' && isNativeMacApp()
            ? <button className="small-button" onClick={props.onOpenNotificationSettings}>系统设置</button>
            : <button className="small-button" disabled={props.notificationBusy || props.notificationState !== 'default'} onClick={props.onEnableNotifications}>{props.notificationBusy ? '请求中…' : props.notificationState === 'denied' ? '已阻止' : '开启'}</button>}
      </div>
    </div>
    <div className="settings-group"><div className="settings-label">数据管理</div><div className="data-actions"><button onClick={props.onExportICS}><Download size={18} /><div><strong>导出日历</strong><span>标准 .ics 文件，可用于其他日历应用</span></div></button><button onClick={props.onExportJSON}><FileJson size={18} /><div><strong>备份全部数据</strong><span>包含日程、提醒事项与个性化标签</span></div></button><button onClick={() => fileRef.current?.click()}><Upload size={18} /><div><strong>恢复备份</strong><span>从 Dayflow JSON 备份恢复</span></div></button><input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) props.onImportJSON(file); e.target.value = '' }} /></div></div>
    <div className="settings-footer"><span><Check size={13} />更改会立即保存并应用</span><button className="text-danger" onClick={props.onReset}><RotateCcw size={14} />恢复示例数据</button></div>
  </DialogContent></Dialog>
}
