import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const run = promisify(execFile)
test('macOS GPT transport builds strict requests, extracts plans, rejects partial or unsafe results', {skip:process.platform!=='darwin', timeout:210000}, async(t)=>{
  const dir=await mkdtemp(join(tmpdir(),'dayflow-planner-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const source='macos/Sources/GPTPlanner.swift'
  assert.ok(await access(source).then(()=>true,()=>false),'planner not yet implemented')
  const exe=join(dir,'test')
  await run('swiftc',['-swift-version','6','-target','arm64-apple-macosx13.0','-module-cache-path', join(dir,'modules'),source,'macos/Tests/GPTPlannerHarness.swift','-o',exe],{timeout:180000})
  await run(exe,[])
})
