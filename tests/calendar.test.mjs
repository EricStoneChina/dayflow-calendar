import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let vite, s, calendars, command
before(async () => {
  vite = await createServer({ optimizeDeps: { noDiscovery: true, include: [] }, server: { ws: false, hmr: false, middlewareMode: true, watch: null } })
  s = await vite.ssrLoadModule('/src/lib/schedule.ts')
  calendars = (await vite.ssrLoadModule('/src/types/index.ts')).DEFAULT_CALENDARS
  command = (await vite.ssrLoadModule('/src/lib/calendarCommands.ts')).runCalendarCommand
})
after(async () => vite?.close())
const slot = { title: '练习', start: '2027-01-04T09:00', end: '2027-01-04T09:10' }
const make = (fields = {}) => s.toScheduleEvent({ ...slot, ...fields })
const dates = (event, days) => days.filter(day => s.eventsForDay([event], new Date(day + 'T12:00')).length)
const read = text => s.normalizeImport({ events: s.parseICS(text) }, calendars).map(x => s.toScheduleEvent(x))
const ics = lines => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:t1', 'SUMMARY:课程', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
const timed = ['DTSTART:20270104T090000','DTEND:20270104T091000']

test('next/previous month clamps the day without skipping February', () => {
  assert.ok(s.moveMonth)
  for (const [date, distance, expected] of [['2027-01-31',1,'2027-02-28'],['2028-03-31',-1,'2028-02-29'],['2027-12-31',1,'2028-01-31']]) {
    assert.equal(s.dateKey(s.moveMonth(new Date(date+'T12:00'), distance)), expected)
  }
})
test('10-minute repeats end before the next meeting in both the calendar and MCP', () => {
  const events = [make({ repeat:'weekly' })]
  const next = { start: '2027-01-11T09:10', end: '2027-01-11T09:25' }
  assert.equal(s.hasConflict(next,events),false)
  assert.equal(command({name:'list_events',args:next},{events,calendars}).result.events.length,0)
  assert.equal(s.localISO(s.eventsForDay(events,new Date(next.start))[0].end),'2027-01-11T09:10')
})
test('the next day includes the remaining minutes of an overnight repeat', () => {
  const event=make({start:'2027-01-04T23:45',end:'2027-01-05T00:30',repeat:'weekly'})
  const args={start:'2027-01-12T00:05',end:'2027-01-12T00:15'}
  assert.equal(s.hasConflict(args,[event]),true)
  assert.equal(command({name:'list_events',args},{events:[event],calendars}).result.events[0].occurrenceStart,'2027-01-11T23:45')
  assert.equal(s.hasConflict({...args,start:'2027-01-12T00:30',end:'2027-01-12T00:50'},[event]),false)
})
test('all-day ICS round trips retain exclusive dates and notification lead times', () => {
  for (const [end, exclusive] of [['2027-01-04T23:59','20270105'],['2027-01-06T23:59','20270107']]) {
    let event=make({allDay:true,start:'2027-01-04T00:00',end,reminder:60})
    for(let i=0;i<3;i++){
      const text=s.exportICS([event])
      assert.ok(text.includes('DTEND;VALUE=DATE:'+exclusive))
      event=read(text)[0]
      assert.equal(event.end,end)
      assert.equal(event.reminder,60)
    }
  }
})
test('absent alarms stay disabled and at-start alarms stay at zero', () => {
  assert.equal(read(ics(timed))[0].reminder,-1)
  assert.equal(read(s.exportICS([make({reminder:0})]))[0].reminder,0)
})
test('biweekly finite series keep count, interval and exclusions through ICS and MCP edits', () => {
  const [event]=read(ics([...timed,'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3','EXDATE:20270118T090000']))
  const days=['2027-01-04','2027-01-11','2027-01-18','2027-02-01','2027-02-15']
  assert.deepEqual(dates(event,days),['2027-01-04','2027-02-01'])
  const context={events:[event],calendars}
  const listed=command({name:'list_events',args:{start:'2027-01-04T00:00',end:'2027-01-05T00:00'}},context).result.events[0]
  const changed=command({name:'update_event',args:{id:listed.id,revision:listed.revision,changes:{title:'改名'},editSeries:true}},context).events[0]
  const out=s.exportICS([changed])
  assert.match(out,/INTERVAL=2/)
  assert.match(out,/COUNT=3/)
  assert.deepEqual(dates(read(out)[0],days),['2027-01-04','2027-02-01'])
})
test('multi-weekday rules include the UNTIL day and stop afterward', () => {
  const [event]=read(ics([...timed,'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270113T090000']))
  assert.deepEqual(dates(event,['2027-01-04','2027-01-06','2027-01-07','2027-01-11','2027-01-13','2027-01-18']),['2027-01-04','2027-01-06','2027-01-11','2027-01-13'])
})
test('unsupported recurrence never silently becomes an unrelated single event', () => {
  assert.throws(()=>read(ics([...timed,'RRULE:FREQ=HOURLY;COUNT=5'])), /重复/)
})
test('single JSON events and JSON arrays import alongside ordinary payloads', () => {
  for(const value of [slot,[slot],{events:[slot]}]) assert.equal(s.normalizeImport(value,calendars)[0].title,slot.title)
})
test('invalid dates and unknown recurrences are rejected before preview', () => {
  for(const item of [{...slot,start:'2027-02-30T10:00',end:'2027-03-03T10:00'},{...slot,repeat:'x'},{...slot,allDay:'no'},{...slot,notes:42}]) {
    assert.throws(()=>s.normalizeImport({events:[item]},calendars))
  }
})
test('preview filters duplicates in one batch, marks overlaps, and rechecks existing calendar', () => {
  assert.ok(s.reviewImports)
  const input=[slot,{...slot,title:' 练习 '},{...slot,title:'冲突'},{...slot,title:'相邻',start:slot.end,end:'2027-01-04T09:20'}]
  const rows=s.reviewImports(input,[])
  assert.deepEqual(rows.map(r=>r.duplicate),[false,true,false,false])
  assert.deepEqual(rows.map(r=>r.conflict),[true,false,true,false])
  assert.equal(s.reviewImports([slot],[make()])[0].duplicate,true)
})

test('macOS custom schemes without randomUUID can still create and revise events', t => {
  const original = globalThis.crypto
  t.mock.getter(globalThis, 'crypto', () => ({getRandomValues:original.getRandomValues.bind(original)}))
  const event=make()
  assert.match(event.id,/^[a-f0-9-]{36}$/)
  const outcome=command({name:'create_event',args:{event:slot}},{events:[],calendars})
  assert.match(outcome.result.event.revision,/^[a-f0-9-]{36}$/)
})
test('changing recurrence explicitly via MCP does not keep incompatible imported intervals',()=>{
  const [event]=read(ics([...timed,'RRULE:FREQ=WEEKLY;COUNT=2']))
  const ctx={events:[event],calendars}
  const item=command({name:'list_events',args:{start:'2027-01-04T00:00',end:'2027-01-05T00:00'}},ctx).result.events[0]
  const result=command({name:'update_event',args:{id:item.id,revision:item.revision,editSeries:true,changes:{repeat:'daily'}}},ctx)
  assert.equal(result.events[0].rrule,undefined)
})
test('AI import page exposes a GPT planner and a separate JSON fallback', async () => {
  const {createElement}=await import('react')
  const {renderToStaticMarkup}=await import('react-dom/server')
  const {ImportView}=await vite.ssrLoadModule('/src/components/ImportView.tsx')
  const html=renderToStaticMarkup(createElement(ImportView,{events:[],pendingPayload:null}))
  assert.match(html,/GPT 排程/)
  assert.match(html,/JSON 导入/)
})

test('month grid uses only complete weeks needed for this month', () => {
  for(const [ym, weeks] of [['2027-02',4],['2026-12',5],['2027-05',6],['2028-02',5],['2027-08',6]]) {
    const day = new Date(ym+'-16T12:00')
    const grid = s.monthGrid(day)
    assert.equal(grid.length, weeks * 7,ym)
    assert.equal(grid[0].getDay(),1)
    assert.equal(grid.at(-1).getDay(),0)
    assert.equal(grid.filter(d=>d.getMonth()===day.getMonth()).length,new Date(day.getFullYear(),day.getMonth()+1,0).getDate())
    grid.slice(1).forEach((d,i)=>assert.equal(s.dateKey(d),s.dateKey(s.addDays(grid[i],1))))
  }
})

test('month layout never allocates clipped rows, including small or fractional viewports', () => {
  for (const weeks of [4,5,6]) {
    for (const height of [0,242,399,544.5,603,680,740.5,960]) {
      const {limit, header, pitch} = s.monthLayout(height, weeks, 850)
      assert.ok(Number.isInteger(limit) && limit>=0)
      if (limit) assert.ok(header + limit*pitch <= Math.floor(height/weeks))
      if (height>=544) assert.ok(limit>=2)
    }
  }
  assert.ok(s.monthLayout(760,4,850).limit>s.monthLayout(760,6,850).limit)
  assert.equal(s.monthLayout(640,6,375).limit,0)
})
