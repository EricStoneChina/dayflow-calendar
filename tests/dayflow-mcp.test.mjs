import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { lstat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const cli = join(root, 'scripts/dayflow-mcp.mjs')
const modernMeta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' }
const example = { title: '物理复习', start: '2026-12-11T16:00', end: '2026-12-11T16:45', reminder: 10, calendar: 'study' }
const range = { start: '2026-12-11T00:00', end: '2026-12-12T00:00' }
const exec = promisify(execFile)

let vite
let runCalendarCommand
let calendars

before(async () => {
  vite = await createServer({ root, optimizeDeps:{ noDiscovery:true, include:[] }, server: { ws: false, hmr: false, middlewareMode: true, watch: null } })
  const commands = await vite.ssrLoadModule('/src/lib/calendarCommands.ts')
  const types = await vite.ssrLoadModule('/src/types/index.ts')
  runCalendarCommand = commands.runCalendarCommand
  calendars = types.DEFAULT_CALENDARS
})
after(async () => { await vite?.close() })

function fixture(initialEvents = []) {
  let events = initialEvents
  return (name, args) => {
    const outcome = runCalendarCommand({ name, args }, { events, calendars })
    if (outcome.events) events = outcome.events
    return outcome.result
  }
}

test('calendar commands preserve duration and reject stale edits', () => {
  const call = fixture()
  const created = call('create_event', { event: example })
  assert.equal(created.status, 'created')
  assert.equal(call('create_event', { event: example }).status, 'already_exists')
  const [event] = call('list_events', { ...range, query: '物理' }).events
  assert.equal(event.id, created.event.id)
  assert.equal(event.reminder, 10)
  const updated = call('update_event', { id: event.id, revision: event.revision, changes: { start: '2026-12-11T17:00' } })
  assert.equal(updated.event.end, '2026-12-11T17:45')
  assert.equal(updated.event.calendar, 'study')
  assert.equal(updated.event.reminder, 10)
  assert.throws(() => call('update_event', { id: event.id, revision: event.revision, changes: { title: '过期的编辑' } }), /event changed/)
  assert.equal(call('list_events', range).events.length, 1)
})

test('calendar filters and date validation keep event scope explicit', () => {
  const call = fixture()
  const repeated = call('create_event', { event: { ...example, repeat: 'weekly', location: '图书馆', notes: '带练习册' } }).event
  assert.throws(() => call('create_event', { event: { ...example, start: '2026-02-30T10:00' } }), /valid local date/)
  assert.throws(() => call('create_event', { event: { ...example, calendar: 'missing' } }), /Unknown calendar/)
  assert.throws(() => call('update_event', { id: repeated.id, revision: repeated.revision, changes: { title: '整组' } }), /entire series/)
  const nextWeek = { start: '2026-12-18T00:00', end: '2026-12-19T00:00', calendar: 'study' }
  const [event] = call('list_events', nextWeek).events
  assert.equal(event.occurrenceStart, '2026-12-18T16:00')
  assert.equal(event.notes, undefined)
  assert.equal(call('list_events', { ...nextWeek, includeDetails: true }).events[0].notes, '带练习册')
  const result = call('update_event', { id: event.id, revision: event.revision, changes: { title: '整组' }, editSeries: true })
  assert.equal(result.event.start, '2026-12-11T16:00')
  assert.equal(result.event.title, '整组')
})

function startMcp(directory, context) {
  const child = spawn(process.execPath, [cli], { env: { ...process.env, DAYFLOW_MCP_DIRECTORY: directory } })
  const exit = once(child, 'exit')
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  context.after(async () => { child.stdin.end(); await exit })
  let id = 0
  return async (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    const { value } = await output.next()
    const reply = JSON.parse(value)
    assert.equal(reply.id, id)
    return reply
  }
}

test('MCP discovery works with the app closed and calendar calls report that access is off', { timeout: 8_000 }, async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'dayflow-mcp-test-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const request = startMcp(directory, context)
  const initialize = await request('initialize', { protocolVersion: '2025-11-25' })
  assert.equal(initialize.result.protocolVersion, '2025-11-25')
  const discover = await request('server/discover', { _meta: modernMeta })
  assert.equal(discover.result.resultType, 'complete')
  assert.ok(discover.result.supportedVersions.includes('2026-07-28'))
  const { result } = await request('tools/list', { _meta: modernMeta })
  assert.deepEqual(result.tools.map(({ name }) => name), ['get_calendar_context', 'list_events', 'create_event', 'update_event'])
  assert.equal(result.tools.at(-1).annotations.readOnlyHint, false)
  const badVersion = await request('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } })
  assert.equal(badVersion.error.code, -32022)
  const closed = await request('tools/call', { name: 'get_calendar_context', _meta: modernMeta })
  assert.equal(closed.result.isError, true)
  assert.match(closed.result.content[0].text, /enable calendar access/)
})

test('MCP creates and reschedules an event through the native calendar exchange', { skip: process.platform !== 'darwin', timeout: 210_000 }, async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'dayflow-mcp-native-'))
  const directory = join(scratch, 'exchange')
  const harnessPath = join(scratch, 'harness')
  context.after(() => rm(scratch, { recursive: true, force: true }))
  await exec('swiftc', [
    '-swift-version', '6', '-target', 'arm64-apple-macosx13.0', '-module-cache-path', join(scratch, 'modules'),
    join(root, 'macos/Sources/CalendarExchange.swift'), join(root, 'macos/Tests/CalendarExchangeHarness.swift'),
    '-o', harnessPath,
  ], { timeout: 180_000 })

  const harness = spawn(harnessPath, [directory])
  const exited = once(harness, 'exit')
  context.after(async () => { harness.kill(); await exited })
  const lines = createInterface({ input: harness.stdout })
  const ready = await Promise.race([once(lines, 'line'), exited.then(() => { throw new Error('The native exchange could not start.') })])
  assert.deepEqual(ready, ['ready'])
  assert.equal((await lstat(directory)).mode & 0o077, 0)

  const calendar = fixture()
  lines.on('line', (line) => {
    const { name, args } = JSON.parse(line)
    let reply
    try {
      reply = { result: calendar(name, args) }
    } catch (error) {
      reply = { error: error.message }
    }
    harness.stdin.write(JSON.stringify(reply) + '\n')
  })

  const request = startMcp(directory, context)
  const call = async (name, args) => (await request('tools/call', { name, arguments: args, _meta: modernMeta })).result
  const contextResult = await call('get_calendar_context', {})
  assert.ok(contextResult.structuredContent.calendars.some(({ id }) => id === 'study'))
  const created = await call('create_event', { event: example })
  assert.equal(created.structuredContent.status, 'created')
  const listed = await call('list_events', range)
  const [found] = listed.structuredContent.events
  assert.equal(found.id, created.structuredContent.event.id)
  const updated = await call('update_event', { id: found.id, revision: found.revision, changes: { start: '2026-12-11T17:00' } })
  assert.equal(updated.structuredContent.event.end, '2026-12-11T17:45')
  const stale = await call('update_event', { id: found.id, revision: found.revision, changes: { title: '过期的编辑' } })
  assert.equal(stale.isError, true)
  assert.match(stale.content[0].text, /event changed/)
  assert.equal((await call('list_events', range)).structuredContent.events[0].start, '2026-12-11T17:00')
})
