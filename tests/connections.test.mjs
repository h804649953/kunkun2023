import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {configure,settings} from '../src/connections.js'
import {directory,routeModel} from '../src/loom-model.js'
function fixture(t){
 const old=[process.env.HTTPS_PROXY,process.env.NO_PROXY];process.env.HTTPS_PROXY='http://127.0.0.1:1';process.env.NO_PROXY='fixture.invalid,changed.invalid';t.after(()=>{['HTTPS_PROXY','NO_PROXY'].forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i])})
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'织境 test-'))
 t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}))
 return {dataDir}
}
const profile={kind:'api',model:'example',url:'https://fixture.invalid/v1',key:'test-only-secret'}
const request={messages:[{role:'user',content:'测试'}]}
test('key stays private, host changes require re-entry, Windows restart retains the same endpoint only',async t=>{
 const c=fixture(t),{id}=await configure(c,'model.save',profile)
 assert.ok(!JSON.stringify([settings(c),directory(c)]).includes(profile.key))
 await assert.rejects(configure(c,'model.save',{...profile,id,key:'',url:'https://changed.invalid'}),/密钥/)
 assert.equal(directory({...c}).profiles.find(p=>p.id===id).hasKey,process.platform==='win32')
 await configure(c,'model.remove',{id})
 assert.throws(()=>routeModel(c,{model:id}),/未知模型/)
})
test('API stream and JSON, auth, empty responses and no provider error body leakage',async t=>{
 const c=fixture(t),{id}=await configure(c,'model.save',profile)
 let count=0
 t.mock.method(globalThis,'fetch',async (url,o)=>{
  assert.equal(o.headers.Authorization,'Bearer '+profile.key)
  assert.equal(o.redirect,'error')
  assert.equal(url,profile.url+'/chat/completions')
  if(++count===1)return new Response('data: {"choices":[{"delta":{"content":"春"}}]}\n\ndata: [DONE]\n\n')
  if(count===2)return Response.json({choices:[{message:{content:'冬'}}]})
  if(count===3)return Response.json({choices:[]})
  return new Response(profile.key,{status:401})
 })
 const call=()=>routeModel(c,{model:id}).callLlm(request)
 assert.equal((await call()).raw,'春')
 assert.equal((await call()).raw,'冬')
 await assert.rejects(call(),/未返回正文/)
 await assert.rejects(call(),e=>e.message.includes('401')&&!e.message.includes(profile.key))
})
test('reject insecure cloud, arbitrary variable reads and remote HTTP',async t=>{
 const c=fixture(t)
 for(const input of [{url:'http://fixture.invalid'},{env:'PATH'},{kind:'local',url:'http://fixture.invalid'},{url:'https://a:b@fixture.invalid'}])
  await assert.rejects(configure(c,'model.save',{...profile,...input}))
})
test('local files in Unicode paths, ignore projectors, preserve models',async t=>{
 const c=fixture(t)
 for(const f of ['model.gguf','mmproj-test.gguf','LocateAnything.gguf'])fs.writeFileSync(path.join(c.dataDir,f),'GGUF')
 await configure(c,'model.gguf',{dir:c.dataDir,context:8192,layers:0,runner:'ignored'})
 assert.deepEqual(directory(c).choices.filter(x=>x.name).map(x=>x.name),['model.gguf'])
 assert.equal(settings(c).runner,undefined)
})
test('host model follows actual selection',async t=>{
 const c=fixture(t)
 c.getDefaultModel=()=>({provider:'test',model:'host-1'})
 c.callLlm=async o=>o.chosen
 assert.equal((await routeModel(c,{model:'default'}).callLlm(request)).model,'host-1')
})
