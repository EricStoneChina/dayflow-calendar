import { newId } from '@/lib/newId'
import ICAL from 'ical.js'
import type { CalendarId, CalendarMap, EventOccurrence, ImportEventPayload, ImportPayload, Reminder, RepeatRule, ScheduleEvent } from '@/types'
import { isNativeApp, saveNativeFile } from '@/lib/nativeBridge'

export const DAY_MS = 86_400_000

export function localISO(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function dateKey(date: Date | string) {
  const value = typeof date === 'string' ? new Date(date) : date
  return localISO(value).slice(0, 10)
}

export function atTime(base: Date, hour: number, minute = 0) {
  const date = new Date(base)
  date.setHours(hour, minute, 0, 0)
  return localISO(date)
}

export function addDays(date: Date, amount: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + amount)
  return next
}

export function moveMonth(date: Date, distance: number) {
  const next = new Date(date)
  next.setMonth(next.getMonth() + distance, 1)
  next.setDate(Math.min(date.getDate(), new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()))
  return next
}

export function startOfDay(date: Date) {
  const next = new Date(date)
  next.setHours(0, 0, 0, 0)
  return next
}

export function isSameDay(a: Date | string, b: Date | string) {
  return dateKey(a) === dateKey(b)
}

export function createInitialEvents(): ScheduleEvent[] {
  const now = new Date()
  const today = startOfDay(now)
  const createdAt = new Date().toISOString()
  return [
    {
      id: 'welcome-design-review', title: '产品设计评审', start: atTime(today, 10), end: atTime(today, 11),
      allDay: false, calendar: 'work', location: '设计工作室', notes: '确认首版界面与交互流程', reminder: 15, repeat: 'none', createdAt,
    },
    {
      id: 'welcome-agent-sync', title: 'Agent 接入方案同步', start: atTime(today, 14), end: atTime(today, 15),
      allDay: false, calendar: 'work', location: '线上会议', notes: '统一 JSON 与日历文件导入格式', reminder: 15, repeat: 'none', createdAt,
    },
    {
      id: 'welcome-run', title: '晚间慢跑', start: atTime(today, 19, 30), end: atTime(today, 20, 15),
      allDay: false, calendar: 'health', location: '滨江步道', reminder: 30, repeat: 'none', createdAt,
    },
    {
      id: 'welcome-reading', title: '阅读《设计中的设计》', start: atTime(addDays(today, 1), 20), end: atTime(addDays(today, 1), 21),
      allDay: false, calendar: 'study', reminder: 15, repeat: 'none', createdAt,
    },
    {
      id: 'welcome-weekly', title: '每周复盘', start: atTime(addDays(today, 3), 16), end: atTime(addDays(today, 3), 17),
      allDay: false, calendar: 'personal', notes: '回顾本周，安排下周最重要的事', reminder: 30, repeat: 'weekly', createdAt,
    },
    {
      id: 'welcome-launch', title: 'Dayflow首版发布', start: dateKey(addDays(today, 5)) + 'T09:00', end: dateKey(addDays(today, 5)) + 'T10:00',
      allDay: true, calendar: 'work', reminder: 60, repeat: 'none', createdAt,
    },
  ]
}

export function createInitialReminders(): Reminder[] {
  const today = startOfDay(new Date())
  const createdAt = new Date().toISOString()
  return [
    { id: 'task-feedback', title: '整理产品原型反馈', due: atTime(today, 17, 30), list: 'work', priority: 'high', completed: false, notes: '汇总评审中的关键修改项', createdAt },
    { id: 'task-call', title: '给妈妈回电话', due: atTime(today, 20, 30), list: 'personal', priority: 'none', completed: false, createdAt },
    { id: 'task-flight', title: '预订下周出差的机票', due: atTime(addDays(today, 1), 12), list: 'personal', priority: 'medium', completed: false, createdAt },
    { id: 'task-stretch', title: '晨间拉伸 15 分钟', due: atTime(today, 8), list: 'health', priority: 'none', completed: true, createdAt },
  ]
}

// ICS data uses a civil date for each iteration. Cache expansion per immutable
// event so looking at a month or planning 370 days of alerts traverses it once.
type Expansion = { iterator: ReturnType<ICAL.Recur['iterator']>; dates: Set<string>; through: string; done: boolean }
const expansions = new WeakMap<ScheduleEvent, Expansion>()

function parseRule(value: string, repeat: RepeatRule) {
  const fail = () => { throw new Error('暂不支持这条重复规则，请先将它拆成独立日程。') }
  if (typeof value !== 'string' || !value || value.length > 512) fail()
  const parts = value.split(';')
  const seen = new Set<string>()
  for (const part of parts) {
    const key = part.split('=')[0]
    if (seen.has(key)) fail()
    seen.add(key)
    if (/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(part) ||
        /^(COUNT|INTERVAL)=[1-9]\d{0,5}$/.test(part) ||
        /^UNTIL=\d{8}(T\d{6}Z?)?$/.test(part) ||
        /^WKST=(MO|TU|WE|TH|FR|SA|SU)$/.test(part)) continue
    if (repeat === 'weekly' && /^BYDAY=(MO|TU|WE|TH|FR|SA|SU)(,(MO|TU|WE|TH|FR|SA|SU)){0,6}$/.test(part)) continue
    fail()
  }
  if (!seen.has('FREQ') || (seen.has('COUNT') && seen.has('UNTIL'))) fail()
  const rule = ICAL.Recur.fromString(value)
  if (rule.freq.toLowerCase() !== repeat || rule.interval > 999) fail()
  return rule
}

function onRule(event: ScheduleEvent, day: Date) {
  const key = dateKey(day)
  let cache = expansions.get(event)
  if (!cache) {
    const start = event.allDay ? ICAL.Time.fromDateString(event.start.slice(0, 10)) : ICAL.Time.fromJSDate(new Date(event.start))
    const rule = parseRule(event.rrule!, event.repeat)
    if (rule.until?.zone === ICAL.Timezone.utcTimezone) rule.until = ICAL.Time.fromJSDate(rule.until.toJSDate())
    cache = { iterator: rule.iterator(start), dates: new Set(), through: '', done: false }
    expansions.set(event, cache)
  }
  while (!cache.done && cache.through < key) {
    const next = cache.iterator.next()
    const date = next?.toString().slice(0, 10)
    if (!date || date <= cache.through || date.length !== 10) { cache.done = true; break }
    cache.dates.add(date)
    cache.through = date
  }
  return cache.dates.has(key)
}

function occursOn(event: ScheduleEvent, day: Date, first: Date) {
  if (day < first || event.exdates?.includes(dateKey(day))) return false
  if (event.rrule) return onRule(event, day)
  const days = Math.round((day.getTime() - first.getTime()) / DAY_MS)
  const monthDay = Math.min(first.getDate(), new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate())
  switch (event.repeat) {
    case 'daily': return true
    case 'weekly': return days % 7 === 0
    case 'monthly': return day.getDate() === monthDay
    case 'yearly': return day.getMonth() === first.getMonth() && day.getDate() === monthDay
    default: return false
  }
}

export function eventsForDay(events: ScheduleEvent[], day: Date): EventOccurrence[] {
  const result: EventOccurrence[] = []
  const target = startOfDay(day)
  const tomorrow = addDays(target, 1)
  for (const event of events) {
    const originalStart = new Date(event.start)
    if (originalStart >= tomorrow) continue
    const originalEnd = new Date(event.end)
    if (event.repeat === 'none') {
      if (originalEnd > target) result.push({ event, start: originalStart, end: originalEnd })
      continue
    }
    const first = startOfDay(originalStart)
    const duration = +originalEnd - +originalStart
    const days = Math.round((+startOfDay(originalEnd) - +first) / DAY_MS)
    // Walk back across midnight for repeats that began before today.
    const lookback = event.allDay ? days : Math.ceil(duration / DAY_MS)
    for (let offset = 0; offset <= lookback; offset++) {
      const base = addDays(target, -offset)
      if (base < first) break
      const start = new Date(base)
      start.setHours(originalStart.getHours(), originalStart.getMinutes(), 0, 0)
      const end = event.allDay ? addDays(base, days) : new Date(+start + duration)
      if (event.allDay) end.setHours(23, 59, 0, 0)
      if (end <= target) break
      if (occursOn(event, base, first)) result.push({ event, start, end })
    }
  }
  return result.sort((a, b) => Number(b.event.allDay) - Number(a.event.allDay) || +a.start - +b.start)
}

export function monthGrid(date: Date) {
  const first = new Date(date.getFullYear(), date.getMonth(), 1)
  const mondayOffset = (first.getDay() + 6) % 7
  const start = addDays(first, -mondayOffset)
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  const weeks = Math.ceil((mondayOffset + lastDay) / 7)
  return Array.from({ length: weeks * 7 }, (_, index) => addDays(start, index))
}

// Header includes padding and the grid line. The overflow control lives in
// that header, so it never displaces a visible event or falls below the cell.
export function monthLayout(height: number, weeks: number, width: number) {
  const row = Math.floor(height / weeks)
  const spacious = row >= 114
  const header = spacious ? 38 : 32
  const pitch = spacious ? 23 : 20
  const limit = width < 490 ? 0 : Math.max(0, Math.floor((row - header) / pitch))
  return { limit, header, pitch }
}

export function weekDays(date: Date) {
  const monday = addDays(date, -((date.getDay() + 6) % 7))
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index))
}

export function formatTime(date: Date | string) {
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(date))
}

export function formatFullDate(date: Date | string) {
  return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date(date))
}

export function formatMonth(date: Date) {
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' }).format(date)
}

export function formatSmartDate(date: Date | string) {
  const value = new Date(date)
  const today = startOfDay(new Date())
  if (isSameDay(value, today)) return `今天 ${formatTime(value)}`
  if (isSameDay(value, addDays(today, 1))) return `明天 ${formatTime(value)}`
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(value)
}

export function hasConflict(candidate: ImportEventPayload, events: ScheduleEvent[]) {
  if (candidate.allDay) return false
  const startDate = new Date(candidate.start)
  const endDate = candidate.end ? new Date(candidate.end) : new Date(startDate.getTime() + 3_600_000)
  const start = startDate.getTime()
  const end = endDate.getTime()
  const firstDay = startOfDay(startDate)
  const lastDay = startOfDay(endDate)
  const spanDays = Math.min(31, Math.max(0, Math.round((lastDay.getTime() - firstDay.getTime()) / DAY_MS)))
  for (let offset = 0; offset <= spanDays; offset += 1) {
    const occurrences = eventsForDay(events, addDays(firstDay, offset))
    if (occurrences.some(({ event, start: occStart, end: occEnd }) => !event.allDay && start < occEnd.getTime() && end > occStart.getTime())) {
      return true
    }
  }
  return false
}

export function isDuplicate(candidate: ImportEventPayload, events: ScheduleEvent[]) {
  const candidateStart = new Date(candidate.start)
  const start = candidateStart.getTime()
  const title = candidate.title.trim()
  return eventsForDay(events, candidateStart).some(({ event, start: occStart }) => event.title.trim() === title && occStart.getTime() === start)
}

export function validLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(+date) && localISO(date) === value
}

function importDate(value: unknown, label: string) {
  if (typeof value === 'string') {
    const match = /^(\d{4}-\d\d-\d\d)(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?$/.exec(value)
    if (match && validLocalDate(match[1] + 'T12:00')) {
      const input = match[2] ? value : value + 'T00:00'
      const date = new Date(input)
      if (Number.isFinite(+date) && (match[5] || localISO(date) === input.slice(0, 16))) {
        date.setSeconds(0, 0)
        return date
      }
    }
  }
  throw new Error(label + '时间无效')
}

export function normalizeImport(payload: ImportPayload | ImportEventPayload | ImportEventPayload[], calendars: CalendarMap): ImportEventPayload[] {
  if (!payload || typeof payload !== 'object') throw new Error('请选择日程或包含 events 数组的 JSON。')
  const items = Array.isArray(payload) ? payload : 'events' in payload ? payload.events : [payload]
  if (!Array.isArray(items) || !items.length) throw new Error('没有可导入的日程，请补充日期、时间和安排。')
  return items.map((item, index) => {
    const label = `第 ${index+1} 项`
    if (typeof item?.title !== 'string' || !item.title.trim()) throw new Error(label + '缺少标题')
    if ((item.allDay !== undefined && typeof item.allDay !== 'boolean') ||
        [item.location, item.notes, item.calendar].some(value => value !== undefined && typeof value !== 'string')) throw new Error(label + '的字段类型无效')
    const start = importDate(item.start, label + '的开始')
    const end = item.end !== undefined ? importDate(item.end, label + '的结束') : new Date(+start + (item.allDay ? 0 : 3600000))
    if (item.allDay) { start.setHours(0, 0, 0, 0); end.setHours(23, 59, 0, 0) }
    if (end <= start) throw new Error(label + '的结束时间无效')
    const reminder = item.reminder ?? 15
    if (!Number.isInteger(reminder) || reminder < -1 || reminder > 1440) throw new Error(label + '的提醒时间无效')
    const repeat = item.repeat ?? 'none'
    if (!['none','daily','weekly','monthly','yearly'].includes(repeat)) throw new Error(label + '的重复规则无效')
    if (repeat !== 'none' && +end - +start > 367 * DAY_MS) throw new Error(label + '单次重复日程过长')
    if (item.rrule !== undefined) parseRule(item.rrule, repeat)
    if (item.exdates !== undefined && (repeat === 'none' || !Array.isArray(item.exdates) ||
      item.exdates.some((v: unknown) => typeof v !== 'string' || !validLocalDate(v + 'T12:00')))) throw new Error(label + '的排除日期无效')
    return {
      title: item.title.trim(), start: localISO(start), end: localISO(end),
      calendar: item.calendar && Object.hasOwn(calendars, item.calendar) ? item.calendar : 'work',
      location: item.location, notes: item.notes, allDay: item.allDay ?? false, reminder, repeat,
      rrule: item.rrule, exdates: item.exdates,
    }
  })
}

export function reviewImports(items: ImportEventPayload[], events: ScheduleEvent[]) {
  const keys = new Set<string>()
  const rows = items.map(item => {
    const key = JSON.stringify([item.title.trim(), +new Date(item.start)])
    const duplicate = keys.has(key) || isDuplicate(item, events)
    keys.add(key)
    return { duplicate, conflict: !duplicate && hasConflict(item, events) }
  })
  const timed = items.flatMap((item, i) => item.allDay || rows[i].duplicate ? [] : [{
    i, start: +new Date(item.start), end: item.end ? +new Date(item.end) : +new Date(item.start) + 3600000,
  }]).sort((a,b) => a.start-b.start)
  let last: typeof timed[number] | undefined
  for (const entry of timed) {
    if (last && entry.start < last.end) rows[entry.i].conflict = rows[last.i].conflict = true
    if (!last || entry.end > last.end) last = entry
  }
  return rows
}

export function toScheduleEvent(item: ImportEventPayload, source = 'AI 导入'): ScheduleEvent {
  return {
    id: newId(), title: item.title, start: item.start, end: item.end || localISO(new Date(new Date(item.start).getTime() + 3600000)),
    allDay: Boolean(item.allDay), calendar: item.calendar || 'work', location: item.location, notes: item.notes,
    reminder: item.reminder ?? 15, repeat: item.repeat || 'none', rrule: item.rrule, exdates: item.exdates, source, createdAt: new Date().toISOString(),
  }
}

export function encodeImportLink(payload: ImportPayload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  let binary = ''
  bytes.forEach((byte) => { binary += String.fromCharCode(byte) })
  const encoded = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  return `${window.location.origin}${window.location.pathname}?import=${encoded}`
}

export function decodeImportLink(value: string): ImportPayload {
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(normalized)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes)) as ImportPayload
}

export function parseICS(text: string): ImportEventPayload[] {
  const calendar = new ICAL.Component(ICAL.parse(text))
  const items = calendar.getAllSubcomponents('vevent')
  if (!items.length) throw new Error('文件中没有可导入的日程')
  return items.map((component) => {
    const event = new ICAL.Event(component)
    const recur = component.getFirstPropertyValue('rrule') as ICAL.Recur | null
    const repeat = (recur?.freq?.toLowerCase() ?? 'none') as RepeatRule
    const rrule = recur?.toString()
    if (component.getAllProperties('rrule').length > 1 || ['rdate','exrule','recurrence-id'].some(name => component.hasProperty(name))) {
      throw new Error('文件包含暂不支持的重复例外或额外日期，请先拆分该系列。')
    }
    if (rrule) parseRule(rrule, repeat)
    const exdates = component.getAllProperties('exdate').flatMap(prop => prop.getValues().map(value => {
      if (!(value instanceof ICAL.Time) || !rrule) throw new Error('重复日程的排除日期无法识别。')
      return dateKey(value.toJSDate())
    }))
    const alarms = component.getAllSubcomponents('valarm')
    let reminder = -1
    if (alarms.length) {
      const prop = alarms[0].getFirstProperty('trigger')
      const trigger = prop?.getFirstValue()
      if (alarms.length !== 1 || !(trigger instanceof ICAL.Duration) || prop?.getParameter('related') === 'END') {
        throw new Error('目前每项日程支持一个相对开始时间的提醒。请先调整日历文件。')
      }
      reminder = -trigger.toSeconds() / 60 || 0
      if (reminder < 0 || reminder > 1440 || !Number.isInteger(reminder)) throw new Error('仅支持提前 0 至 1440 分钟的提醒。')
    }
    const first = event.startDate
    const last = event.endDate
    if (!first || !last || first.isDate !== last.isDate) throw new Error('日程起止日期不完整。')
    for (const key of ['dtstart','dtend']) {
      const zone = component.getFirstProperty(key)?.getParameter('tzid')
      const stamp = component.getFirstPropertyValue(key)
      if (zone && stamp instanceof ICAL.Time && stamp.zone === ICAL.Timezone.localTimezone &&
        zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) throw new Error('文件缺少时区定义，请改用本地时间或 UTC 导出。')
    }
    const end = last.isDate ? atTime(addDays(last.toJSDate(), -1), 23, 59) : localISO(last.toJSDate())
    return {
      title: event.summary || '无标题日程',
      start: localISO(first.toJSDate()), end, allDay: first.isDate,
      location: event.location || undefined,
      notes: event.description || undefined,
      calendar: 'work',
      reminder, repeat, rrule, exdates: exdates.length ? exdates : undefined,
    }
  })
}

export function exportICS(events: ScheduleEvent[]) {
  const calendar = new ICAL.Component(['vcalendar', [], []])
  calendar.updatePropertyWithValue('prodid', '-//Dayflow//Schedule Hub//ZH')
  calendar.updatePropertyWithValue('version', '2.0')
  calendar.updatePropertyWithValue('calscale', 'GREGORIAN')
  events.forEach((item) => {
    const component = new ICAL.Component('vevent')
    component.updatePropertyWithValue('uid', item.id)
    component.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(), true))
    if (item.allDay) {
      const startDay = startOfDay(new Date(item.start))
      // Old Dayflow imports kept midnight of the following day as the exclusive end.
      const last = new Date(item.end)
      const exclusive = last.getHours() === 0 && last.getMinutes() === 0 && last > startDay
      const endExclusive = addDays(startOfDay(last), exclusive ? 0 : 1)
      component.updatePropertyWithValue('dtstart', ICAL.Time.fromDateString(dateKey(startDay)))
      component.updatePropertyWithValue('dtend', ICAL.Time.fromDateString(dateKey(endExclusive)))
    } else {
      component.updatePropertyWithValue('dtstart', ICAL.Time.fromJSDate(new Date(item.start)))
      component.updatePropertyWithValue('dtend', ICAL.Time.fromJSDate(new Date(item.end)))
    }
    component.updatePropertyWithValue('summary', item.title)
    if (item.location) component.updatePropertyWithValue('location', item.location)
    if (item.notes) component.updatePropertyWithValue('description', item.notes)
    if (item.repeat !== 'none') {
      component.updatePropertyWithValue('rrule', item.rrule ? parseRule(item.rrule, item.repeat) : new ICAL.Recur({ freq: item.repeat.toUpperCase() }))
      for (const date of item.exdates ?? []) {
        const value = item.allDay ? ICAL.Time.fromDateString(date) : ICAL.Time.fromJSDate(new Date(date + 'T' + localISO(new Date(item.start)).slice(11)))
        component.addPropertyWithValue('exdate', value)
      }
    }
    if (Number.isFinite(item.reminder) && item.reminder >= 0) {
      const alarm = new ICAL.Component('valarm')
      alarm.updatePropertyWithValue('action', 'DISPLAY')
      alarm.updatePropertyWithValue('description', item.title)
      alarm.updatePropertyWithValue('trigger', ICAL.Duration.fromSeconds(-Math.round(item.reminder) * 60))
      component.addSubcomponent(alarm)
    }
    calendar.addSubcomponent(component)
  })
  return calendar.toString()
}

export async function downloadFile(content: string, filename: string, type: string): Promise<boolean> {
  if (isNativeApp()) return saveNativeFile(filename, content, type)
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}

export const SAMPLE_IMPORT: ImportPayload = {
  source: 'Kimi',
  events: [
    { title: 'AI 产品头脑风暴', start: atTime(addDays(new Date(), 2), 10), end: atTime(addDays(new Date(), 2), 11, 30), calendar: 'work', location: '会议室 A', reminder: 15 },
    { title: '整理用户访谈纪要', start: atTime(addDays(new Date(), 2), 15), end: atTime(addDays(new Date(), 2), 16), calendar: 'study', reminder: 30 },
    { title: '瑜伽课', start: atTime(addDays(new Date(), 3), 19), end: atTime(addDays(new Date(), 3), 20), calendar: 'health', location: ' Wellness Studio ', reminder: 60 },
  ],
}

export function createAgentPrompt(calendars: CalendarMap) {
  const now = new Date()
  const todayKey = dateKey(now)
  const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(now)
  const options = Object.entries(calendars).map(([id, item]) => `${id}（${item.name}）`).join(' / ')
  return `当前日期是 ${todayKey}（${weekday}）。请把接下来安排的日程整理为“Dayflow”可导入的 JSON，只输出 JSON，不要添加 Markdown：\n{\n  "source": "你的 AI 名称",\n  "events": [{\n    "title": "日程标题",\n    "start": "${todayKey}T10:00",\n    "end": "${todayKey}T11:00",\n    "calendar": "work",\n    "location": "可选地点",\n    "notes": "可选备注",\n    "reminder": 15,\n    "repeat": "none"\n  }]\n}\ncalendar 可选 ${options}；repeat 可选 none / daily / weekly / monthly / yearly。时间使用本地 ISO 格式。`
}

export function isCalendarId(value: string): value is CalendarId {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value) && !['constructor', 'prototype', '__proto__'].includes(value)
}
