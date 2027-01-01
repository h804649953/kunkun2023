import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {credentialMode,saved,readCredential,saveCredential,forgetCredential} from './credentials.js'
import {CONNECT_MS,configuredProxy,resolveProxy,connectionError,modelFetch} from './model-transport.js'
const file=core=>path.join(core.dataDir,'model-connections.json')
export function settings(core){
 if(!core||!fs.existsSync(file(core)))return {profiles:[]}
 return JSON.parse(fs.readFileSync(file(core),'utf8'))
}
function write(core,data){
 const dest=file(core),tmp=dest+'.'+randomUUID()
 fs.mkdirSync(core.dataDir,{recursive:true})
 fs.writeFileSync(tmp,JSON.stringify(data,null,2),{mode:0o600})
 fs.renameSync(tmp,dest)
}
function clean(x){return typeof x==='string'?x.trim().slice(0,300):''}
function profile(input,old){
 const kind=input.kind
 if(!['api','ollama','local','codex'].includes(kind))throw Error('请选择连接类型')
 const label=clean(input.label),model=clean(input.model)
 const id=old?.id||'profile:'+randomUUID()
 if(kind==='codex')return {id,kind,label:label||'Codex CLI'}
 let u
 try{u=new URL(clean(input.url))}catch{throw Error('请输入完整服务地址')}
 if(u.username||u.password||u.search||u.hash||!/^https?:$/.test(u.protocol))throw Error('地址不能带凭据、参数或片段')
 const local=['127.0.0.1','localhost','[::1]'].includes(u.hostname)
 if(kind==='api'?u.protocol!=='https:':!local)throw Error('远程 API 须用 HTTPS，本机服务请用 localhost 或 127.0.0.1')
 const url=u.href.replace(/\/+$/,'')
 const env=clean(input.env)
 if(env&&!/^LOOM_API_KEY_[A-Z0-9_]+$/.test(env))throw Error('环境变量请使用 LOOM_API_KEY_ 加大写字母、数字或下划线')
 return {id,kind,label:label||model,model,url,env,stream:input.stream!==false,...(kind==='api'?configuredProxy(input):{})}
}
// Only the local machine can bind a long-lived credential to its exact endpoint.
function boundKey(p){
 if(!p.env)return ''
 if(process.env[p.env+'_URL']?.replace(/\/+$/,'')!==p.url)return ''
 return process.env[p.env]||''
}
function auth(core,p,key){
 const secret=key??(p.env?boundKey(p):readCredential(core,p))
 if(p.env&&!secret)throw Error('请核对密钥及对应的 _URL 地址环境变量，重启 DSH 后重试')
 if(p.kind==='api'&&!secret)throw Error('请在模型与连接中重新填写密钥，或指定环境变量')
 return secret?{Authorization:'Bearer '+secret}:{}
}
async function request(core,p,body,signal,key,requestSignal){
 const headers={'Content-Type':'application/json',...auth(core,p,key)}
 const route=resolveProxy(p)
 const deadline=requestSignal||AbortSignal.any([AbortSignal.timeout(body?180000:CONNECT_MS),...(signal?[signal]:[])])
 try{
  const r=await modelFetch(p,p.url+(body?'/chat/completions':'/models'),{
   headers,redirect:'error',method:body?'POST':'GET',body:body&&JSON.stringify(body),
   signal:deadline
  },route)
  if(!r.ok){await r.body?.cancel().catch(()=>{});throw Object.assign(Error('HTTP '+r.status+' · '+({408:'服务端请求超时',504:'上游服务响应超时',413:'输入太长，请减少资料或拆分原文',401:'请检查密钥',403:'没有访问权限',402:'余额不足',404:'地址或模型不存在',429:'额度不足或请求过于频繁'}[r.status]||(r.status>=500?'服务端异常':'服务请求失败'))),{status:r.status,route:route.route})}
  return {response:r,route:route.route}
 }catch(e){
  if(e.message.startsWith('HTTP '))throw e
  throw Error(connectionError(e,signal,deadline,route.route))
 }
}
export async function configure(core,action,a,signal){
 const cfg=settings(core),old=cfg.profiles.find(p=>p.id===a.id)
 if(action==='model.limit'){
  const limit=a.limit
  if(!Number.isInteger(limit)||(limit!==0&&(limit<128||limit>65536)))throw Error('上限须为 128–65536 的整数，或选择自动')
  cfg.limit=limit;write(core,cfg);return {limit}
 }
 if(action==='model.remove'){
  if(!old)throw Error('连接已移除')
  cfg.profiles=cfg.profiles.filter(p=>p!==old)
  forgetCredential(core,old);write(core,cfg);return {}
 }
 if(action==='model.clearKey'){
  if(!old)throw Error('连接已移除')
  if(old.env)throw Error('此密钥由外部环境变量提供，请清除变量并重启 DSH')
  forgetCredential(core,old);return {}
 }
 if(action==='model.gguf'){
  const dir=clean(a.dir),layers=Number(a.layers),context=Number(a.context)
  if(dir&&(!path.isAbsolute(dir)||dir.startsWith('\\\\')||!fs.statSync(dir,{throwIfNoEntry:false})?.isDirectory()))throw Error('请输入 DSH 所在电脑的有效本地目录')
  if(!Number.isInteger(layers)||layers<0||layers>999||!Number.isInteger(context)||context<2048||context>131072)throw Error('层数 0–999，上下文 2048–131072')
  Object.assign(cfg,{dir,layers,context});write(core,cfg);return {}
 }
 if(a.id&&!old)throw Error('配置已失效，请重新添加')
 const p=profile(a,old)
 const keep=old&&old.url===p.url&&old.env===p.env&&old.kind===p.kind
 const inputKey=typeof a.key==='string'?a.key.trim():''
 if(inputKey.length>4096||/[\r\n]/.test(inputKey))throw Error('密钥格式无效')
 const key=p.env?undefined:inputKey||(keep&&!a.clearKey?readCredential(core,old):'')
 if(p.env&&!boundKey(p))throw Error('请设置 '+p.env+' 和 '+p.env+'_URL，地址须与本次配置一致，并重启 DSH')
 if(action==='model.list'){
  const info=await listModels(core,p,signal,key)
  if(!info.listed)throw Error(info.message)
  return {models:info.models,route:info.route}
 }
 if(p.kind==='api'&&!key&&!p.env)throw Error('请填写 API 密钥或指定环境变量')
 if(!p.model&&p.kind!=='codex')throw Error('请填写模型 ID')
 if(inputKey&&!p.env)saveCredential(core,p,key)
 cfg.profiles=cfg.profiles.filter(x=>x!==old).concat(p)
 write(core,cfg)
 if(old&&(old.url!==p.url||old.kind!==p.kind||p.env))forgetCredential(core,old)
 return {id:p.id}
}
export function profiles(core,cfg){
 return cfg.profiles.map(p=>({...p,hasKey:saved(core,p)||!!boundKey(p),credentialMode:p.env?'environment':credentialMode()}))
}
export async function listModels(core,p,signal,key){
 const deadline=AbortSignal.any([AbortSignal.timeout(CONNECT_MS),...(signal?[signal]:[])])
 let result
 try{
  const {response,route}=await request(core,p,null,signal,key,deadline)
  result=route
  const data=await response.json().catch(()=>null)
  if(deadline.aborted)throw Error(signal?.aborted?'已取消':'连接检测超时（8 秒） · '+route)
  if(!Array.isArray(data?.data))return {listed:false,message:'网络已到达，服务未提供兼容的模型列表；可手填模型 ID，生成能力尚未验证',route}
  const models=data.data.map(m=>clean(m.id)).filter(Boolean).slice(0,500)
  return {listed:true,models,route}
 }catch(e){
  if(signal?.aborted)throw Error('已取消')
  if(deadline.aborted)throw Error('连接检测超时（8 秒）'+(result?' · '+result:e.message.startsWith('服务响应超时 · ')?e.message.slice('服务响应超时'.length):''))
  if([404,405,501].includes(e.status))return {listed:false,message:'网络已到达，服务未提供兼容的模型列表（HTTP '+e.status+'）；可手填模型 ID，生成能力尚未验证',route:e.route}
  if([401,403].includes(e.status))throw Error('网络已到达，模型列表认证或权限不足（HTTP '+e.status+'）；请核对密钥及权限，生成能力尚未验证')
  throw e
 }
}
export async function checkRemote(core,id,signal){
 const p=settings(core).profiles.find(p=>p.id===id&&p.kind==='api');if(!p)return null
 const start=Date.now(),info=await listModels(core,p,signal)
 const reply=info.listed?(info.models.includes(p.model)?'连接成功 · 已找到所选模型；未生成文字':'连接成功 · 列表未找到所选模型，请核对 ID；生成能力尚未验证'):info.message
 return {probe:true,model:p.model,reply,route:info.route,listed:info.listed,modelListed:info.listed&&info.models.includes(p.model),ms:Date.now()-start}
}
export async function complete(core,p,opt){
 const messages=[...(opt.system?[{role:'system',content:opt.system}]:[]),...opt.messages.map(m=>({role:m.role,content:typeof m.content==='string'?m.content:m.content.map(t=>t.text||'').join('\n')}))]
 const remote=p.kind==='api'
 const body={model:p.model,messages,stream:p.stream}
 if(!remote)body.max_tokens=opt.maxTokens||3200
 // A long, active remote stream is not a timeout. Still stop a silent endpoint or an aborted UI request.
 const idle=remote?new AbortController():null
 let timer
 const touch=()=>{if(!idle)return;clearTimeout(timer);timer=setTimeout(()=>idle.abort(),180000);timer.unref?.()}
 try{
 touch()
 const requestSignal=idle?AbortSignal.any([idle.signal,...(opt.signal?[opt.signal]:[])]):undefined
 const {response}=await request(core,p,body,opt.signal,undefined,requestSignal)
 touch()
 const res=idle&&response.body?new Response(response.body.pipeThrough(new TransformStream({transform(chunk,sink){touch();sink.enqueue(chunk)}})),{headers:response.headers}):response
 let raw='',model=p.model,truncated=false,usage
 function accept(x){
  if(!x||x.error)throw Error('模型返回错误，请检查模型 ID 与接口兼容性')
  model=x.model||model
  if(x.usage)usage={input:x.usage.prompt_tokens,output:x.usage.completion_tokens}
  if(x.choices?.[0]?.finish_reason==='length')truncated=true
  const choice=x.choices?.[0],text=choice?.delta?.content??choice?.message?.content
  if(typeof text==='string'&&text){raw+=text;opt.onText?.(text,p.label,model)}
 }
 try{
  if(res.headers.get('content-type')?.includes('json')||!p.stream)accept(await res.json())
  else{
   let pending='',done=false
   function line(s){
    if(!s.startsWith('data:'))return
    const data=s.slice(5).trim()
    if(data==='[DONE]')done=true
    else if(data)accept(JSON.parse(data))
   }
   for await(const chunk of res.body.pipeThrough(new TextDecoderStream())){
    const lines=(pending+chunk).split('\n');pending=lines.pop()
    for(const s of lines)line(s)
    if(done)break
   }
   if(pending)line(pending)
   if(!done)throw Error('流式响应中断')
  }
 }catch(e){throw Error(opt.signal?.aborted?'已取消':idle?.signal.aborted?'服务响应超时':'响应中断或格式不兼容，可关闭流式输出后重试')}
 if(truncated)throw Error(remote?'服务端提前结束回复，'+(raw.trim()?'仅收到部分正文':'未收到正文'):'达到单次输出上限，回复未完成。可调高上限或缩短原文')
 if(!raw.trim())throw Error(remote?'服务端未返回正文，请核对所选模型及连接':'模型未返回正文，请确认模型支持对话或调整输出限制')
 return {raw,model,provider:p.label,usage}
 }finally{clearTimeout(timer)}
}
