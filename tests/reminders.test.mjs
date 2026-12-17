import test, {before, after} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'

let vite, groupReminders, reminderSections, reminderCount, dailyReminders, buildNativeNotificationPlan, calendars, backup
before(async () => {
  vite = await createServer({optimizeDeps:{noDiscovery:true,include:[]},server:{ws:false,hmr:false,middlewareMode:true,watch:null}})
  const modules = await vite.ssrLoadModule('/src/lib/reminders.ts')
  ;({groupReminders, reminderSections, reminderCount, dailyReminders} = modules)
  ;({buildNativeNotificationPlan} = await vite.ssrLoadModule('/src/lib/notificationPlan.ts'))
  calendars = (await vite.ssrLoadModule('/src/types/index.ts')).DEFAULT_CALENDARS
  backup = await vite.ssrLoadModule('/src/lib/backup.ts')
})
after(async () => vite?.close())

const today = '2027-01-31'
const tomorrow = '2027-02-01'
const task = (id, due, completed=false) => Object.freeze({
  id, title:id, list:'study', priority:'none', createdAt:'2027-01-25T00:00:00.000Z', due, completed,
})
const pending = task('读完最后一章')
const sample = Object.freeze([
  pending, task('明天',tomorrow+'T00:00'),task('已完成',undefined,true),
  task('早上',today+'T08:30'),task('昨天','2027-01-30T23:59'),
  task('已打卡',today+'T07:30',true),task('凌晨',today+'T00:00'),
])
const ids = tasks => tasks.map(t=>t.id)
const visible = (view,day=today,tasks=sample,query='') => ids(reminderSections(groupReminders(tasks,day),view,query).flatMap(s=>s.items))

test('one undated task is shared across dates, scheduled tasks and completed dates stay local',()=>{
  for(const day of ['2026-12-30',today,tomorrow,'2028-02-29']) {
    const daily = dailyReminders(sample, day)
    assert.deepEqual(daily.undated,[pending])
    assert.equal(daily.undated[0],pending)
    assert.ok(daily.scheduled.every(t=>t.due.slice(0,10)===day))
  }
  assert.deepEqual(ids(dailyReminders(sample,today).scheduled),['凌晨','早上','已打卡'])
  assert.equal(dailyReminders(sample,today).count,3)
  assert.equal(dailyReminders(sample,tomorrow).count,2)
})
test('today tab and overview include unscheduled tasks, while overdue and completed stay separate',()=>{
  for (const view of ['today','overview','scheduled','all','completed']) {
    assert.equal(reminderCount(groupReminders(sample,today),view),visible(view).length)
  }
  assert.deepEqual(visible('today'),['凌晨','早上',pending.id])
  assert.deepEqual(visible('today', tomorrow),['明天',pending.id])
  assert.deepEqual(visible('overview'),['昨天','凌晨','早上',pending.id])
  assert.deepEqual(visible('scheduled'),['昨天','凌晨','早上','明天'])
  assert.deepEqual(visible('completed').sort(), ['已完成','已打卡'].sort())
  assert.deepEqual(visible('all').sort(),ids(sample).sort())
  assert.deepEqual(visible('today',today,sample,' 最后 '),[pending.id])
})
test('finishing, restoring or dating a shared task immediately updates every view, without duplication',()=>{
  const done = {...pending,completed:true}
  const scheduled = {...pending,due:tomorrow+'T18:00'}
  for (const day of [today,tomorrow]) {
    assert.equal(dailyReminders([done],day).count,0)
    assert.deepEqual(visible('today',day,[done]),[])
    assert.deepEqual(visible('completed',day,[done]),[pending.id])
    assert.deepEqual(visible('today',day,[{...done,completed:false}]),[pending.id])
    assert.equal(dailyReminders([scheduled],day).undated.length,0)
    assert.equal(dailyReminders([scheduled],day).count,day===today ? 0 : 1)
  }
})
test('overview retains undated tasks beyond the old five-row cutoff',()=>{
  const many = Array.from({length:8},(_,i)=>task('阅读 '+i))
  const list = visible('overview',today,[...sample,...many])
  assert.equal(list.length,12)
  assert.equal(new Set(list).size,12)
})
test('unplanned tasks stay undated through backup and never trigger a native notification',()=>{
  const raw = JSON.parse(JSON.stringify({version:2,events:[],reminders:sample,calendars}))
  const saved = backup.validateBackup(raw)
  assert.equal(saved.reminders[0].due,undefined)
  assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(saved.reminders[0])),'due'),false)
  assert.deepEqual(visible('today',today,saved.reminders),['凌晨','早上',pending.id])
  assert.deepEqual(buildNativeNotificationPlan([],saved.reminders,calendars,new Date(today+'T12:00')).map(i=>i.entityId),['明天'])
})

const daily = {id:'daily', title:'阅读', calendar:'study', repeat:'daily',
  start:'2027-01-02T10:00',end:'2027-01-02T10:30',reminder:0,allDay:false}

test('stop expanding a daily series after the upcoming 48 notification slots are full',()=>{
  let reads=0
  const event = {...daily, get start(){reads++; return daily.start}}
  const plan = buildNativeNotificationPlan([event],[],calendars,new Date('2027-01-01T00:00'))
  assert.equal(plan.length,48)
  assert.equal(plan.at(-1).fireAt,+new Date('2027-02-18T10:00'))
  assert.ok(reads < 100,'unnecessary series expansion: '+reads+' reads')
})

test('notification limit keeps earliest triggers, lead time, tie order and crossing-midnight deduplication',()=>{
  const second = {...daily,id:'second',start:'2027-01-03T10:00',end:'2027-01-03T10:30',reminder:1440}
  const night = {...daily,id:'night',start:'2027-01-01T23:45',end:'2027-01-02T00:15'}
  const now = new Date('2027-01-01T14:00')
  const one = task('task','2027-01-01T23:40')
  const plan = buildNativeNotificationPlan([daily,second,night],[one,pending],calendars,now)
  assert.equal(plan.length,48)
  assert.deepEqual(plan.slice(0,7).map(i=>i.entityId),['task','night','daily','second','night','daily','second'])
  assert.equal(plan[2].fireAt,plan[3].fireAt)
  assert.equal(plan[2].fireAt,+new Date('2027-01-02T10:00'))
  assert.equal(new Set(plan.map(item=>item.requestId)).size,48)
  assert.ok(plan.every((item,index)=>index===0 || item.fireAt>=plan[index-1].fireAt))
  assert.equal(plan.at(-1).fireAt,+new Date('2027-01-17T10:00'))
})
