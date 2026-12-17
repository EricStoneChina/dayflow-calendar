import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SetStateAction } from 'react'
import { toast } from 'sonner'
import { libraryKey, loadLibrary, saveLibrary } from '@/lib/backup'
import type { Library } from '@/lib/backup'
import { DEFAULT_CALENDARS } from '@/types'

function initial(): { data: Library; blocked: boolean } {
  const theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  try {
    return { data: loadLibrary(window.localStorage, theme), blocked: false }
  } catch {
    return { data: {events: [], reminders: [], calendars: DEFAULT_CALENDARS, enabledCalendars: Object.keys(DEFAULT_CALENDARS), theme}, blocked: true }
  }
}

export function useLibrary() {
  const [snapshot, render] = useState(initial)
  const latest = useRef(snapshot)
  const commit = useCallback((patch: Partial<Library>, restore = false) => {
    const current = latest.current
    if (current.blocked && !restore) {
      toast.error('读取本地数据失败，已暂停写入。请先检查存储权限或恢复有效备份。')
      return false
    }
    const data = { ...current.data, ...patch }
    try {
      saveLibrary(window.localStorage, data)
    } catch {
      toast.error('无法保存，本次更改未生效。请检查存储空间或权限。')
      return false
    }
    latest.current = { data, blocked: false }
    render(latest.current)
    return true
  }, [])

  useEffect(() => {
    if (latest.current.blocked) return
    try {
      if (window.localStorage.getItem(libraryKey) === null) saveLibrary(window.localStorage, latest.current.data)
    } catch {
      toast.error('无法创建本地存档。原有数据已保留，请备份并检查可用空间。')
    }
  }, [])

  const setters = useMemo(() => {
    function setter<K extends keyof Library>(field: K) {
      return (change: SetStateAction<Library[K]>) => {
        const next = typeof change === 'function' ? change(latest.current.data[field]) : change
        return commit({[field]: next})
      }
    }
    return {setEvents: setter('events'), setReminders: setter('reminders'), setCalendars: setter('calendars'),
      setEnabledCalendars: setter('enabledCalendars'), setTheme: setter('theme')}
  }, [commit])
  return { ...snapshot, ...setters, commit, latest }
}
