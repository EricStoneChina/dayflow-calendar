import { calendarDefinition, DEFAULT_CALENDARS } from '@/types'
import type { CalendarMap, ScheduleEvent, Reminder } from '@/types'
import { createInitialEvents, createInitialReminders, isCalendarId, normalizeImport, validLocalDate } from './schedule'

export type Library = {
  events: ScheduleEvent[]
  reminders: Reminder[]
  calendars: CalendarMap
  enabledCalendars: string[]
  theme: 'light' | 'dark'
}

export const libraryKey = 'dayflow-library-v3'

function requireValid(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function validEntry(entry: ScheduleEvent | Reminder, ids: Set<string>) {
  if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)) return false
  ids.add(entry.id)
  return typeof entry.title === 'string' && entry.title.trim() &&
    typeof entry.createdAt === 'string' && Number.isFinite(Date.parse(entry.createdAt)) &&
    (entry.notes === undefined || typeof entry.notes === 'string')
}

function parseLibrary(raw: unknown, allowEmpty: boolean, defaults: CalendarMap): Library {
  const data = raw as Partial<Library> & {version?: number}
  requireValid(data && Array.isArray(data.events) && Array.isArray(data.reminders), '文件中缺少日程或提醒事项列表。')
  requireValid(data.version === undefined || [1,2,3].includes(data.version), '不支持该备份版本。')
  requireValid(allowEmpty || data.events.length + data.reminders.length > 0, '备份没有日程或提醒事项，已取消恢复。')
  const calendars: CalendarMap = { ...DEFAULT_CALENDARS }
  const labels = data.calendars === undefined ? defaults : data.calendars
  requireValid(labels && typeof labels === 'object' && !Array.isArray(labels), '日历标签无效。')
  for (const [id,label] of Object.entries(labels)) {
    requireValid(isCalendarId(id) && label && typeof label.name === 'string' && typeof label.color === 'string' && /^#[\da-f]{6}$/i.test(label.color), '日历名称或颜色无效。')
    calendars[id] = calendarDefinition(label.name.trim() || DEFAULT_CALENDARS[id]?.name || '未命名日历',label.color)
  }
  const known = (id: string) => typeof id === 'string' && Object.hasOwn(calendars,id)
  const enabled = data.enabledCalendars === undefined ? Object.keys(calendars) : data.enabledCalendars
  requireValid(Array.isArray(enabled) && enabled.every(known), '日历筛选列表无效。')
  requireValid(data.theme === undefined || data.theme === 'dark' || data.theme === 'light', '外观设置无效。')
  const ids = new Set<string>()
  const events = data.events.map((event,i) => {
    const message = `第 ${i+1} 个日程数据无效或编号重复。`
    requireValid(validEntry(event,ids) && known(event.calendar) && validLocalDate(event.start) &&
      validLocalDate(event.end) && typeof event.allDay === 'boolean' && Number.isInteger(event.reminder) &&
      typeof event.repeat === 'string' && (event.source === undefined || typeof event.source === 'string'), message)
    requireValid(event.end > event.start, message)
    try { normalizeImport([event], calendars) } catch { throw new Error(message) }
    const {id, title, start, end, allDay, calendar, location, notes, reminder, repeat, source, createdAt, rrule, exdates} = event
    return {id, title, start, end, allDay, calendar, location, notes, reminder, repeat, source, createdAt, rrule, exdates}
  })
  const reminders = data.reminders.map((task,i) => {
    requireValid(validEntry(task,ids) && known(task.list) && (task.due === undefined || validLocalDate(task.due)) &&
      ['none','low','medium','high'].includes(task.priority) && typeof task.completed === 'boolean', `第 ${i+1} 个提醒事项数据无效或编号重复。`)
    const {id, title, due, list, priority, completed, notes, createdAt} = task
    return {id, title, due, list, priority, completed, notes, createdAt}
  })
  return { events, reminders, calendars, enabledCalendars: [...new Set(enabled)], theme: data.theme ?? 'light' }
}

export function validateBackup(raw: unknown, defaults = DEFAULT_CALENDARS) {
  return parseLibrary(raw, false, defaults)
}

export function loadLibrary(store: Pick<Storage,'getItem'>, theme: Library['theme']) {
  const current = store.getItem(libraryKey)
  if (current !== null) return parseLibrary(JSON.parse(current),true,DEFAULT_CALENDARS)
  const get = (key: string, fallback: unknown) => {
    const value = store.getItem(key)
    return value === null ? fallback : JSON.parse(value)
  }
  const fresh = store.getItem('dayflow-events-v1') === null && store.getItem('dayflow-reminders-v1') === null
  return parseLibrary({
    events: get('dayflow-events-v1',fresh ? createInitialEvents() : []),
    reminders: get('dayflow-reminders-v1',fresh ? createInitialReminders() : []),
    calendars: get('dayflow-calendar-labels-v1',DEFAULT_CALENDARS),
    enabledCalendars: get('dayflow-calendars-v1',undefined),
    theme: get('dayflow-theme-v1',theme),
  }, true, DEFAULT_CALENDARS)
}

// A single setItem is atomic on failure. Leave v1 keys intact for downgrade.
export function saveLibrary(store: Pick<Storage,'setItem'>, data: Library) {
  store.setItem(libraryKey,JSON.stringify({ ...data, version: 3 }))
}
