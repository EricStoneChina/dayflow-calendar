import { newId } from '@/lib/newId'
import { addDays, eventsForDay, hasConflict, isDuplicate, localISO, startOfDay, toScheduleEvent } from '@/lib/schedule'
import type { CalendarMap, EventOccurrence, RepeatRule, ScheduleEvent } from '@/types'

const repeatRules: readonly RepeatRule[] = ['none', 'daily', 'weekly', 'monthly', 'yearly']
const revisions = new WeakMap<ScheduleEvent, string>()

type EventFields = Omit<ScheduleEvent, 'id' | 'createdAt' | 'source'>
type CalendarContext = { events: ScheduleEvent[]; calendars: CalendarMap; now?: Date }
type CalendarResult = { result: Record<string, unknown>; events?: ScheduleEvent[] }

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.')
  return value as Record<string, unknown>
}

function text(value: unknown, field: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    throw new Error(`${field} must be a string of ${allowEmpty ? 0 : 1}–${max} characters.`)
  }
  return value.trim()
}

function localDate(value: unknown, field: string): Date {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    const date = new Date(value)
    if (Number.isFinite(+date) && localISO(date) === value) return date
  }
  throw new Error(`${field} must be a valid local date and time in YYYY-MM-DDTHH:mm format.`)
}

function revision(event: ScheduleEvent) {
  const existing = revisions.get(event)
  if (existing) return existing
  const next = newId()
  revisions.set(event, next)
  return next
}

function describe(event: ScheduleEvent, includeDetails = false) {
  return {
    id: event.id, revision: revision(event), title: event.title,
    start: localISO(new Date(event.start)), end: localISO(new Date(event.end)),
    calendar: event.calendar, allDay: event.allDay, repeat: event.repeat, reminder: event.reminder,
    ...(event.rrule && { rrule: event.rrule, exdates: event.exdates }),
    ...(includeDetails && { location: event.location?.slice(0, 500), notes: event.notes?.slice(0, 2500) }),
  }
}

function eventEnd(fields: Record<string, unknown>, start: Date, allDay: boolean, previous?: ScheduleEvent) {
  if (fields.end !== undefined) return localDate(fields.end, 'end')
  if (previous && fields.start === undefined) return new Date(previous.end)
  if (previous?.allDay) throw new Error('Provide an end date when moving an all-day event.')
  if (allDay) {
    const end = new Date(start)
    end.setHours(23, 59, 0, 0)
    return end
  }
  const duration = previous ? +new Date(previous.end) - +new Date(previous.start) : 3_600_000
  return new Date(+start + duration)
}

function eventFields(fields: Record<string, unknown>, calendars: CalendarMap, previous?: ScheduleEvent): EventFields {
  const allowed = ['title', 'start', 'end', 'calendar', 'allDay', 'repeat', 'reminder', 'location', 'notes']
  if (Object.keys(fields).some((field) => !allowed.includes(field))) throw new Error('Unknown event field.')
  const title = fields.title === undefined && previous ? previous.title : text(fields.title, 'title', 200)
  const start = fields.start === undefined && previous ? new Date(previous.start) : localDate(fields.start, 'start')
  const allDay = fields.allDay === undefined ? previous?.allDay ?? false : fields.allDay
  if (typeof allDay !== 'boolean') throw new Error('allDay must be true or false.')
  const calendar = fields.calendar === undefined ? previous?.calendar ?? 'work' : text(fields.calendar, 'calendar', 64)
  if (!Object.hasOwn(calendars, calendar)) throw new Error('Unknown calendar ID. Call get_calendar_context for the available calendars.')
  const reminder = fields.reminder === undefined ? previous?.reminder ?? 15 : fields.reminder
  if (typeof reminder !== 'number' || (fields.reminder !== undefined && (!Number.isInteger(reminder) || reminder < -1 || reminder > 1440))) {
    throw new Error('reminder must be an integer from -1 to 1440, in minutes before the start.')
  }
  const repeat = fields.repeat === undefined ? previous?.repeat ?? 'none' : fields.repeat as RepeatRule
  if (!repeatRules.includes(repeat)) throw new Error('Unknown repeat rule.')
  if (previous && allDay !== previous.allDay && (fields.start === undefined || fields.end === undefined)) {
    throw new Error('Provide both start and end when changing whether an event is all-day.')
  }

  const end = eventEnd(fields, start, allDay, previous)
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start) throw new Error('end must be after start.')
  const scheduleChanged = !previous || fields.start !== undefined || fields.end !== undefined
  if (allDay && scheduleChanged && (localISO(start).slice(-5) !== '00:00' || localISO(end).slice(-5) !== '23:59')) {
    throw new Error('All-day events start at 00:00 and end at 23:59 on their last day.')
  }

  return {
    title, start: previous && fields.start === undefined ? previous.start : localISO(start),
    end: previous && !scheduleChanged ? previous.end : localISO(end),
    allDay, calendar, reminder, repeat,
    location: fields.location === undefined ? previous?.location : text(fields.location, 'location', 500, true) || undefined,
    notes: fields.notes === undefined ? previous?.notes : text(fields.notes, 'notes', 2500, true) || undefined,
  }
}

function listEvents(args: Record<string, unknown>, { events, calendars }: CalendarContext) {
  const start = localDate(args.start, 'start')
  const end = localDate(args.end, 'end')
  if (end <= start || end > addDays(start, 31)) throw new Error('Choose a positive date range of up to 31 days.')
  const calendar = args.calendar === undefined ? undefined : text(args.calendar, 'calendar', 64)
  if (calendar && !Object.hasOwn(calendars, calendar)) throw new Error('Unknown calendar ID.')
  const query = args.query === undefined ? undefined : text(args.query, 'query', 200).toLocaleLowerCase()
  const matches = events.filter((event) => (!calendar || calendar === event.calendar) && (!query || event.title.toLocaleLowerCase().includes(query)))
  const seen = new Map<ScheduleEvent, Set<number>>()
  const occurrences: EventOccurrence[] = []
  for (let day = startOfDay(start); day < end; day = addDays(day, 1)) {
    for (const item of eventsForDay(matches, day)) {
      if (item.start >= end || item.end <= start) continue
      const starts = seen.get(item.event) ?? new Set<number>()
      if (starts.has(+item.start)) continue
      starts.add(+item.start)
      seen.set(item.event, starts)
      occurrences.push(item)
    }
  }
  occurrences.sort((a, b) => +a.start - +b.start)
  return {
    events: occurrences.slice(0, 50).map(({ event, start, end }) => ({
      ...describe(event, args.includeDetails === true),
      ...(event.repeat !== 'none' && { occurrenceStart: localISO(start), occurrenceEnd: localISO(end) }),
    })),
    truncated: occurrences.length > 50,
  }
}

export function runCalendarCommand(raw: unknown, context: CalendarContext): CalendarResult {
  const { events, calendars, now = new Date() } = context
  const command = record(raw)
  const args = record(command.args)
  switch (command.name) {
    case 'get_calendar_context':
      return { result: {
        now: localISO(now), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        calendars: Object.entries(calendars).map(([id, calendar]) => ({ id, name: calendar.name })),
      } }
    case 'list_events':
      return { result: listEvents(args, context) }
    case 'create_event': {
      const fields = eventFields(record(args.event), calendars)
      if (isDuplicate(fields, events)) {
        const existing = events.find((event) => event.title.trim() === fields.title && +new Date(event.start) === +new Date(fields.start))
        if (existing && Object.entries(fields).every(([key, value]) => existing[key as keyof ScheduleEvent] === value)) {
          return { result: { status: 'already_exists', event: describe(existing) } }
        }
        throw new Error('A matching event already exists. Look it up and update it if needed.')
      }
      const event = toScheduleEvent(fields, 'ChatGPT')
      return { result: { status: 'created', event: describe(event), timeConflict: hasConflict(event, events) }, events: [...events, event] }
    }
    case 'update_event': {
      const id = args.id
      if (typeof id !== 'string' || !id || id.length > 256) throw new Error('Provide the event ID from list_events.')
      const matches = events.filter((event) => event.id === id)
      if (matches.length !== 1) throw new Error('The event ID is missing or ambiguous. Look up the event again.')
      const [previous] = matches
      if (args.revision !== revision(previous)) throw new Error('The event changed. Look it up again before updating it.')
      if (previous.repeat !== 'none' && args.editSeries !== true) throw new Error('Updating a recurring event requires permission to edit the entire series.')
      const changes = record(args.changes)
      if (!Object.keys(changes).length) throw new Error('Provide at least one field to change.')
      const event = { ...previous, ...eventFields(changes, calendars, previous) }
      if (event.repeat !== previous.repeat) { delete event.rrule; delete event.exdates }
      const others = events.filter((item) => item !== previous)
      if ((event.title !== previous.title || event.start !== previous.start) && isDuplicate(event, others)) {
        throw new Error('Another event already has that title and start time.')
      }
      return { result: { status: 'updated', event: describe(event), timeConflict: hasConflict(event, others) },
        events: events.map((item) => item === previous ? event : item) }
    }
    default:
      throw new Error('Unknown calendar command.')
  }
}
