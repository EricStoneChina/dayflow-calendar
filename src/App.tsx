import type { MouseEvent } from 'react'
import { isNativeMacApp, isWindowsApp, nativeRequest } from '@/lib/nativeBridge'
import { newId } from '@/lib/newId'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Keyboard, Menu, PanelLeftClose, PanelLeftOpen, PanelRight, Plus, Sparkles, Sun } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { MCPDialog } from '@/components/MCPDialog'
import { useMCP } from '@/hooks/useMCP'
import { AppSidebar } from '@/components/AppSidebar'
import { CalendarLabelsDialog } from '@/components/CalendarLabelsDialog'
import { CalendarViews, DayInspector } from '@/components/CalendarViews'
import { EventDialog } from '@/components/EventDialog'
import { ReminderDialog } from '@/components/ReminderDialog'
import { SettingsDialog } from '@/components/SettingsDialog'
import { ShortcutsDialog } from '@/components/ShortcutsDialog'
import { TodayView } from '@/components/TodayView'
import { RemindersView } from '@/components/RemindersView'
import { ImportView } from '@/components/ImportView'
import { useToday } from '@/hooks/useToday'
import { useLibrary } from '@/hooks/useLibrary'
import { validateBackup } from '@/lib/backup'
import { CalendarsContext } from '@/hooks/useCalendars'
import { addDays, moveMonth, createInitialEvents, createInitialReminders, decodeImportLink, downloadFile, eventsForDay, exportICS, formatMonth, localISO, startOfDay } from '@/lib/schedule'
import { runCalendarCommand } from '@/lib/calendarCommands'
import { buildNativeNotificationPlan } from '@/lib/notificationPlan'
import { getNativeNotificationPermission, isNativeApp, notifyNativeReady, openNativeNotificationSettings, reconcileNativeNotifications, requestNativeNotificationPermission, sendNativeTestNotification, subscribeNativeNotificationActions } from '@/lib/nativeNotifications'
import { calendarDefinition, DEFAULT_CALENDARS } from '@/types'
import type { AppView, CalendarId, CalendarView, ImportPayload, Reminder, ScheduleEvent } from '@/types'
import './App.css'

function dragWindow(event: MouseEvent<HTMLDivElement>) {
  if (event.button !== 0 || event.clientY > 62 || event.ctrlKey || !(event.target instanceof Element)) return
  const target = event.target
  if (!target.closest('.top-toolbar') && !target.matches('.desktop-sidebar .app-sidebar')) return
  if (target.closest('button, input, select, textarea, a, [role="button"]')) return
  event.preventDefault()
  void nativeRequest('window.drag').catch(() => undefined)
}

export default function App() {
  const { data, blocked, latest, commit, setEvents, setReminders, setEnabledCalendars, setTheme, setCalendars } = useLibrary()
  const { events, reminders, enabledCalendars, calendars, theme } = data
  useEffect(() => {
    if (blocked) toast.error('本地数据无法读取，已暂停写入。请检查存储权限或在设置中恢复有效备份。', { id: 'blocked', duration: Infinity })
    else toast.dismiss('blocked')
  }, [blocked])
  const [view, setView] = useState<AppView>('calendar')
  const [calendarView, setCalendarView] = useState<CalendarView>('month')
  const [selectedDate, setSelectedDate] = useState(new Date())
  const [inspectorVisible, setInspectorVisible] = useState(true)
  const [sidebarVisible, setSidebarVisible] = useState(true)
  const [mobileSidebar, setMobileSidebar] = useState(false)
  const [eventOpen, setEventOpen] = useState(false)
  const [editingEvent, setEditingEvent] = useState<ScheduleEvent | null>(null)
  const [reminderOpen, setReminderOpen] = useState(false)
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null)
  const [calendarLabelsOpen, setCalendarLabelsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [pendingPayload, setPendingPayload] = useState<ImportPayload | null>(null)
  const [notificationState, setNotificationState] = useState<NotificationPermission | 'unsupported'>(() => isNativeApp() ? 'default' : 'Notification' in window ? Notification.permission : 'unsupported')
  const [notificationBusy, setNotificationBusy] = useState(false)
  const notified = useRef(new Set<string>())
  const nativeReadySent = useRef(false)
  const notificationRequesting = useRef(false)
  const permissionRevision = useRef(0)

  const visibleEvents = useMemo(() => events.filter((event) => enabledCalendars.includes(event.calendar)), [events, enabledCalendars])
  const today = useToday()
  const todayEvents = useMemo(() => eventsForDay(visibleEvents, new Date(today + 'T12:00')), [visibleEvents, today])
  const activeReminderCount = useMemo(() => reminders.filter(task => !task.completed).length, [reminders])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    document.documentElement.style.colorScheme = theme
    if (isWindowsApp()) void nativeRequest('window.theme', {theme}).catch(() => undefined)
  }, [theme])

  useEffect(() => {
    const preview = (value: string) => {
      try {
        setPendingPayload(decodeImportLink(value))
        setView('import')
      } catch {
        toast.error('导入链接无法识别', { description: '请让 AI 重新生成导入链接。' })
      }
    }
    const value = new URLSearchParams(window.location.search).get('import')
    if (value) {
      preview(value)
      window.history.replaceState({}, '', window.location.pathname)
    }
    return window.dayflowWindows?.onImport(preview)
  }, [])

  useEffect(() => {
    if (!isNativeApp()) return
    const revision = ++permissionRevision.current
    void getNativeNotificationPermission().then((permission) => {
      if (revision === permissionRevision.current) setNotificationState(permission)
    })
  }, [])

  useEffect(() => {
    if (isNativeApp()) return
    function checkNotifications() {
      if (notificationState !== 'granted') return
      const now = Date.now()
      const baseDay = startOfDay(new Date(now))
      for (let offset = -1; offset <= 2; offset += 1) {
        eventsForDay(events, addDays(baseDay, offset)).forEach(({ event, start }) => {
          if (!Number.isFinite(event.reminder) || event.reminder < 0) return
          const startMs = start.getTime()
          const notifyAt = startMs - event.reminder * 60_000
          const key = `event-${event.id}-${startMs}-${notifyAt}`
          if (notifyAt <= now && startMs >= now - 60_000 && !notified.current.has(key)) {
            const startLabel = event.allDay ? '全天' : new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(start)
            new Notification(event.title, { body: `${startLabel} 开始${event.location ? ` · ${event.location}` : ''}`, tag: key })
            notified.current.add(key)
          }
        })
      }
      reminders.forEach((task) => {
        if (task.completed || !task.due) return
        const due = +new Date(task.due)
        if (!Number.isFinite(due)) return
        const key = `task-${task.id}-${due}`
        if (due <= now && due >= now - 60_000 && !notified.current.has(key)) {
          new Notification(task.title, { body: '提醒事项到期了', tag: key })
          notified.current.add(key)
        }
      })
    }
    checkNotifications()
    const timer = window.setInterval(checkNotifications, 30_000)
    return () => window.clearInterval(timer)
  }, [events, reminders, notificationState])

  useEffect(() => {
    if (blocked || !isNativeApp() || notificationState !== 'granted') return
    let active = true
    const synchronize = () => {
      if (!active) return
      const plan = buildNativeNotificationPlan(events, reminders, calendars)
      void reconcileNativeNotifications(plan)
    }
    synchronize()
    const timer = window.setInterval(synchronize, 15 * 60_000)
    window.addEventListener('focus', synchronize)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', synchronize)
    }
  }, [events, reminders, calendars, notificationState, blocked])

  useEffect(() => {
    if (!isNativeApp()) return
    const refreshPermission = () => {
      if (notificationRequesting.current) return
      const revision = ++permissionRevision.current
      void getNativeNotificationPermission().then((permission) => {
        if (revision === permissionRevision.current) setNotificationState(permission)
      })
    }
    window.addEventListener('focus', refreshPermission)
    return () => window.removeEventListener('focus', refreshPermission)
  }, [])

  function changeView(next: AppView) {
    setView(next)
    setMobileSidebar(false)
  }

  function createEvent(date = selectedDate) {
    setSelectedDate(date)
    setEditingEvent(null)
    setEventOpen(true)
  }

  function openEvent(event: ScheduleEvent) {
    setEditingEvent(event)
    setEventOpen(true)
  }

  function saveEvent(event: ScheduleEvent) {
    if (editingEvent && latest.current.data.events.find((item) => item.id === event.id) !== editingEvent) {
      toast.error('这项日程已有更新，请重新打开后再编辑。')
      return
    }
    if (!setEvents((current) => current.some((item) => item.id === event.id) ? current.map((item) => item.id === event.id ? event : item) : [...current, event])) return
    setSelectedDate(new Date(event.start))
    setEventOpen(false)
    toast.success(editingEvent ? '日程已更新' : '日程已添加')
  }

  function deleteEvent(id: string) {
    const deleted = events.find((event) => event.id === id)
    if (!deleted) return
    if (!setEvents((current) => current.filter((event) => event.id !== id))) return
    setEventOpen(false)
    toast.success('日程已删除', { duration: 5000, action: { label: '撤销', onClick: () => setEvents((current) => current.some((event) => event.id === deleted.id) ? current : [...current, deleted]) } })
  }

  function createReminder() {
    setEditingReminder(null)
    setReminderOpen(true)
  }

  function openReminder(reminder: Reminder) {
    setEditingReminder(reminder)
    setReminderOpen(true)
  }

  function saveReminder(reminder: Reminder) {
    if (editingReminder && latest.current.data.reminders.find(item => item.id === reminder.id) !== editingReminder) {
      toast.error('这条提醒已有更新，请重新打开后再编辑。')
      return
    }
    if (!setReminders((current) => current.some((item) => item.id === reminder.id) ? current.map((item) => item.id === reminder.id ? reminder : item) : [...current, reminder])) return
    setReminderOpen(false)
    toast.success(editingReminder ? '提醒事项已更新' : '提醒事项已添加')
  }

  function toggleReminder(id: string) {
    if (!setReminders((current) => current.map((task) => task.id === id ? { ...task, completed: !task.completed } : task))) return
  }

  useEffect(() => {
    if (!isNativeApp()) return
    return subscribeNativeNotificationActions((action) => {
      if (action.action === 'complete') {
        if (action.kind !== 'reminder') return
        const task = reminders.find((item) => item.id === action.entityId)
        if (!task) return
        if (editingReminder?.id === action.entityId) {
          setReminderOpen(false)
          setEditingReminder(null)
        }
        if (task.completed) return
        if (!setReminders((current) => current.map((item) => item.id === action.entityId ? { ...item, completed: true } : item))) return
        toast.success('提醒事项已完成', { description: task.title })
        return
      }
      if (action.kind === 'event') {
        const event = events.find((item) => item.id === action.entityId)
        if (!event) {
          toast.info('这项日程已不存在')
          return
        }
        const occurrence = action.occurrenceStart ? new Date(action.occurrenceStart) : new Date(event.start)
        setSelectedDate(Number.isNaN(occurrence.getTime()) ? new Date(event.start) : occurrence)
        setView('calendar')
        setReminderOpen(false)
        setEditingReminder(null)
        setEditingEvent(event)
        setEventOpen(true)
      } else {
        const reminder = reminders.find((item) => item.id === action.entityId)
        if (!reminder) {
          toast.info('这项提醒已不存在')
          return
        }
        setView('reminders')
        setEventOpen(false)
        setEditingEvent(null)
        setEditingReminder(reminder)
        setReminderOpen(true)
      }
    })
  }, [events, reminders, editingReminder, setReminders])

  useLayoutEffect(() => {
    if (!isNativeApp()) return
    window.__dayflowCalendarCommand = (command) => {
      if (latest.current.blocked) return { error: 'Calendar storage unavailable.' }
      let outcome: ReturnType<typeof runCalendarCommand>
      try {
        outcome = runCalendarCommand(command, { events: latest.current.data.events, calendars })
      } catch (error) {
        return { error: error instanceof Error ? error.message : 'Dayflow could not process the calendar request.' }
      }
      if (outcome.events) {
        try {
          if (!setEvents(outcome.events)) return { error: 'Dayflow could not save the event to local storage.' }
        } catch {
          return { error: 'Dayflow could not save the event to local storage.' }
        }
        toast.success(outcome.result.status === 'created' ? 'ChatGPT 已新建日程' : 'ChatGPT 已修改日程', { id: 'mcp-save', duration: 1800, position: 'top-right' })
      }
      return { result: outcome.result }
    }
    const unsubscribe = window.dayflowWindows?.onCalendar(window.__dayflowCalendarCommand)
    return () => { unsubscribe?.(); delete window.__dayflowCalendarCommand }
  }, [calendars, latest, setEvents])

  useEffect(() => {
    if (!isNativeApp() || nativeReadySent.current) return
    nativeReadySent.current = true
    notifyNativeReady()
  }, [])

  function deleteReminder(id: string) {
    const deleted = reminders.find((task) => task.id === id)
    if (!deleted) return
    if (!setReminders((current) => current.filter((task) => task.id !== id))) return
    setReminderOpen(false)
    toast.success('提醒事项已删除', { duration: 5000, action: { label: '撤销', onClick: () => setReminders((current) => current.some((task) => task.id === deleted.id) ? current : [...current, deleted]) } })
  }

  function moveEvent(id: string, date: Date) {
    const original = latest.current.data.events.find((event) => event.id === id)
    if (!original || original.repeat !== 'none') return
    const originalStart = new Date(original.start)
    const movedStart = new Date(date)
    movedStart.setHours(originalStart.getHours(), originalStart.getMinutes(), 0, 0)
    const movedEnd = new Date(movedStart.getTime() + (+new Date(original.end) - +originalStart))
    if (localISO(movedStart) === original.start) return
    const moved = { ...original, start: localISO(movedStart), end: localISO(movedEnd) }
    if (!setEvents((current) => current.map((event) => event.id === id ? moved : event))) return
    setSelectedDate(date)
    toast.success(`已移到 ${new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(date)}`, { duration: 5000, action: { label: '撤销', onClick: () => setEvents((current) => current.map((event) => event.id === id && event.start === moved.start && event.end === moved.end ? { ...event, start: original.start, end: original.end } : event)) } })
  }

  function moveDate(direction: number) {
    const next = new Date(selectedDate)
    if (calendarView === 'month') { setSelectedDate(moveMonth(next, direction)); return }
    else if (calendarView === 'week') next.setDate(next.getDate() + direction * 7)
    else if (calendarView === 'agenda') next.setDate(next.getDate() + direction * 35)
    else next.setDate(next.getDate() + direction)
    setSelectedDate(next)
  }

  function showDay(date: Date) {
    setSelectedDate(date)
    setCalendarView('day')
  }

  async function enableNotifications() {
    if (notificationRequesting.current || (!isNativeApp() && !('Notification' in window))) return
    notificationRequesting.current = true
    setNotificationBusy(true)
    const revision = ++permissionRevision.current
    try {
      const permission = isNativeApp()
        ? await requestNativeNotificationPermission()
        : await Notification.requestPermission()
      if (revision !== permissionRevision.current) return
      setNotificationState(permission)
      if (permission === 'granted') toast.success('系统通知已开启', { description: isWindowsApp() ? '关闭窗口后会留在系统托盘。彻底退出后将停止提醒。' : isNativeMacApp() ? '退出 Dayflow 后，macOS 仍会送达已调度的提醒。' : undefined })
      else toast.info('未开启系统通知', { description: '你仍可以在应用内查看到期事项。' })
    } catch {
      toast.error('无法请求通知权限', { description: '请稍后重试或检查系统通知设置。' })
    } finally {
      notificationRequesting.current = false
      setNotificationBusy(false)
    }
  }

  async function disableNotifications() {
    if (notificationBusy || !isWindowsApp()) return
    setNotificationBusy(true)
    try {
      const result = await nativeRequest('notifications.disable')
      if (result.permission !== 'default') throw Error()
      setNotificationState('default')
      toast.success('系统通知已关闭')
    } catch { toast.error('未能关闭通知，请重试。') }
    finally { setNotificationBusy(false) }
  }

  async function testNotification() {
    if (isNativeApp()) {
      const sent = await sendNativeTestNotification()
      if (sent) toast.success('测试通知将在 3 秒后送达', { description: '可以切换到其他应用查看系统横幅。' })
      else toast.error('测试通知发送失败', { description: '请检查系统通知权限后重试。' })
      return
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') return
    new Notification('Dayflow', { body: '通知工作正常。重要的事，会准时提醒你。' })
    toast.success('测试通知已发送')
  }

  function importEvents(imported: ScheduleEvent[]) {
    if (!setEvents((current) => [...current, ...imported])) return false
    setSelectedDate(new Date(imported[0].start))
    setCalendarView('month')
    setView('calendar')
    toast.success(`已导入 ${imported.length} 项日程`, { description: '日程已保存到此设备。' })
    return true
  }

  function createCalendar(name: string, color: string) {
    const id = `custom-${newId()}`
    if (!commit({calendars: {...calendars, [id]: calendarDefinition(name, color)}, enabledCalendars: [...enabledCalendars,id]})) return
    toast.success(`已创建“${name}”`, { description: '现在可以在日程和提醒事项中选择它。' })
  }

  function deleteCalendar(id: CalendarId) {
    if (Object.hasOwn(DEFAULT_CALENDARS, id) || !Object.hasOwn(calendars, id)) return
    const target = Object.hasOwn(calendars, 'work') ? 'work' : Object.keys(calendars).find((key) => key !== id)
    if (!target) return
    const eventCount = events.filter((event) => event.calendar === id).length
    const reminderCount = reminders.filter((task) => task.list === id).length
    if (!window.confirm(`确定删除“${calendars[id].name}”吗？\n\n${eventCount} 项日程和 ${reminderCount} 项提醒事项将迁移到“${calendars[target].name}”，分类本身无法恢复。`)) return
    if (!commit({
      events: events.map(event => event.calendar === id ? {...event,calendar:target} : event),
      reminders: reminders.map(task => task.list === id ? {...task,list:target} : task),
      calendars: Object.fromEntries(Object.entries(calendars).filter(([key])=>key!==id)),
      enabledCalendars: enabledCalendars.filter(key=>key!==id),
    })) return
    if (editingEvent?.calendar === id) { setEventOpen(false); setEditingEvent(null) }
    if (editingReminder?.list === id) { setReminderOpen(false); setEditingReminder(null) }
    toast.success('自定义日历已删除', { description: `关联内容已迁移到“${calendars[target].name}”。` })
  }

  function resetCalendarAppearance() {
    if (!setCalendars((current) => ({ ...current, ...DEFAULT_CALENDARS }))) return
    toast.success('已恢复默认名称与配色', { description: '你创建的自定义日历保持不变。' })
  }

  async function exportBackup() {
    if (blocked) { toast.error("当前存档无法读取，已取消导出。"); return }
    try {
      const saved = await downloadFile(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), events, reminders, calendars, enabledCalendars, theme }, null, 2), `Dayflow备份-${new Date().toISOString().slice(0, 10)}.json`, 'application/json')
      if (saved) toast.success('备份已导出')
    } catch {
      toast.error('备份导出失败', { description: '请检查存储位置权限后重试。' })
    }
  }

  async function exportCalendarFile() {
    if (blocked) { toast.error("当前存档无法读取，已取消导出。"); return }
    try {
      const saved = await downloadFile(exportICS(events), `Dayflow-${new Date().toISOString().slice(0, 10)}.ics`, 'text/calendar;charset=utf-8')
      if (saved) toast.success('日历文件已导出')
    } catch {
      toast.error('日历导出失败', { description: '请检查存储位置权限后重试。' })
    }
  }

  async function restoreBackup(file: File) {
    try {
      const raw = JSON.parse(await file.text())
      const previous = latest.current
      const next = validateBackup(raw, previous.data.calendars)
      const warning = previous.blocked ? '本地数据无法读取，恢复将替换当前存档。' :
        `当前有 ${previous.data.events.length} 个日程和 ${previous.data.reminders.length} 个提醒事项。`
      if (!window.confirm(`${warning}\n\n将用备份中的 ${next.events.length} 个日程和 ${next.reminders.length} 个提醒事项替换本机数据及设置。此操作无法撤销，建议先导出当前备份。\n\n确定恢复吗？`)) return
      if (latest.current !== previous) { toast.error('日历在确认时已有更新，请重新选择备份。'); return }
      if (!commit(next, true)) return
      setEventOpen(false)
      setReminderOpen(false)
      setSettingsOpen(false)
      setView('calendar')
      toast.dismiss()
      toast.success('备份与个性化设置已恢复')
    } catch (error) {
      const message = error instanceof SyntaxError ? '请检查 JSON 文件是否完整。' : error instanceof Error ? error.message : '请选择 Dayflow 备份。'
      toast.error('恢复已取消，原数据未更改', { description: message })
    }
  }

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.key === 'Escape') { setMobileSidebar(false); return }
      const target = event.target as HTMLElement
      if (event.metaKey || event.ctrlKey || event.altKey || target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if (document.querySelector('[data-slot="dialog-content"]')) return
      const key = event.key.toLowerCase()
      if (key === 'n') { event.preventDefault(); setEditingEvent(null); setEventOpen(true) }
      else if (key === 'r') { event.preventDefault(); setEditingReminder(null); setReminderOpen(true) }
      else if (key === 't') { event.preventDefault(); setSelectedDate(new Date()); setView('calendar') }
      else if (key === '?') { event.preventDefault(); setShortcutsOpen(true) }
      else if (['1', '2', '3', '4'].includes(key)) {
        event.preventDefault()
        setView('calendar')
        setCalendarView((['month', 'week', 'day', 'agenda'] as CalendarView[])[Number(key) - 1])
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  const connection = useMCP()
  function showMCP() {
    setMobileSidebar(false)
    setSettingsOpen(false)
    connection.show()
  }
  const sidebar = <AppSidebar blocked={blocked} view={view} onViewChange={changeView} enabledCalendars={enabledCalendars}
    onToggleCalendar={(id) => setEnabledCalendars((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
    todayCount={todayEvents.length} reminderCount={activeReminderCount}
    onEditCalendars={() => { setCalendarLabelsOpen(true); setMobileSidebar(false) }}
    onOpenSettings={() => { setSettingsOpen(true); setMobileSidebar(false) }}
    mcpLabel={connection.native ? connection.label : undefined} mcpActive={connection.active} onOpenMCP={showMCP} />
  const calendarViewProps = {
    events: visibleEvents, reminders, selectedDate, calendarView, onSelectDate: setSelectedDate,
    onOpenEvent: openEvent, onOpenReminder: openReminder, onCreateEvent: createEvent, onShowDay: showDay, onMoveEvent: moveEvent, onToggleReminder: toggleReminder, inspectorVisible,
  }

  return <CalendarsContext.Provider value={calendars}><div
    className={`app-shell ${sidebarVisible ? '' : 'sidebar-hidden'} ${isWindowsApp() ? 'windows-window' : isNativeMacApp() ? 'mac-window' : ''}`}
    onMouseDown={isNativeMacApp() ? dragWindow : undefined}>
    <div className={`desktop-sidebar ${sidebarVisible ? '' : 'collapsed'}`}>{sidebar}</div>
    {mobileSidebar && <div className="mobile-sidebar-overlay" onClick={() => setMobileSidebar(false)}><div onClick={(e) => e.stopPropagation()}>{sidebar}</div></div>}
    <div className="app-content">
      <header className={view === 'calendar' ? 'top-toolbar calendar-toolbar' : 'top-toolbar'}>
        <button className="icon-button desktop-sidebar-toggle" onClick={() => setSidebarVisible((value) => !value)} aria-label={sidebarVisible ? '隐藏侧栏' : '显示侧栏'}>{sidebarVisible ? <PanelLeftClose size={19} /> : <PanelLeftOpen size={19} />}</button>
        <button className="icon-button mobile-menu-button" onClick={() => setMobileSidebar(true)} aria-label="打开导航"><Menu size={20} /></button>
        {view === 'calendar' ? <>
          <div className="calendar-heading"><h1>{calendarView === 'agenda' ? '日程列表' : formatMonth(selectedDate)}</h1></div>
          <div className="toolbar-context">
            <div className="date-nav">
              <button onClick={() => moveDate(-1)} aria-label="上一时间段"><ChevronLeft size={18} /></button>
              <button onClick={() => moveDate(1)} aria-label="下一时间段"><ChevronRight size={18} /></button>
            </div>
            <button className="today-button" onClick={() => setSelectedDate(new Date())}>今天</button>
          </div>
          <div className="toolbar-spacer" />
          <div className="view-segmented" role="group" aria-label="日历视图">
            {(['month', 'week', 'day', 'agenda'] as CalendarView[]).map((item) =>
              <button key={item} aria-pressed={calendarView === item} className={calendarView === item ? 'active' : ''} onClick={() => setCalendarView(item)}>
                {({ month: '月', week: '周', day: '日', agenda: '列表' })[item]}
              </button>)}
          </div>
        </> : <div className="toolbar-context"><span>{view === 'today' ? '今日概览' : view === 'reminders' ? '我的清单' : 'AI 导入'}</span></div>}
        <div className="toolbar-spacer" />
        <button className="icon-button shortcuts-trigger" onClick={() => setShortcutsOpen(true)} aria-label="键盘快捷键" title="键盘快捷键（?）"><Keyboard size={18} /></button>
        <DropdownMenu><DropdownMenuTrigger asChild><button className="add-button" aria-label="新建"><Plus size={17} /><span>新建</span><ChevronDown size={13} /></button></DropdownMenuTrigger><DropdownMenuContent align="end" className="quick-add-menu"><DropdownMenuItem onSelect={() => createEvent()}><CalendarDays size={16} />新建日程</DropdownMenuItem><DropdownMenuItem onSelect={createReminder}><CheckCircle2 size={16} />新建提醒事项</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
        {view === 'calendar' && <button className="icon-button inspector-toggle" onClick={() => setInspectorVisible(current => !current)} aria-label={inspectorVisible ? '隐藏当天详情' : '显示当天详情'} title="当天详情" aria-pressed={inspectorVisible}><PanelRight size={18} /></button>}
      </header>

      {view === 'calendar' && <div className={`calendar-screen ${inspectorVisible ? '' : 'no-inspector'}`}>
        <main className="calendar-main"><CalendarViews {...calendarViewProps} /></main>
        {inspectorVisible && <DayInspector {...calendarViewProps} />}
      </div>}
      {view === 'today' && <TodayView occurrences={todayEvents} today={today} reminders={reminders} onOpenEvent={openEvent} onOpenReminder={openReminder} onToggleReminder={toggleReminder} onCreateEvent={() => createEvent(new Date())} onOpenImport={() => setView('import')} onShowCalendar={() => { setSelectedDate(new Date()); setView('calendar') }} />}
      {view === 'reminders' && <RemindersView today={today} reminders={reminders} onOpenReminder={openReminder} onToggleReminder={toggleReminder} onCreateReminder={createReminder} />}
      {view === 'import' && <ImportView onOpenMCP={connection.native ? showMCP : undefined} events={events} pendingPayload={pendingPayload} onConsumePending={() => setPendingPayload(null)} onImport={importEvents} />}

      <nav className="mobile-bottom-nav" aria-label="移动端导航">{([{ id: 'today', label: '今天', icon: Sun }, { id: 'calendar', label: '日历', icon: CalendarDays }, { id: 'reminders', label: '提醒', icon: CheckCircle2 }, { id: 'import', label: 'AI 导入', icon: Sparkles }] as const).map((item) => <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}><item.icon size={20} /><span>{item.label}</span></button>)}</nav>
    </div>

    {eventOpen && <EventDialog key={editingEvent?.id || 'new-event'} open event={editingEvent} defaultDate={selectedDate} onOpenChange={setEventOpen} onSave={saveEvent} onDelete={deleteEvent} />}
    {reminderOpen && <ReminderDialog key={editingReminder?.id || 'new-reminder'} open reminder={editingReminder} defaultDate={selectedDate} onOpenChange={setReminderOpen} onSave={saveReminder} onDelete={deleteReminder} />}
    {connection.native && <MCPDialog connection={connection} />}
    {calendarLabelsOpen && <CalendarLabelsDialog
      open
      onOpenChange={setCalendarLabelsOpen}
      calendars={calendars}
      onCalendarsChange={setCalendars}
      onCreateCalendar={createCalendar}
      onDeleteCalendar={deleteCalendar}
      onResetCalendars={resetCalendarAppearance}
    />}
    <SettingsDialog
      mcpLabel={connection.label}
      onOpenMCP={showMCP}
      open={settingsOpen}
      onOpenChange={setSettingsOpen}
      theme={theme}
      onThemeChange={setTheme}
      notificationState={notificationState}
      notificationBusy={notificationBusy}
      onEnableNotifications={enableNotifications}
      onDisableNotifications={disableNotifications}
      onTestNotification={testNotification}
      onOpenNotificationSettings={() => void openNativeNotificationSettings()}
      onExportICS={() => void exportCalendarFile()}
      onExportJSON={() => void exportBackup()}
      onImportJSON={restoreBackup}
      onReset={() => {
        if (window.confirm('确定恢复示例数据吗？当前的日程和提醒事项会被替换。')) {
          if (!commit({events:createInitialEvents(), reminders:createInitialReminders()})) return
          setSettingsOpen(false)
          toast.success('已恢复示例数据')
        }
      }}
    />
    <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    <Toaster theme={theme} position="bottom-center" closeButton toastOptions={{ className: 'app-toast' }} />
  </div></CalendarsContext.Provider>
}
