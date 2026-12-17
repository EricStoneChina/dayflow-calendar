import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, Copy, KeyRound, LoaderCircle, Sparkles } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { isNativeApp, isWindowsApp, nativeRequest } from '@/lib/nativeBridge'
import type { ImportPayload } from '@/types'

interface Props {
  text: string
  setText: (value: string) => void
  error: string
  setError: (value: string) => void
  onPlan: (plan: ImportPayload) => void
  onCopy: () => void
  onManual: () => void
  busy: boolean
  setBusy: (value: boolean) => void
}

export function GPTPanel({text, setText, error, setError, onPlan, onCopy, onManual, busy, setBusy}: Props) {
  const native = isNativeApp()
  const windows = isWindowsApp()
  const [editingKey, setEditingKey] = useState(false)
  const keyField = useRef<HTMLInputElement>(null)
  const [configured, setConfigured] = useState(false)
  const [checking, setChecking] = useState(native)

  useEffect(() => {
    if (!native) return
    let active = true
    nativeRequest<{configured?: boolean; error?: string}>('planner.status')
      .then(reply => {
        if (!active) return
        setConfigured(Boolean(reply.configured))
        if (reply.error) setError(reply.error)
      })
      .catch(() => { if (active) setError('暂时无法读取密钥状态。') })
      .finally(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [native, setError])

  async function keyAction(action: 'configure' | 'forget', key?: string) {
    setError('')
    if (windows && action === 'configure' && key === undefined) {
      setEditingKey(true)
      return
    }
    if (windows && action === 'forget' && !window.confirm('确认删除本机保存的 OpenAI API 密钥？')) return
    setChecking(true)
    try {
      const result = await nativeRequest<{configured?: boolean; error?: string}>('planner.'+action, key === undefined ? {} : {key}, 0)
      if (result.error) throw new Error(result.error)
      setConfigured(Boolean(result.configured))
      setEditingKey(false)
    } catch (error) {
      setError(error instanceof Error ? error.message : '请检查本机密钥存储权限。')
    } finally {
      setChecking(false)
    }
  }

  async function generate() {
    if (!configured || !text.trim() || checking || busy) return
    setError('')
    setBusy(true)
    try {
      const result = await nativeRequest<{plan?:string;error?:string}>('planner.generate',{text:text.trim()},95_000)
      if (result.error) throw new Error(result.error)
      if (!result.plan) throw new Error('没有收到有效的日程，请重试。')
      const payload = JSON.parse(result.plan)
      onPlan({source:'GPT-5.4 mini', events:payload.events})
    } catch (error) {
      setError(error instanceof Error ? error.message : '连接失败，请检查网络。')
    } finally {
      setBusy(false)
    }
  }

  return <div className="import-workspace planner">
    {windows && <Dialog open={editingKey} onOpenChange={open => { if (!checking) {setEditingKey(open); setError('')} }}>
      <DialogContent className="schedule-dialog api-key-dialog">
        <DialogHeader>
          <DialogTitle>设置 OpenAI API 密钥</DialogTitle>
          <DialogDescription>仅用于「生成并预览」。Windows 会加密保存密钥，日历备份中不会包含它。</DialogDescription>
        </DialogHeader>
        <form onSubmit={e => {
          e.preventDefault()
          if (!keyField.current || checking) return
          const key = keyField.current.value.trim()
          keyField.current.value = ''
          void keyAction('configure',key)
        }}>
          <input ref={keyField} type="password" autoFocus autoComplete="off" spellCheck={false} aria-label="OpenAI API 密钥" placeholder="sk-…" required maxLength={512} disabled={checking} />
          {error && <p role="alert" className="form-error">{error}</p>}
          <div className="dialog-actions"><span className="action-spacer" />
            <button type="button" className="secondary-button" disabled={checking} onClick={()=>{setEditingKey(false); setError('')}}>取消</button>
            <button type="submit" className="primary-button" disabled={checking}>{checking?'保存中…':'保存密钥'}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>}
    <section className="json-input-section">
      <div className="section-title-row">
        <div><h2>想安排什么？</h2><p>写下日期、时间和安排，可以一次写多件事。</p></div>
        <button className="text-button" disabled={busy} onClick={() => setText('明天下午三点到四点复习物理，提前 20 分钟提醒我。晚上七点半慢跑 30 分钟。')}>试用示例</button>
      </div>
      <textarea className="json-textarea planner-text" value={text} onChange={e => {setText(e.target.value); setError('')}} maxLength={5000}
        placeholder="例如，明天下午三点在图书馆复习物理 45 分钟，提前 10 分钟提醒我。" aria-label="自然语言安排" disabled={busy} />
      <div className="planner-detail"><span>{native ? 'GPT-5.4 mini' : 'ChatGPT 手动导入'}</span><span>{text.length} / 5000</span></div>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="json-actions">
        <button className="secondary-button" disabled={busy} onClick={onCopy}><Copy size={15}/>复制提示词和安排</button>
        {native ? configured
          ? <button className="primary-button" disabled={busy || checking || !text.trim()} onClick={generate}>
              {busy ? <><LoaderCircle size={16} className="animate-spin"/>正在生成…</> : <><Sparkles size={15}/>生成并预览</>}
            </button>
          : <button className="primary-button" disabled={checking} onClick={()=>keyAction('configure')}><KeyRound size={15}/>{checking?'读取中…':'设置 API 密钥'}</button>
          : <button className="primary-button" onClick={onManual}>粘贴结果<ArrowRight size={15}/></button>}
      </div>
      {native && <p className="planner-disclosure">点击生成会将输入内容、本地时间和时区发给 OpenAI，按 API 用量计费。已有日程留在本机，确认后才会加入新日程。</p>}
    </section>
    <aside className="import-how">
      {native && <div className="planner-account">
        <strong><CheckCircle2 size={15}/> {checking?'正在检查密钥':configured?'已保存 API 密钥':'使用 OpenAI API'}</strong>
        <p>{windows ? '密钥由 Windows 加密保存在本机' : '密钥由 macOS 钥匙串管理'}，独立于 ChatGPT 订阅。<a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">管理密钥 ↗</a></p>
        {configured && <div>
          <button className="text-button" disabled={busy || checking} onClick={()=>keyAction('configure')}>更换密钥</button>
          <button className="text-danger" disabled={busy || checking} onClick={()=>keyAction('forget')}>移除密钥</button>
        </div>}
      </div>}
      <h3>{native ? '没有 API 密钥？' : '用 ChatGPT 整理安排'}</h3>
      <ol>
        <li><span>1</span><div><strong>复制提示词和安排</strong><p>包含你写下的内容、日期和分类名称。</p></div></li>
        <li><span>2</span><div><strong>粘贴到 <a href="https://chatgpt.com/" target="_blank" rel="noreferrer">ChatGPT ↗</a></strong><p>复制它回复的 JSON。</p></div></li>
        <li><span>3</span><div><button className="text-button" onClick={onManual} disabled={busy}>粘贴结果并检查 →</button><p>核对每个时间段后再加入日历。</p></div></li>
      </ol>
    </aside>
  </div>
}
