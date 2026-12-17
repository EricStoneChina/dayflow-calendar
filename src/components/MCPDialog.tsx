import { ArrowUpRight, Check, CircleCheck, Copy, Link2, LoaderCircle, Pause, Play, RefreshCw, ShieldCheck, Stethoscope } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { useMCP } from '@/hooks/useMCP'
import { isWindowsApp, nativeRequest } from '@/lib/nativeBridge'

function CopyValue({ label, value }: { label: string; value: string }) {
  async function copy() {
    try {
      const result = await nativeRequest('clipboard.copy', { text: value })
      if (result.copied) { toast.success(`已复制${label}`); return }
    } catch { /* Show the same manual fallback for all clipboard errors. */ }
    toast.error(isWindowsApp() ? '请选中文字，按 Ctrl+C 复制' : '请选中文字，按 ⌘C 复制')
  }
  return <div className="mcp-copy"><span>{label}</span><code>{value}</code><button aria-label={`复制${label}`} onClick={copy}><Copy size={14} /></button></div>
}

async function openChatGPT() {
  const reply = await nativeRequest('mcp.openClient').catch(() => null)
  if (!reply?.opened) toast.error('无法打开 ChatGPT，请从「应用程序」手动打开。')
}

export function MCPDialog({ connection }: { connection: ReturnType<typeof useMCP> }) {
  const { open, setOpen, status, label, active, busy, run } = connection
  const windows = isWindowsApp()
  const bound = status.state === 'bound'
  const missing = status.state === 'missing'
  const working = busy === 'connect' ? '正在绑定并测试…' : busy === 'test' ? '正在测试…' : busy === 'status' ? '正在检查…' : '正在更新…'
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogContent className="schedule-dialog mcp-dialog">
      <DialogHeader>
        <DialogTitle><Link2 size={21} />ChatGPT 接入</DialogTitle>
        <DialogDescription>让本机的 ChatGPT 桌面端和 Codex 通过 MCP 使用你的日历。</DialogDescription>
      </DialogHeader>

      <div className="mcp-panel">
        <div className="mcp-summary">
          <span className={bound ? 'good' : ''}>{bound && <Check size={13} />}{bound ? '已绑定' : label}</span>
          <strong>dayflow</strong>
          <button disabled={!!busy} onClick={() => void run('status')}><RefreshCw size={13} />重新检查</button>
        </div>
        <p className="mcp-status">
          {status.enabled ? '日历访问已开启' : '日历访问已关闭'}
          {active ? '，使用时请保持 Dayflow 打开。' : bound ? '。恢复访问时会沿用现有绑定。' : missing ? '。绑定时将自动登记并测试，无需终端或 API 密钥。' : '。'}
        </p>
        <div aria-live="polite">
          {windows && missing && <p className="mcp-status">点击绑定会在当前 Windows 用户的 ChatGPT / Codex 配置中添加 dayflow。无需另装 Node.js。</p>}
          {status.message && <p className="mcp-warning">{status.message}</p>}
          {status.error && <p className="mcp-warning">{status.error}</p>}
          {active && status.verified === true && <p className="mcp-success"><CircleCheck size={15} />本机测试通过，未读取或修改日程。</p>}
          {active && status.verified === false && <p className="mcp-warning">已登记，但本机测试未通过。请只打开一个 Dayflow，检查下方路径后重试。</p>}
        </div>
        {busy ? <div className="mcp-progress" role="status"><LoaderCircle size={16} className="animate-spin" />{working}</div> :
          <div className="mcp-actions">
            {missing && <button className="primary-button" onClick={() => void run('connect')}><Link2 size={16} />一键绑定并开启</button>}
            {bound && !status.enabled && <button className="primary-button" onClick={() => void run('resume')}><Play size={14} />恢复访问</button>}
            {active && <button className="primary-button" onClick={() => void run('test')}><Stethoscope size={16} />测试连接</button>}
            {status.enabled && <button className="secondary-button" onClick={() => void run('pause')}><Pause size={14} />暂停访问</button>}
            {!bound && !missing && !status.enabled && status.state === 'client' &&
              <a className="secondary-button" href="https://chatgpt.com/download/" target="_blank" rel="noreferrer">下载桌面端<ArrowUpRight size={15} /></a>}
          </div>}
      </div>
      <div className="mcp-next">
        <div className="mcp-next-title">
          <strong>{active ? '去桌面端试一试' : '绑定后怎么用'}</strong>
          {active && status.hasChatGPT !== false && <button className="small-button" onClick={() => void openChatGPT()}>打开 ChatGPT<ArrowUpRight size={14} /></button>}
        </div>
        <p>新建本机对话，试试“用 Dayflow 查一下我明天的日程”。</p>
        <p>如果没识别到，{windows ? '从系统托盘完全退出桌面客户端' : '按 ⌘Q 完全退出桌面客户端'}，重新打开后输入 <code>/mcp</code>，检查列表里是否有 <code>dayflow</code>。</p>
      </div>
      <div className="mcp-privacy"><ShieldCheck size={17} /><p>开启后，获准的客户端可查询、新建和修改日程。查询结果会返回发起请求的会话。暂停访问会保留绑定。</p></div>
      <details className="mcp-manual">
        <summary>手动配置与其他客户端</summary>
        {status.bridge && status.node && <>
          <p>在桌面客户端的「设置 → MCP 服务器」中新建本地 STDIO 服务器。名称、命令、参数分别填入下面三项。</p>
          <CopyValue label="名称" value="dayflow" /><CopyValue label="命令" value={status.node} /><CopyValue label="参数" value={status.bridge} />
          <p>保存并启用后，点上方「重新检查」。{windows && '使用解压版时请保留当前文件夹位置。'}</p>
        </>}
        <p>网页版和其他设备无法直接使用本机绑定。若已单独配置私有隧道，也可只切换日历访问。</p>
        {!bound && !status.enabled && <button disabled={!!busy} className="small-button" onClick={() => void run('resume')}>仅开启日历访问</button>}
      </details>
    </DialogContent>
  </Dialog>
}
