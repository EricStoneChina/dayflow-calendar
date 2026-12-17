import { useCallback, useEffect, useRef, useState } from 'react'
import { isNativeApp, nativeRequest } from '@/lib/nativeBridge'

const labels = {
  missing: '未绑定', bound: '已绑定', checking: '检查中', install: '待安装',
  client: '缺少客户端', runtime: '缺少环境', disabled: '已停用', conflict: '检查路径', error: '需检查',
}
type Status = {
  state: keyof typeof labels
  enabled: boolean
  node?: string
  bridge?: string
  message?: string
  error?: string
  verified?: boolean
  hasChatGPT?: boolean
}
type Action = 'status' | 'connect' | 'test' | 'pause' | 'resume'

export function useMCP() {
  const native = isNativeApp()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Status>({ state: 'checking', enabled: false })
  const [busy, setBusy] = useState<Action | null>(null)
  const running = useRef(false)
  const run = useCallback(async (action: Action) => {
    if (running.current || !native) return
    running.current = true
    setBusy(action)
    try {
      if (action === 'pause' || action === 'resume') {
        const response = await nativeRequest<Partial<Status>>('calendar.setAccess', { enabled: action === 'resume' })
        setStatus(current => ({ ...current, enabled: response.enabled ?? current.enabled, error: response.error, verified: undefined }))
      } else {
        const response = await nativeRequest<Status>(`mcp.${action}`, {}, 55_000)
        if (!response.state || !Object.hasOwn(labels, response.state)) throw Error('No status')
        setStatus(response)
      }
    } catch {
      setStatus(current => ({ ...current, state: 'error', verified: undefined, message: '', error: '检查未完成，请重新检查。若仍无响应，请退出并重新打开 Dayflow。' }))
    } finally {
      running.current = false
      setBusy(null)
    }
  }, [native])

  useEffect(() => {
    // Wait for app.ready to restore the saved access preference first.
    if (!native) return
    const timer = window.setTimeout(() => void run('status'), 0)
    return () => window.clearTimeout(timer)
  }, [native, run])

  return {
    native, open, setOpen, status, busy, run,
    show: () => { setOpen(true); void run('status') },
    label: status.state === 'bound' && !status.enabled ? '已暂停' : labels[status.state],
    active: status.state === 'bound' && status.enabled,
  }
}
