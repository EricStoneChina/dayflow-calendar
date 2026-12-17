import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createServer } from 'vite'
let vite, backup, data
before(async () => {
  vite = await createServer({ optimizeDeps:{noDiscovery:true,include:[]},server:{ws:false,hmr:false,middlewareMode:true,watch:null} })
  const { DEFAULT_CALENDARS }=await vite.ssrLoadModule('/src/types/index.ts')
  const { createInitialEvents,createInitialReminders }=await vite.ssrLoadModule('/src/lib/schedule.ts')
  data = { version:2, calendars:DEFAULT_CALENDARS, events:createInitialEvents(), reminders:createInitialReminders(), enabledCalendars:['study','health'], theme:'dark' }
  if(existsSync('src/lib/backup.ts')) backup=await vite.ssrLoadModule('/src/lib/backup.ts')
})
after(async () => vite?.close())
function memory() {
  const entries=new Map()
  return {getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v)}
}
test('restore rejects the entire file for one malformed or duplicate row', () => {
  assert.ok(backup?.validateBackup)
  for(const change of [
    {events:[...data.events,{title:'corrupt'}]}, {events:[{...data.events[0],start:'2026-02-30T09:00'}]},
    {events:[...data.events,data.events[0]]},{reminders:[{...data.reminders[0],due:'bad'}]},
    {reminders:[{...data.reminders[0],completed:'false'}]}, {events:[],reminders:[]},
    {version:99}, {calendars:{work:{name:'工作',color:'broken'}}}
  ]) assert.throws(()=>backup.validateBackup({...data,...change}))
})
test('version 2 backup retains reminder without due date, custom rules and all labels', () => {
  assert.ok(backup?.validateBackup)
  const expected=JSON.parse(JSON.stringify(data))
  delete expected.reminders[0].due
  expected.events[4].rrule='FREQ=WEEKLY;INTERVAL=2;COUNT=6'
  expected.events[4].exdates=['2027-02-02']
  const result=backup.validateBackup(expected)
  for (const key of ['events','reminders','enabledCalendars','theme','calendars']) assert.deepEqual(JSON.parse(JSON.stringify(result[key])),expected[key])
})
test('legacy dayflow keys load without seeding sample data over existing records', () => {
  assert.ok(backup?.loadLibrary)
  const store=memory()
  store.setItem('dayflow-events-v1','[]')
  store.setItem('dayflow-reminders-v1',JSON.stringify(data.reminders))
  const previous=backup.loadLibrary(store,'light')
  assert.equal(previous.events.length,0)
  assert.equal(previous.reminders.length,4)
  assert.equal(store.getItem('dayflow-events-v1'),'[]')
  store.setItem('dayflow-events-v1','{bad')
  assert.throws(()=>backup.loadLibrary(store,'light'))
})
test('failed storage commit preserves the whole previous calendar including theme and reminders', () => {
  assert.ok(backup?.saveLibrary)
  const store=memory()
  backup.saveLibrary(store,data)
  const full={...store,setItem(){throw new Error('quota')}}
  assert.throws(()=>backup.saveLibrary(full,{...data,events:[],reminders:[],theme:'light'}))
  const current=backup.loadLibrary(store,'light')
  assert.equal(current.events.length,6)
  assert.equal(current.reminders.length,4)
  assert.equal(current.theme,'dark')
})
test('a genuinely empty local calendar stays empty after restart',()=>{
  assert.ok(backup?.loadLibrary)
  const store=memory()
  backup.saveLibrary(store,{...data,events:[],reminders:[]})
  assert.equal(backup.loadLibrary(store,'light').events.length,0)
})
