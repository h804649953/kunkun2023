import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {WorldLoomCore} from '../src/core.js'
import {configure} from '../src/connections.js'
import {routeModel,directory} from '../src/loom-model.js'
function host(t,events){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'loom-budget-'))
 t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}))
 const requests=[]
 const core=new WorldLoomCore({dataDir,getLlm:()=>({async *stream(args){requests.push(args);yield*events}})})
 return {core,requests}
}
const opt={system:'test',messages:[{role:'user',content:'test'}]}
test('remote host keeps reasoning depth but delegates output size in auto, manual, probe and reset modes',async t=>{
 const {core,requests}=host(t,[{type:'text-delta',text:'答复'},{type:'finish',reason:{kind:'stop'},usage:{inputTokens:8,outputTokens:2}}])
 const call=extra=>routeModel(core,{task:'盲评',model:'default',depth:'快速',prompt:'文'.repeat(4000),...extra}).callLlm(opt)
 assert.equal((await call()).usage.outputTokens,2)
 assert.equal(requests[0].reasoningEffort,'off')
 assert.equal(Object.hasOwn(requests[0],'maxTokens'),false)
 for(const limit of [1,-1,255.5,65537])await assert.rejects(configure(core,'model.limit',{limit}))
 await configure(core,'model.limit',{limit:512})
 assert.equal(directory(core).limit,512)
 await call({depth:'深度'})
 assert.equal(Object.hasOwn(requests[1],'maxTokens'),false)
 assert.equal(requests[1].reasoningEffort,'high')
 await call({check:true})
 assert.equal(Object.hasOwn(requests[2],'maxTokens'),false)
 await configure(core,'model.limit',{limit:0})
 await call({task:'讨论'})
 assert.equal(Object.hasOwn(requests[3],'maxTokens'),false)
})
test('host truncation retains streamed text and distinguishes reasoning only',async t=>{
 for(const type of ['text-delta','reasoning-delta']){
  const {core}=host(t,[{type,text:'片段'},{type:'finish',reason:{kind:'max-tokens'}}])
  let text=''
  await assert.rejects(core.callLlm({...opt,onText:v=>text+=v}),type==='text-delta'?/部分正文/:/服务端提前结束回复，未收到正文/)
  assert.equal(text,type==='text-delta'?'片段':'')
 }
})
