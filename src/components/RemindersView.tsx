import { useMemo, useState } from 'react'
import { Check, ChevronRight, Flag, Plus, Search } from 'lucide-react'
import type { Reminder } from '@/types'
import { useCalendars } from '@/hooks/useCalendars'
import { formatSmartDate } from '@/lib/schedule'
import { groupReminders, reminderCount, reminderSections, type ReminderFilter } from '@/lib/reminders'

interface Props {
  reminders: Reminder[]
  today: string
  onOpenReminder: (reminder: Reminder) => void
  onToggleReminder: (id: string) => void
  onCreateReminder: () => void
}

const filters = [
  { id: 'today', name: '今天', color: 'blue' },
  { id: 'scheduled', name: '已计划', color: 'orange' },
  { id: 'all', name: '全部', color: 'gray' },
  { id: 'completed', name: '已完成', color: 'green' },
] as const

function TaskRow({ task, onToggleReminder, onOpenReminder }: Pick<Props,'onToggleReminder' | 'onOpenReminder'> & { task: Reminder }) {
  const CALENDARS = useCalendars()
  const isOverdue = !task.completed && task.due && new Date(task.due) < new Date()
  return <div className={`reminder-row ${task.completed ? 'is-completed' : ''}`}>
    <button className={`round-checkbox priority-${task.priority} ${task.completed ? 'checked' : ''}`} onClick={() => onToggleReminder(task.id)} aria-label={task.completed ? `恢复 ${task.title}` : `完成 ${task.title}`}>{task.completed && <Check size={14} />}</button>
    <button className="reminder-main" onClick={() => onOpenReminder(task)}><strong>{task.title}</strong>{task.notes && <span>{task.notes}</span>}<small className={isOverdue ? 'overdue-text' : ''}>{task.due ? formatSmartDate(task.due) : '未设时间'} · {CALENDARS[task.list].name}</small></button>
    {task.priority !== 'none' && <Flag size={14} className={`priority-flag ${task.priority}`} fill="currentColor" />}
    <button className="row-chevron" onClick={() => onOpenReminder(task)} aria-label={`编辑 ${task.title}`}><ChevronRight size={16} /></button>
  </div>
}

export function RemindersView({ reminders, today, onOpenReminder, onToggleReminder, onCreateReminder }: Props) {
  const [filter, setFilter] = useState<ReminderFilter>('today')
  const [query, setQuery] = useState('')
  const buckets = useMemo(() => groupReminders(reminders, today), [reminders, today])
  const groups = reminderSections(buckets, filter, query)
  const matches = groups.reduce((sum, group) => sum + group.items.length, 0)

  return <div className="reminders-view page-scroll">
    <div className="content-heading"><div><h1>提醒事项</h1><p>未设时间的待办会每天显示，直到勾选完成。</p></div><button className="primary-button" onClick={onCreateReminder}><Plus size={17} />新建提醒</button></div>
    <div className="reminder-stats">{filters.map((item) => <button key={item.id} aria-pressed={filter === item.id} className={`reminder-stat ${filter === item.id ? 'active' : ''}`} onClick={() => setFilter(item.id)}><span className={`stat-icon ${item.color}`}>{item.id === 'completed' ? <Check size={18} /> : <Flag size={18} />}</span><strong>{reminderCount(buckets, item.id)}</strong><span>{item.name}</span></button>)}</div>
    <div className="reminder-toolbar"><div className="search-field"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索提醒事项" aria-label="搜索提醒事项" /></div><span>{matches} 项</span></div>
    <div className="reminder-groups">{groups.map((group) => <section key={group.key} className="reminder-group"><h2>{group.name}<span>{group.items.length}</span></h2><div className="reminder-list">{group.items.map((task) => <TaskRow key={task.id} task={task} onOpenReminder={onOpenReminder} onToggleReminder={onToggleReminder} />)}</div></section>)}{!matches && <div className="empty-state"><Check size={32} /><h3>{query ? '没有匹配的事项' : filter === 'completed' ? '还没有已完成的事项' : '这里没有待办事项'}</h3><p>{query ? '试试其他关键词。' : '一切都安排好了。'}</p>{!query && filter !== 'completed' && <button className="primary-button" onClick={onCreateReminder}>新建提醒</button>}</div>}</div>
  </div>
}
