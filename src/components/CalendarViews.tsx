import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarPlus, Check, ChevronRight, Clock3, MapPin, Plus } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { calendarContrastColor } from '@/types'
import type { CalendarView, EventOccurrence, Reminder, ScheduleEvent } from '@/types'
import { dailyReminders } from '@/lib/reminders'
import { useCalendars } from '@/hooks/useCalendars'
import { addDays, dateKey, eventsForDay, formatFullDate, formatMonth, formatTime, isSameDay, monthGrid, monthLayout, weekDays } from '@/lib/schedule'

interface ViewProps {
  events: ScheduleEvent[]
  reminders: Reminder[]
  selectedDate: Date
  calendarView: CalendarView
  inspectorVisible: boolean
  onSelectDate: (date: Date) => void
  onOpenEvent: (event: ScheduleEvent) => void
  onToggleReminder: (id: string) => void
  onOpenReminder: (reminder: Reminder) => void
  onCreateEvent: (date?: Date) => void
  onShowDay: (date: Date) => void
  onMoveEvent: (id: string, date: Date) => void
}

const DRAG_TYPE = 'application/x-dayflow-event'

function EventPill({ occurrence, onOpen }: { occurrence: EventOccurrence; onOpen: () => void }) {
  const calendars = useCalendars()
  const { event, start, end } = occurrence
  const draggable = event.repeat === 'none'
  const time = event.allDay ? '全天' : `${formatTime(start)}–${formatTime(end)}`
  return (
    <button className="month-event" draggable={draggable}
      title={`${time}  ${event.title}${event.location ? ' · ' + event.location : ''}${draggable ? ' · 可拖动改期' : ''}`}
      aria-label={`${time} ${event.title}`}
      onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, event.id); e.dataTransfer.effectAllowed = 'move' }}
      onClick={onOpen} style={{ '--event-color': calendars[event.calendar].color } as React.CSSProperties}>
      <span className="month-event-time">{event.allDay ? '全天' : formatTime(start)}</span>
      <span className="month-event-title">{event.title}</span>
    </button>
  )
}

function MonthView(props: ViewProps) {
  const { events, selectedDate, onSelectDate, onOpenEvent, onCreateEvent, onMoveEvent } = props
  const calendars = useCalendars()
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [detail, setDetail] = useState<Date | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ height: 0, width: 0 })
  useLayoutEffect(() => {
    const element = grid.current
    if (!element) return
    const measure = () => {
      const { width, height } = element.getBoundingClientRect()
      setSize(previous => previous.width === width && previous.height === height ? previous : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const year = selectedDate.getFullYear()
  const month = selectedDate.getMonth()
  // Selecting a day, ticking a reminder and resizing do not change the events
  // in this month. Only expand recurrences again if the month or events change.
  const days = useMemo(() => monthGrid(new Date(year, month, 1)).map(day => ({
    day, key: dateKey(day), label: formatFullDate(day), occurrences: eventsForDay(events, day),
  })), [year, month, events])
  const weeks = days.length / 7
  const { limit, header, pitch } = monthLayout(size.height, weeks, size.width)
  const gridStyle = { '--weeks': weeks, '--header': `${header}px`, '--pitch': `${pitch}px` } as React.CSSProperties
  const today = dateKey(new Date())
  const selected = dateKey(selectedDate)
  const showDetails = (day: Date) => {
    onSelectDate(day)
    setDetail(day)
  }
  return (
    <div className="month-view">
      <div className="weekday-row">{['一', '二', '三', '四', '五', '六', '日'].map((day, index) => <div key={day} className={index > 4 ? 'weekend' : ''}>周{day}</div>)}</div>
      <div className={`month-grid ${size.width < 840 ? 'brief' : ''} ${size.width < 490 ? 'mini' : ''}`} ref={grid} style={gridStyle}>
        {days.map(({ day, key, label, occurrences }) => {
          const isToday = key === today
          const isSelected = key === selected
          const outside = day.getMonth() !== month
          const extra = occurrences.length - limit
          return (
            <div key={key} data-date={key}
              className={`month-cell ${outside ? 'outside' : ''} ${isSelected ? 'selected' : ''} ${dragOver === key ? 'drag-over' : ''}`}
              onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragOver(key) } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(null) }}
              onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData(DRAG_TYPE); if (id) onMoveEvent(id, day); setDragOver(null) }}>
              <div className="month-date-row">
                <button className={`date-number ${isToday ? 'today' : ''}`}
                  onClick={() => !props.inspectorVisible || window.matchMedia('(max-width: 1180px)').matches || isSelected ? showDetails(day) : onSelectDate(day)}
                  aria-label={`${label}，${occurrences.length} 项日程`} aria-pressed={isSelected} aria-current={isToday ? 'date' : undefined}>
                  {day.getDate()}
                </button>
                <button className="cell-add-event" onClick={() => onCreateEvent(day)} aria-label={`${label}新建日程`} title="新建日程"><Plus size={14} /></button>
                {extra > 0 && <button className="more-events" title={`查看全部 ${occurrences.length} 项日程`}
                  aria-label={`查看${label}的全部 ${occurrences.length} 项日程`} onClick={() => showDetails(day)}>+{extra}</button>}
              </div>
              <div className="month-events">
                {occurrences.slice(0, limit).map((occurrence) =>
                  <EventPill key={`${occurrence.event.id}-${+occurrence.start}`} occurrence={occurrence} onOpen={() => onOpenEvent(occurrence.event)} />)}
              </div>
              {size.width < 490 && <div className="mobile-event-dots">{occurrences.slice(0, 4).map(({ event, start }) => <span key={event.id + ':' + +start} style={{ background: calendars[event.calendar].color }} />)}</div>}
            </div>
          )
        })}
      </div>
      {detail && <Dialog open onOpenChange={open => { if (!open) setDetail(null) }}>
        <DialogContent className="schedule-dialog day-detail-dialog">
          <DialogHeader>
            <DialogTitle>{formatFullDate(detail)}</DialogTitle>
            <DialogDescription className="sr-only">当天的全部可见日程与提醒事项</DialogDescription>
          </DialogHeader>
          <DayInspector {...props} selectedDate={detail} inDialog
            onOpenEvent={event => { setDetail(null); onOpenEvent(event) }}
            onOpenReminder={task => { setDetail(null); props.onOpenReminder(task) }}
            onCreateEvent={day => { setDetail(null); onCreateEvent(day) }} />
        </DialogContent>
      </Dialog>}
    </div>
  )
}

const TIMELINE_START = 7
const TIMELINE_END = 21
const HOUR_HEIGHT = 64
const TIMELINE_HEIGHT = (TIMELINE_END - TIMELINE_START) * HOUR_HEIGHT
const HOURS = Array.from({ length: TIMELINE_END - TIMELINE_START }, (_, index) => index + TIMELINE_START)

function timelineRange(day: Date, { start, end }: EventOccurrence) {
  const rangeStart = new Date(day)
  rangeStart.setHours(TIMELINE_START, 0, 0, 0)
  const rangeEnd = new Date(day)
  rangeEnd.setHours(TIMELINE_END, 0, 0, 0)
  return { start: +rangeStart, end: +rangeEnd, visibleStart: Math.max(+rangeStart, +start), visibleEnd: Math.min(+rangeEnd, +end) }
}

function isOutsideTimeline(day: Date, occurrence: EventOccurrence) {
  if (occurrence.event.allDay) return false
  const { visibleStart, visibleEnd } = timelineRange(day, occurrence)
  return visibleEnd <= visibleStart
}

function CurrentTimeLine() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const currentHour = now.getHours() + now.getMinutes() / 60
  if (currentHour < TIMELINE_START || currentHour >= TIMELINE_END) return null
  return <div className="current-time-line" style={{ top: (currentHour - TIMELINE_START) * HOUR_HEIGHT }}><span /></div>
}

function TimelineColumn({ day, occurrences, onOpenEvent }: { day: Date; occurrences: EventOccurrence[]; onOpenEvent: (event: ScheduleEvent) => void }) {
  const calendars = useCalendars()
  return (
    <div className="timeline-column">
      {HOURS.map((hour) => <div className="timeline-hour-line" key={hour} />)}
      {occurrences.filter(({ event }) => !event.allDay).map((occurrence) => {
        const { event, start, end } = occurrence
        const range = timelineRange(day, occurrence)
        if (range.visibleEnd <= range.visibleStart) return null
        const top = (range.visibleStart - range.start) / 3_600_000 * HOUR_HEIGHT
        const height = Math.max(32, (range.visibleEnd - range.visibleStart) / 3_600_000 * HOUR_HEIGHT)
        const accessibleTop = Math.min(top, TIMELINE_HEIGHT - height)
        const timeLabel = `${formatTime(start)}–${formatTime(end)}`
        return (
          <button key={event.id + ':' + +start} className="timeline-event" title={`${event.title} · ${timeLabel}`} aria-label={`${event.title}，${timeLabel}`} onClick={() => onOpenEvent(event)} style={{ top: accessibleTop, height, '--event-color': calendars[event.calendar].color, '--event-soft': calendars[event.calendar].soft } as React.CSSProperties}>
            <strong>{event.title}</strong><span>{timeLabel}</span>
            {height > 60 && event.location && <span className="timeline-location">{event.location}</span>}
          </button>
        )
      })}
      {isSameDay(day, new Date()) && <CurrentTimeLine />}
    </div>
  )
}

function TimeLabels() {
  return <div className="time-labels">{HOURS.map((hour) => <div key={hour}><span>{String(hour).padStart(2, '0')}:00</span></div>)}</div>
}

function WeekView(props: ViewProps) {
  const calendars = useCalendars()
  const { events, selectedDate } = props
  const days = useMemo(() => weekDays(selectedDate), [selectedDate])
  const byDay = useMemo(() => days.map(day => eventsForDay(events, day)), [events, days])
  return (
    <div className="week-view">
      <div className="week-desktop">
        <div className="week-header"><div className="time-gutter" />{days.map((day) => <button key={dateKey(day)} onClick={() => props.onShowDay(day)} className={isSameDay(day, new Date()) ? 'today' : ''}><span>{new Intl.DateTimeFormat('zh-CN', { weekday: 'short' }).format(day)}</span><strong>{day.getDate()}</strong></button>)}</div>
        <div className="all-day-row"><span>全天 / 其他</span>{days.map((day, index) => <div key={dateKey(day)}>{byDay[index].filter((occurrence) => occurrence.event.allDay || isOutsideTimeline(day, occurrence)).map((occurrence) => <button key={occurrence.event.id + ':' + +occurrence.start} className={occurrence.event.allDay ? '' : 'outside-timeline-event'} onClick={() => props.onOpenEvent(occurrence.event)} style={{ '--event-color': calendars[occurrence.event.calendar].color, color: calendarContrastColor(calendars[occurrence.event.calendar].color) } as React.CSSProperties}>{occurrence.event.allDay ? occurrence.event.title : `${formatTime(occurrence.start)} ${occurrence.event.title}`}</button>)}</div>)}</div>
        <div className="week-timeline"><TimeLabels />{days.map((day, index) => <TimelineColumn key={dateKey(day)} day={day} occurrences={byDay[index]} onOpenEvent={props.onOpenEvent} />)}</div>
      </div>
      <div className="week-mobile"><AgendaList {...props} days={days} byDay={byDay} /></div>
    </div>
  )
}

function DayView(props: ViewProps) {
  const occurrences = eventsForDay(props.events, props.selectedDate)
  const outside = occurrences.filter((occurrence) => isOutsideTimeline(props.selectedDate, occurrence))
  return (
    <div className="day-view">
      <div className="day-view-heading"><span>{new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(props.selectedDate)}</span><strong>{props.selectedDate.getDate()}</strong><p>{formatMonth(props.selectedDate)}</p></div>
      <DayReminders {...props} inline />
      {occurrences.some(({ event }) => event.allDay) && <div className="day-all-day">{occurrences.filter(({ event }) => event.allDay).map(({ event, start }) => <button key={event.id + ':' + +start} onClick={() => props.onOpenEvent(event)}>{event.title}</button>)}</div>}
      {outside.length > 0 && <div className="day-outside"><span>时间轴外</span><div>{outside.map(({ event, start }) => <button key={event.id + ':' + +start} onClick={() => props.onOpenEvent(event)}><Clock3 size={12} />{formatTime(start)} {event.title}</button>)}</div></div>}
      <div className="day-timeline"><TimeLabels /><TimelineColumn day={props.selectedDate} occurrences={occurrences} onOpenEvent={props.onOpenEvent} /></div>
    </div>
  )
}

function AgendaList({ events, selectedDate, onOpenEvent, onCreateEvent, days, byDay }: ViewProps & { days?: Date[]; byDay?: EventOccurrence[][] }) {
  const calendars = useCalendars()
  const listDays = days || Array.from({ length: 35 }, (_, index) => addDays(selectedDate, index))
  const groups = listDays.map((day, index) => ({ day, occurrences: byDay?.[index] ?? eventsForDay(events, day) })).filter((group) => group.occurrences.length)
  if (!groups.length) return <div className="empty-state"><CalendarPlus size={32} /><h3>这段时间没有日程</h3><p>留一点空白，或者添加一件重要的事。</p><button className="primary-button" onClick={() => onCreateEvent(selectedDate)}>新建日程</button></div>
  return <div className="agenda-list">{groups.map(({ day, occurrences }) => <section className="agenda-day" key={dateKey(day)}>
    <div className="agenda-date"><strong>{day.getDate()}</strong><div><span>{new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(day)}</span><small>{formatMonth(day)}{isSameDay(day, new Date()) && ' · 今天'}</small></div></div>
    <div className="agenda-events">{occurrences.map(({ event, start, end }) => <button key={event.id + ':' + +start} className="agenda-event" onClick={() => onOpenEvent(event)}>
      <span className="agenda-color" style={{ background: calendars[event.calendar].color }} />
      <div className="agenda-time">{event.allDay ? '全天' : <>{formatTime(start)}<small>{formatTime(end)}</small></>}</div>
      <div className="agenda-copy"><strong>{event.title}</strong><span>{calendars[event.calendar].name}{event.location && ` · ${event.location}`}</span></div><ChevronRight size={16} />
    </button>)}</div>
  </section>)}</div>
}

function AgendaView(props: ViewProps) {
  return <div className="agenda-view"><div className="content-heading compact"><div><h2>接下来</h2><p>从 {formatFullDate(props.selectedDate)} 开始的 35 天</p></div></div><AgendaList {...props} /></div>
}

export function CalendarViews(props: ViewProps) {
  switch (props.calendarView) {
    case 'week': return <WeekView {...props} />
    case 'day': return <DayView {...props} />
    case 'agenda': return <AgendaView {...props} />
    default: return <MonthView {...props} />
  }
}

export function DayInspector({ selectedDate, events, reminders, onOpenEvent, onOpenReminder, onCreateEvent, onToggleReminder, inDialog }: ViewProps & { inDialog?: boolean }) {
  const calendars = useCalendars()
  const occurrences = eventsForDay(events, selectedDate)
  const today = isSameDay(selectedDate, new Date())
  const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(selectedDate)
  return (
    <aside className="day-inspector" aria-label="当天详情">
      {!inDialog && <div className="inspector-date">
        <strong>{selectedDate.getDate()}</strong>
        <div><span>{weekday}{today && <em>今天</em>}</span><p>{formatMonth(selectedDate)}</p></div>
      </div>}
      <div className="inspector-section">
        <div className="inspector-title"><span>日程 <small>{occurrences.length}</small></span><button onClick={() => onCreateEvent(selectedDate)} aria-label="在这一天新建日程" title="新建日程"><Plus size={17} /></button></div>
        {occurrences.length ? <div className="inspector-events">{occurrences.map(({ event, start, end }) =>
          <button key={event.id + ':' + +start} className="inspector-event" onClick={() => onOpenEvent(event)}
            style={{ '--event-color': calendars[event.calendar].color } as React.CSSProperties}>
            <span className="inspector-event-bar" />
            <div>
              <strong>{event.title}</strong>
              <span><Clock3 size={12} />{event.allDay ? '全天' : `${formatTime(start)}–${formatTime(end)}`} · {calendars[event.calendar].name}</span>
              {event.location && <span><MapPin size={12} />{event.location}</span>}
            </div>
          </button>)}</div> :
          <button className="inspector-create" onClick={() => onCreateEvent(selectedDate)}><CalendarPlus size={18} />添加当天第一项日程</button>}
      </div>
      <DayReminders reminders={reminders} selectedDate={selectedDate} onOpenReminder={onOpenReminder} onToggleReminder={onToggleReminder} />
    </aside>
  )
}

type TaskProps = Pick<ViewProps, 'onToggleReminder' | 'onOpenReminder'>

function DayTask({ task, onToggleReminder, onOpenReminder }: TaskProps & { task: Reminder }) {
  return <div className="inspector-task">
    <button role="checkbox" aria-checked={task.completed} aria-label={task.title} onClick={() => onToggleReminder(task.id)}>
      <span className={`task-check-small ${task.completed ? 'done' : ''}`}>{task.completed && <Check size={11} />}</span>
    </button>
    <button className={`inspector-task-name ${task.completed ? 'completed' : ''}`} onClick={() => onOpenReminder(task)}>
      <span>{task.title}</span>{task.due && <time dateTime={task.due}>{task.due.slice(11, 16)}</time>}
    </button>
  </div>
}

type DayReminderProps = TaskProps & Pick<ViewProps, 'selectedDate' | 'reminders'> & { inline?: boolean }

function DayReminders({ selectedDate, reminders, inline, onOpenReminder, onToggleReminder }: DayReminderProps) {
  const key = dateKey(selectedDate)
  const { scheduled, undated, count } = useMemo(() => dailyReminders(reminders, key), [reminders, key])
  const row = (task: Reminder) => <DayTask key={task.id} task={task} onOpenReminder={onOpenReminder} onToggleReminder={onToggleReminder} />
  if (!scheduled.length && !undated.length && inline) return null
  return <section className={inline ? 'day-inline-tasks' : 'inspector-section day-reminders'} aria-label="提醒事项">
    <div className="inspector-title"><span>提醒事项 <small>{count}</small></span></div>
    {scheduled.length > 0 && <div className="inspector-tasks">{scheduled.map(row)}</div>}
    {undated.length > 0 && <div className="inspector-tasks undated-tasks">
      <h3 title="在每天的详情中显示，完成后移入已完成">未设时间</h3>
      {undated.map(row)}
    </div>}
    {!scheduled.length && !undated.length && <p className="inspector-empty">当天没有提醒</p>}
  </section>
}
