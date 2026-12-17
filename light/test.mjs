import vm from 'node:vm'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const script=readFileSync('light/bridge.js','utf8')
function mock(href){
 let recv
 const messages=[]
 const window={chrome:{webview:{addEventListener:(k,f)=>recv=f,postMessage:m=>messages.push(m)}}}
 vm.runInNewContext(script,{window,top:window,location:{href}})
 return {bridge:window.dayflowWindows,messages,send:data=>recv({data})}
}
assert.equal(mock('https://example.com/').bridge,undefined)
const {bridge,messages,send}=mock('https://dayflow.local/index.html')
const a=bridge.invoke('app.ready'),b=bridge.invoke('mcp.status')
send({id:2,value:{state:'bound'}});send({id:1,value:{ok:true}})
assert.equal((await b).state,'bound');assert.equal((await a).ok,true)
let calls=0
bridge.onCalendar(cmd=>{calls++;return {result:{name:cmd.name}}})
send({type:'calendar',id:'1',deadline:0,command:{name:'create_event'}})
assert.equal(calls,0)
send({type:'calendar',id:'2',deadline:Date.now()+5000,command:{name:'list_events'}})
assert.equal(messages.at(-1).reply.result.name,'list_events')
const plan=bridge.invoke('planner.generate',{text:'明天上午十点开会'})
assert.equal(messages.at(-1).payload.body.store,false)
send({id:3,value:{response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"events":[{}]}'}]}]}}})
assert.equal((await plan).plan,'{"events":[{}]}')
console.log('WebView2 bridge simulation passed')
