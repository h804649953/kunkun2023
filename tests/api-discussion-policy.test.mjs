import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {configure} from '../src/connections.js'
import {routeModel,directory} from '../src/loom-model.js'
import {WorldLoomCore} from '../src/core.js'

test('Desk routes: remote service defaults; local controls remain isolated',async t=>{
 const previousProxy=process.env.HTTPS_PROXY,previousNoProxy=process.env.NO_PROXY
 process.env.HTTPS_PROXY='http://127.0.0.1:1';process.env.NO_PROXY='model.invalid'
 t.after(()=>{for(const [k,v] of [['HTTPS_PROXY',previousProxy],['NO_PROXY',previousNoProxy]])if(v===undefined)delete process.env[k];else process.env[k]=v})
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'loom-output-fixture-'))
 t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}))
 const writes=[],hostCalls=[]
 const core=new WorldLoomCore({dataDir,getLlm:()=>({async *stream(opts){hostCalls.push(opts);yield {type:'text-delta',text:'synthetic answer'};yield {type:'finish',reason:{kind:'stop'}}}}),getDefaultModel:()=>({model:'fixture',provider:'test-host'})})
 const api=(await configure(core,'model.save',{kind:'api',url:'https://model.invalid/v1',key:'synthetic-test-only',model:'fixture',stream:true})).id
 const local=(await configure(core,'model.save',{kind:'local',url:'http://127.0.0.1:1/v1',model:'fixture',stream:true})).id
 let mode='ok'
 t.mock.method(globalThis,'fetch',async (u,opts)=>{
  assert.ok(['https://model.invalid/v1/chat/completions','http://127.0.0.1:1/v1/chat/completions'].includes(u))
  writes.push(JSON.parse(opts.body))
  if(mode==='http')return new Response('',{status:504})
  const a={choices:[{delta:{content:'synthetic'},finish_reason:mode==='length'?'length':'stop'}]}
  return new Response('data: '+JSON.stringify(a)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
 })
 const input={messages:[{role:'user',content:[{type:'text',text:'fixture'}]}]}
 const invoke=(id,opts={})=>routeModel(core,{model:id,task:'讨论',...opts}).callLlm({...input,maxTokens:6000})
 const absent=body=>{for(const k of ['max_tokens','max_completion_tokens','maxOutputTokens','maxTokens'])assert.ok(!Object.hasOwn(body,k),k)}
 for(const limit of [0,65536]){
  await configure(core,'model.limit',{limit})
  assert.equal((await invoke(api)).raw,'synthetic');absent(writes.at(-1))
  await invoke(api,{check:true});absent(writes.at(-1))
  await invoke('default');absent(hostCalls.at(-1))
  await invoke(local);assert.equal(writes.at(-1).max_tokens,limit||6000)
  await invoke(local,{check:true});assert.equal(writes.at(-1).max_tokens,64)
 }
 const list=directory(core).choices
 assert.equal(list.find(x=>x.id===api).localOutputBudget,false)
 assert.equal(list.find(x=>x.id===local).localOutputBudget,true)
 assert.equal(routeModel(core,{model:'gguf:synthetic-not-loaded'}).localOutputBudget,true)
 assert.equal(routeModel(core,{model:'qwen'}).localOutputBudget,true)
 mode='length';await assert.rejects(invoke(api),/服务端提前结束回复/);await assert.rejects(invoke(local),/可调高上限/)
 mode='http';await assert.rejects(invoke(api),/HTTP 504.*上游服务响应超时/)
})
