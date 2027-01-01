import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import {spawnSync} from 'node:child_process'
import {configure,settings,profiles,checkRemote,complete} from '../src/connections.js'
import {configuredProxy,resolveProxy,connectionError} from '../src/model-transport.js'
import {credentialMode} from '../src/credentials.js'

const secret='synthetic-key-for-vault-tests-only',other='synthetic-other-account-only'
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'loom-credential-fixture-'));t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));return {dataDir:dir}}
function offline(t){const old=[process.env.HTTPS_PROXY,process.env.NO_PROXY];process.env.HTTPS_PROXY='http://127.0.0.1:1';process.env.NO_PROXY='fixture.invalid,second.invalid';t.after(()=>{['HTTPS_PROXY','NO_PROXY'].forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i])})}
async function add(core,key=secret,more={}){return (await configure(core,'model.save',{kind:'api',label:'synthetic',url:'https://fixture.invalid/v1',model:'fixture/model',key,...more})).id}
function item(core,id){return settings(core).profiles.find(x=>x.id===id)}
function list(){return new Response(JSON.stringify({data:[{id:'fixture/model'}]}),{headers:{'content-type':'application/json'}})}
test('Windows encrypted secret persists across a cold independent process, isolated by profile and endpoint', {skip:process.platform!=='win32'},async t=>{
 offline(t)
 const core=fixture(t),a=await add(core),b=await add(core,other),c=await add(core,other,{url:'https://second.invalid/v1'})
 const cfg=settings(core),dir=path.join(core.dataDir,'.loom-credentials'),children=fs.readdirSync(dir)
 assert.equal(children.length,3)
 assert.ok(children.every(f=>{const x=fs.readFileSync(path.join(dir,f));return !x.includes(secret)&&!x.includes(other)&&!x.includes(Buffer.from(secret).toString('base64'))}))
 assert.ok(!JSON.stringify(cfg).includes(secret)&&!JSON.stringify(profiles(core,cfg)).includes(other))
 const module=new URL('../src/connections.js',import.meta.url).href
 const result=spawnSync(process.execPath,['--input-type=module','-e',`import assert from 'node:assert/strict';import {settings,checkRemote,profiles} from '${module}';const core={dataDir:process.argv[1]};const p=settings(core),[a,b,c]=p.profiles;let got=[];globalThis.fetch=async(u,o)=>{got.push(o.headers.Authorization);return new Response(JSON.stringify({data:[{id:'fixture/model'}]}))};for(const x of [a,b,c])await checkRemote(core,x.id);assert.deepEqual(got,['Bearer synthetic-key-for-vault-tests-only','Bearer synthetic-other-account-only','Bearer synthetic-other-account-only']);assert.ok(profiles(core,p).every(x=>x.hasKey));`,core.dataDir],{encoding:'utf8',windowsHide:true,timeout:20000})
 assert.equal(result.status,0,'independent cold process failed')
 await configure(core,'model.save',{...item(core,a),proxyMode:'manual',proxyAddress:'http://127.0.0.1:1',label:'renamed',key:''})
 assert.ok(profiles(core,settings(core)).find(x=>x.id===a).hasKey)
 await assert.rejects(configure(core,'model.save',{...item(core,a),url:'https://second.invalid/v1',key:''}),/密钥/)
 await configure(core,'model.save',{...item(core,a),url:'https://second.invalid/v1',proxyMode:'auto',key:other})
 assert.equal(fs.readdirSync(dir).length,3)
 await configure(core,'model.clearKey',{id:a})
 assert.equal(profiles(core,settings(core)).find(x=>x.id===a).hasKey,false)
 await configure(core,'model.remove',{id:b});assert.equal(fs.readdirSync(dir).length,1)
 assert.ok(profiles(core,settings(core)).find(x=>x.id===c).hasKey)
})
test('connection check uses authenticated GET only; classifications, no output and bounded cancellation', {timeout:18000},async t=>{
 offline(t)
 const core=fixture(t),a=await add(core)
 let mode='success',hits=0
 t.mock.method(globalThis,'fetch',async(u,o)=>{
  hits++;assert.equal(u,'https://fixture.invalid/v1/models');assert.equal(o.method,'GET');assert.equal(o.body,null);assert.equal(o.headers.Authorization,'Bearer '+secret)
  if(mode==='success')return list()
  if(mode==='missing')return new Response(JSON.stringify({data:[{id:'not-selected'}]}))
  if(mode==='format')return new Response('not JSON')
  if(mode==='dns')throw Object.assign(Error('synthetic'),{cause:{code:'ENOTFOUND'}})
  if(mode==='tls')throw Object.assign(Error('synthetic'),{cause:{code:'CERT_HAS_EXPIRED'}})
  if(mode==='slow')return new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(o.signal.reason),{once:true}))
  return new Response('',{status:Number(mode)})
 })
 let x=await checkRemote(core,a);assert.equal(x.modelListed,true);assert.equal(x.probe,true)
 mode='missing';x=await checkRemote(core,a);assert.equal(x.modelListed,false);assert.match(x.reply,/核对 ID/)
 for(const m of ['format','404','405','501']){mode=m;x=await checkRemote(core,a);assert.equal(x.listed,false);assert.match(x.reply,/网络已到达/)}
 for(const m of ['401','403','429','503','dns','tls']){mode=m;const r={401:/认证或权限不足/,403:/认证或权限不足/,429:/HTTP 429/,503:/服务端异常/,dns:/DNS/,tls:/TLS/}[m];await assert.rejects(checkRemote(core,a),r)}
 mode='slow';const start=Date.now();await assert.rejects(checkRemote(core,a),/8 秒/);assert.ok(Date.now()-start<8700)
 const ctl=new AbortController();setTimeout(()=>ctl.abort(),30);const t0=Date.now();await assert.rejects(checkRemote(core,a,ctl.signal),/已取消/);assert.ok(Date.now()-t0<700);assert.ok(hits>10)
})
test('manual local proxy performs HTTPS CONNECT with no API key or request payload in tunnel setup',async t=>{
 const core=fixture(t),agent=http.createServer(),hits=[]
 agent.on('connect',(req,socket)=>{hits.push({path:req.url,hasAuth:!!req.headers.authorization,hasProxyAuth:!!req.headers['proxy-authorization']});socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')})
 await new Promise(ok=>agent.listen(0,'127.0.0.1',ok));t.after(()=>agent.close())
 const addr='http://127.0.0.1:'+agent.address().port
 const id=await add(core,secret,{proxyMode:'manual',proxyAddress:addr})
 await assert.rejects(checkRemote(core,id),/代理要求认证/)
 await assert.rejects(complete(core,item(core,id),{messages:[{role:'user',content:'synthetic prose'}]}),/代理要求认证/)
 assert.deepEqual(hits,[{path:'fixture.invalid:443',hasAuth:false,hasProxyAuth:false},{path:'fixture.invalid:443',hasAuth:false,hasProxyAuth:false}])
 assert.throws(()=>configuredProxy({proxyMode:'manual',proxyAddress:'http://user:pass@127.0.0.1:7897'}),/无认证/)
 assert.throws(()=>configuredProxy({proxyMode:'manual',proxyAddress:'http://remote.invalid:7897'}),/本机/)
 assert.deepEqual(configuredProxy({proxyMode:'direct',proxyAddress:addr}),{proxyMode:'direct'})
 assert.equal(resolveProxy({kind:'local',proxyMode:'manual',proxyAddress:addr}).route,'本机直连')
})
