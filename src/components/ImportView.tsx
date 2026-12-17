import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Bot, Braces, Calendar, CalendarCheck, Check, CheckCircle2, Copy, Link2, ShieldCheck, Sparkles, UploadCloud } from 'lucide-react'
import { GPTPanel } from './GPTPanel'
import { isNativeApp, isWindowsApp, nativeRequest } from '@/lib/nativeBridge'
import { toast } from 'sonner'
import type { ImportEventPayload, ImportPayload, ScheduleEvent } from '@/types'
import { useCalendars } from '@/hooks/useCalendars'
import { createAgentPrompt, encodeImportLink, formatSmartDate, reviewImports, normalizeImport, parseICS, SAMPLE_IMPORT, toScheduleEvent } from '@/lib/schedule'

interface Props {
  events: ScheduleEvent[]
  pendingPayload: ImportPayload | null
  onConsumePending: () => void
  onOpenMCP?: () => void
  onImport: (events: ScheduleEvent[]) => boolean
}

type InputTab = 'gpt' | 'json' | 'ics' | 'guide'

async function copyText(text: string, message: string) {
  try {
    if (isNativeApp()) {
      const result = await nativeRequest('clipboard.copy', {text})
      if (!result.copied) throw new Error()
    } else await navigator.clipboard.writeText(text)
    toast.success(message)
  } catch { toast.error('复制失败，请检查剪贴板权限。') }
}

export function ImportView({ events, pendingPayload, onConsumePending, onImport, onOpenMCP }: Props) {
  const CALENDARS = useCalendars()
  const agentPrompt = createAgentPrompt(CALENDARS)
  const [tab, setTab] = useState<InputTab>('gpt')
  const [plan, setPlan] = useState('')
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [items, setItems] = useState<ImportEventPayload[]>([])
  const [source, setSource] = useState('AI Assistant')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [error, setError] = useState('')
  const [fileName, setFileName] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const reviews = useMemo(() => reviewImports(items, events), [items,events])
  const chosen = items.filter((_, index) => selected.has(index) && !reviews[index].duplicate)
  function switchTab(next: InputTab) {
    setTab(next)
    setItems([])
    setSelected(new Set())
    setError('')
  }

  function loadPayload(payload: ImportPayload | ImportEventPayload | ImportEventPayload[]) {
    try {
      const normalized = normalizeImport(payload, CALENDARS)
      setItems(normalized)
      setSource('source' in payload && typeof payload.source === 'string' ? payload.source : 'AI Assistant')
      setSelected(new Set(reviewImports(normalized,events).flatMap((row,i)=>row.duplicate?[]:[i])))
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法识别这份日程内容')
      setItems([])
    }
  }

  useEffect(() => {
    if (pendingPayload) {
      loadPayload(pendingPayload)
      setTab('json')
      onConsumePending()
    }
    // Only a new deep-link payload should trigger this loader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPayload])

  function parseText() {
    try {
      loadPayload(JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')))
    } catch {
      setError('JSON 格式不完整，请检查括号、引号和时间格式')
    }
  }

  async function readICS(file: File) {
    try {
      const content = await file.text()
      const parsed = parseICS(content)
      setFileName(file.name)
      loadPayload({ source: file.name, events: parsed })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法读取这个日历文件')
    }
  }

  function toggle(index: number) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index); else next.add(index)
      return next
    })
  }

  function confirmImport() {
    const imported = chosen.map((item) => toScheduleEvent({ ...item, calendar: item.calendar && Object.hasOwn(CALENDARS, item.calendar) ? item.calendar : 'work' }, source))
    if (!imported.length || !onImport(imported)) return
    setPlan('')
    setItems([])
    setSelected(new Set())
    setText('')
    setFileName('')
  }

  return <div className="import-view page-scroll">
    <div className="content-heading import-heading"><div><div className="ai-title-icon"><Sparkles size={22} /></div><h1>AI 日程导入</h1><p>用自然语言安排时间，或从 JSON 和日历文件导入。</p></div><div className="privacy-note"><ShieldCheck size={16} />导入前预览，不会静默修改日程</div></div>
    {onOpenMCP && tab === 'gpt' && items.length === 0 && <button className="mcp-inline" onClick={onOpenMCP}><Link2 size={15} />想直接在 ChatGPT 对话里安排日程？<strong>接入桌面端</strong></button>}
    <div className="import-source-row"><span>适用于</span>{['Kimi', 'ChatGPT', 'Claude', '自定义 Agent'].map((name) => <div key={name}><Bot size={14} />{name}</div>)}</div>
    <div className="import-tabs" role="tablist">
      {([['gpt','GPT 排程',Sparkles],['json','JSON 导入',Braces],['ics','日历文件',Calendar],['guide','接入指南',Link2]] as const).map(([id, label, Icon]) =>
        <button key={id} role="tab" aria-selected={tab===id} className={tab===id?'active':''} disabled={busy} onClick={()=>switchTab(id)}><Icon size={16}/>{label}</button>
      )}
    </div>

    {items.length > 0 ? <section className="import-preview">
      <div className="preview-header"><div><span className="source-icon"><Sparkles size={19} /></span><div><h2>导入预览</h2><p>来自 {source} · 共 {items.length} 项日程</p></div></div><button className="text-button" onClick={() => { setItems([]); setSelected(new Set()); setError('') }}>返回编辑</button></div>
      <div className="preview-notice"><CheckCircle2 size={17} /><span>重复项已跳过。请核对时间、重复规则和提醒，再确认加入。</span></div>
      <div className="preview-list">{items.map((item, index) => {
        const {duplicate, conflict} = reviews[index]
        const calendar = CALENDARS[item.calendar || 'work'] || CALENDARS.work
        return <label key={`${item.title}-${index}`} className={`preview-item ${!duplicate && selected.has(index) ? 'selected' : ''} ${duplicate ? 'duplicate' : ''}`}>
          <input type="checkbox" checked={!duplicate && selected.has(index)} disabled={duplicate} onChange={() => toggle(index)} aria-label={`选择 ${item.title}`} />
          <span className="preview-checkbox">{!duplicate && selected.has(index) && <Check size={14} />}</span>
          <span className="preview-calendar-dot" style={{ background: calendar.color }} />
          <div className="preview-item-copy">
            <div><strong>{item.title}</strong>{duplicate && <span className="status-badge neutral">重复日程</span>}{conflict && <span className="status-badge warning"><AlertTriangle size={11} />时间冲突</span>}</div>
            <p>{item.allDay ? item.start.slice(0,10) + (item.end && item.end.slice(0,10)!==item.start.slice(0,10) ? ' 至 '+item.end.slice(0,10) : '') + ' 全天' : formatSmartDate(item.start)+' – '+(item.end?.slice(0,10)===item.start.slice(0,10)?item.end?.slice(11):formatSmartDate(item.end || item.start))}{item.location && ' · '+item.location}</p>
            <span>{calendar.name} · {item.reminder===-1?'不提醒':item.reminder===0?'开始时提醒':`提前 ${item.reminder} 分钟提醒`}{item.repeat && item.repeat!=='none' && ' · '+ (item.rrule || ({daily:'每天',weekly:'每周',monthly:'每月',yearly:'每年'})[item.repeat])}{item.exdates?.length ? ` · 排除 ${item.exdates.length} 天` : ''}</span>
            {item.notes && <p>{item.notes}</p>}
          </div>
        </label>
      })}</div>
      <div className="preview-actions"><button className="secondary-button" disabled={!chosen.length} onClick={() => copyText(encodeImportLink({ source, events: chosen }), '导入链接已复制')}><Link2 size={16} />复制一键导入链接</button><div><span>已选择 {chosen.length} 项</span><button className="primary-button" disabled={!chosen.length} onClick={confirmImport}>加入日历<ArrowRight size={16} /></button></div></div>
    </section> : <>
      {tab === 'gpt' && <GPTPanel text={plan} setText={setPlan} error={error} setError={setError}
        busy={busy} setBusy={setBusy} onPlan={loadPayload}
        onCopy={()=>void copyText(agentPrompt+'\n\n我的安排：\n'+plan,'提示词和安排已复制')}
        onManual={()=>switchTab('json')} />}
      {tab === 'json' && <div className="import-workspace"><section className="json-input-section"><div className="section-title-row"><div><h2>粘贴 AI 生成的日程</h2><p>支持单条日程、数组和包含 events 的 JSON。</p></div><button className="text-button" onClick={() => { setText(JSON.stringify(SAMPLE_IMPORT, null, 2)); setError('') }}>试用示例</button></div><textarea className="json-textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder={'{\n  "source": "Kimi",\n  "events": [\n    {\n      "title": "产品评审",\n      "start": "2026-11-23T10:00",\n      "end": "2026-11-23T11:00"\n    }\n  ]\n}'} spellCheck={false} aria-label="AI 日程 JSON" />{error && <p className="form-error" role="alert">{error}</p>}<div className="json-actions"><button className="secondary-button" onClick={() => copyText(agentPrompt, 'Agent 提示词已复制')}><Copy size={15} />复制提示词</button><button className="primary-button" disabled={!text.trim()} onClick={parseText}>检查并预览<ArrowRight size={16} /></button></div></section><aside className="import-how"><span className="how-icon"><Bot size={24} /></span><h3>三步完成安排</h3><ol><li><span>1</span><div><strong>让 AI 整理日程</strong><p>复制提示词，交给任意 AI 或 Agent。</p></div></li><li><span>2</span><div><strong>粘贴或打开链接</strong><p>统一识别标题、时间、地点与提醒。</p></div></li><li><span>3</span><div><strong>确认后加入日历</strong><p>自动检查冲突，导入后立即生效。</p></div></li></ol></aside></div>}
      {tab === 'ics' && <section className="file-import-section"><button className="file-dropzone" onClick={() => fileRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const file = e.dataTransfer.files[0]; if (file) readICS(file) }}><span><UploadCloud size={30} /></span><h2>选择或拖入日历文件</h2><p>支持标准 .ics 文件，可批量导入多个日程</p><span className="small-button">选择文件</span></button><input ref={fileRef} type="file" accept=".ics,text/calendar" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) readICS(file); e.target.value = '' }} />{fileName && <p className="selected-file"><Calendar size={15} />{fileName}</p>}{error && <p className="form-error" role="alert">{error}</p>}<div className="file-format-note"><CalendarCheck size={20} /><div><strong>开放格式，不被平台锁定</strong><p>遵循 iCalendar 标准。你也可以随时从“设置与数据”导出自己的日历。</p></div></div></section>}
      {tab === 'guide' && <div className="integration-guide"><section><h2>给任意 AI 或 Agent 的标准格式</h2><p>复制下面的提示词，让 AI 直接生成兼容内容。无需为不同平台维护私有格式。</p><button className="primary-button" onClick={() => copyText(agentPrompt, 'Agent 提示词已复制')}><Copy size={16} />复制 Agent 提示词</button><pre>{agentPrompt}</pre></section><aside><h3>一键导入链接</h3><p>Agent 可将同样的 JSON 编码到 <code>?import=</code> 参数中。用户打开链接后会先看到预览，再确认导入。</p><div className="guide-security"><ShieldCheck size={18} /><span>链接只包含日程内容，不需要账号或访问密钥。</span></div><h3>从 ChatGPT 编辑日程</h3><p>在 Dayflow 桌面版的「ChatGPT 接入」中绑定本机桌面端。绑定后可在本机对话里查询、新建和修改日程，无需填写 API 密钥。</p>{onOpenMCP && <button className="small-button" onClick={onOpenMCP}><Link2 size={14}/>管理 ChatGPT 接入</button>}<h3>本地与后台提醒</h3><p>{isWindowsApp() ? '在「设置与数据」中开启系统通知。关闭窗口后 Dayflow 会留在系统托盘，完全退出后停止提醒。' : '网页版在页面打开时检查通知。macOS 版会将日程与提醒同步到系统通知，退出应用后仍可送达。'}</p></aside></div>}
    </>}
  </div>
}
