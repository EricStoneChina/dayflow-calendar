import type { Reminder } from '@/types'

// Persisted due values are validated local YYYY-MM-DDTHH:mm strings.
// Keep each reminder in exactly one bucket, without inventing a deadline.
type Bucket = 'overdue' | 'today' | 'upcoming' | 'undated' | 'completed'
type Groups = Record<Bucket, Reminder[]>
export type ReminderFilter = 'today' | 'scheduled' | 'all' | 'completed'

const titles: Record<Bucket, string> = {
  overdue: '已逾期', today: '今天', upcoming: '接下来', undated: '未设时间', completed: '已完成',
}
const buckets: Record<ReminderFilter | 'overview', Bucket[]> = {
  today: ['today', 'undated'],
  overview: ['overdue', 'today', 'undated'],
  scheduled: ['overdue', 'today', 'upcoming'],
  all: ['overdue', 'today', 'upcoming', 'undated', 'completed'],
  completed: ['completed'],
}

function byDue(a: Reminder, b: Reminder) {
  if (a.due && b.due) return a.due < b.due ? -1 : a.due > b.due ? 1 : 0
  if (a.due || b.due) return a.due ? -1 : 1
  return Date.parse(b.createdAt) - Date.parse(a.createdAt)
}

function bucketFor(task: Reminder, day: string): Bucket {
  if (task.completed) return 'completed'
  if (!task.due) return 'undated'
  const date = task.due.slice(0, 10)
  return date < day ? 'overdue' : date === day ? 'today' : 'upcoming'
}

export function groupReminders(tasks: readonly Reminder[], day: string) {
  const groups: Groups = { overdue: [], today: [], upcoming: [], undated: [], completed: [] }
  for (const task of tasks) groups[bucketFor(task, day)].push(task)
  for (const items of Object.values(groups)) items.sort(byDue)
  return groups
}

export function reminderSections(groups: Groups, view: ReminderFilter | 'overview', query = '') {
  const needle = query.trim().toLowerCase()
  return buckets[view].map(key => ({
    key, name: titles[key],
    items: needle ? groups[key].filter(task =>
      task.title.toLowerCase().includes(needle) || task.notes?.toLowerCase().includes(needle)
    ) : groups[key],
  })).filter(section => section.items.length > 0)
}

export function reminderCount(groups: Groups, view: ReminderFilter | 'overview') {
  return buckets[view].reduce((sum, key) => sum + groups[key].length, 0)
}

// Day details retain completed timed reminders on their own date.
// An undated reminder is one shared task, never one copy per day.
export function dailyReminders(tasks: readonly Reminder[], day: string) {
  const scheduled: Reminder[] = []
  const undated: Reminder[] = []
  let count = 0
  for (const task of tasks) {
    if (!task.due) {
      if (!task.completed) undated.push(task)
    } else if (task.due.slice(0, 10) === day) {
      scheduled.push(task)
      if (!task.completed) count++
    }
  }
  scheduled.sort((a, b) => Number(a.completed) - Number(b.completed) || byDue(a, b))
  return { scheduled, undated: undated.sort(byDue), count: count + undated.length }
}
