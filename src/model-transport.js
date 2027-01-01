import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import {Readable} from 'node:stream'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
export const CONNECT_MS=8000

// Never persist authentication embedded in a proxy URL, nor expose the inherited proxy address.
function proxyURL(value,manual=false){
 let p
 try{p=new URL(value.includes('://')?value:'http://'+value)}catch{throw Error('代理地址格式无效；请填写 HTTP/HTTPS 代理，例如 http://127.0.0.1:7897')}
 if(!['http:','https:'].includes(p.protocol)||p.pathname!=='/'||p.search||p.hash||manual&&(p.username||p.password||!['127.0.0.1','localhost','[::1]'].includes(p.hostname)))throw Error('请使用无认证的本机 HTTP/HTTPS 代理地址；SOCKS 和 PAC 不适用于手填模式')
 return p
}
export function configuredProxy(input){
 const mode=input.proxyMode||'auto'
 if(!['auto','direct','manual'].includes(mode))throw Error('请选择代理方式')
 return mode==='manual'?{proxyMode:mode,proxyAddress:proxyURL(String(input.proxyAddress||''),true).origin}:{proxyMode:mode}
}
const envValue=k=>process.env[k.toLowerCase()]||process.env[k]||''
function exempt(url){
 const hostname=url.hostname.toLowerCase(),port=url.port||'443'
 return envValue('NO_PROXY').split(',').some(raw=>{
  const x=raw.trim().toLowerCase();if(!x)return false;if(x==='*')return true
  const m=x.match(/^(.*):(\d+)$/);if(m&&m[2]!==port)return false
  const host=(m?m[1]:x).replace(/^\*?\./,'')
  return hostname===host||hostname.endsWith('.'+host)
 })
}
function systemProxy(){
 if(process.platform!=='win32')return {}
 try{const reg=path.join(process.env.SystemRoot||'C:\\Windows','System32','reg.exe')
  const x=execFileSync(reg,['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],{encoding:'utf8',windowsHide:true,timeout:800,maxBuffer:32768,stdio:['ignore','pipe','ignore']})
  const pick=k=>x.match(new RegExp('^\\s*'+k+'\\s+REG_\\w+\\s+(.*)$','mi'))?.[1]?.trim()||''
  const on=Number(pick('ProxyEnable'))===1,server=pick('ProxyServer'),pac=!!pick('AutoConfigURL')
  if(on&&server){const parts=server.split(';');return {address:server.includes('=')?(parts.find(x=>x.toLowerCase().startsWith('https='))||'').slice(6):server,bypass:pick('ProxyOverride'),pac}}
  return {pac}
 }catch{return {}}
}
function systemExempt(url,list){return (list||'').split(';').some(s=>{s=s.trim().toLowerCase();if(!s)return false;if(s==='<local>')return !url.hostname.includes('.');const esc=s.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*');return new RegExp('^'+esc+'$','i').test(url.hostname)})}
export function resolveProxy(p){
 if(p.kind!=='api')return {route:'本机直连',direct:true}
 if(p.proxyMode==='direct')return {route:'直连（可经 TUN）',direct:true}
 if(p.proxyMode==='manual')return {route:'手填本机代理',url:proxyURL(p.proxyAddress,true)}
 const url=new URL(p.url),env=envValue('HTTPS_PROXY')||envValue('ALL_PROXY')||envValue('HTTP_PROXY')
 if(env)return exempt(url)?{route:'直连（NO_PROXY）'}:{route:'环境变量代理',url:proxyURL(env)}
 const sys=systemProxy()
 if(sys.address)return systemExempt(url,sys.bypass)?{route:'直连（系统代理排除）'}:{route:'Windows 系统代理',url:proxyURL(sys.address)}
 if(sys.pac)throw Error('Windows 配置了自动代理脚本（PAC），请手填代理软件的 HTTP 端口，或使用 TUN/直连')
 return {route:'直连（未检测到显式代理，可能经 TUN）'}
}
function hostname(url){return url.hostname.replace(/^\[|\]$/g,'')}
function codeError(code){return Object.assign(new Error(code),{code})}
export function connectionError(e,signal,deadline,route=''){
 if(signal?.aborted)return '已取消'
 if(deadline?.aborted||e.name==='TimeoutError')return '服务响应超时'+(route?' · '+route:'')
 const code=e.cause?.code||e.code||''
 if(code==='PROXY_407')return '代理要求认证，请核对代理设置'
 if(/^PROXY_/.test(code))return '代理未能建立 HTTPS 通道，请检查端口、代理节点及访问规则'
 if(/ENOTFOUND|EAI_AGAIN/.test(code))return 'DNS 解析失败'+(route?' · '+route:'')
 if(/CERT|SSL|TLS|EPROTO|SELF_SIGNED/.test(code))return 'TLS 证书或加密连接验证失败，请检查代理和系统证书'
 if(/REFUSED/.test(code))return route.includes('代理')?'无法连接代理端口，请确认代理已启动并填写正确 HTTP 端口':'目标服务拒绝连接'
 if(/TIMEOUT|ETIMEDOUT/.test(code))return '网络连接超时'+(route?' · '+route:'')
 return '连接失败，请检查服务、地址和网络'+(route?' · '+route:'')
}
// CONNECT establishes a TLS tunnel; the API key and request body never appear in the CONNECT request.
// OS TLS verification remains enabled.  Requests are not redirected to other origins.
function nativeRequest(url, options, proxy){
 return new Promise((resolve,reject)=>{
  const target=new URL(url),isHttps=target.protocol==='https:'
  let agent=false
  if(proxy){
   if(!isHttps)return reject(codeError('PROXY_PROTOCOL'))
   agent=new https.Agent({keepAlive:false})
   agent.createConnection=(_opts,callback)=>{
    let finished=false;const cb=(err,socket)=>{if(finished)return;finished=true;callback(err,socket)}
    const authority=target.hostname+':'+(target.port||443)
    const headers={Host:authority}
    if(proxy.username||proxy.password)headers['Proxy-Authorization']='Basic '+Buffer.from(decodeURIComponent(proxy.username)+':'+decodeURIComponent(proxy.password)).toString('base64')
    const transport=proxy.protocol==='https:'?https:http
    const req=transport.request({hostname:hostname(proxy),port:proxy.port||(proxy.protocol==='https:'?443:80),method:'CONNECT',path:authority,headers,signal:options.signal,agent:false})
    req.once('error',e=>cb(e))
    req.once('connect',(r,socket,head)=>{
     if(r.statusCode!==200){socket.destroy();cb(codeError(r.statusCode===407?'PROXY_407':'PROXY_CONNECT'));return}
     if(head.length)socket.unshift(head)
     const secured=tls.connect({socket,servername:hostname(target),rejectUnauthorized:true})
     const abort=()=>secured.destroy(options.signal?.reason||codeError('ABORT'))
     if(options.signal?.aborted)abort()
     else options.signal?.addEventListener('abort',abort,{once:true})
     secured.once('close',()=>options.signal?.removeEventListener('abort',abort))
     const failed=e=>cb(e);secured.once('error',failed);secured.once('secureConnect',()=>{secured.removeListener('error',failed);cb(null,secured)})
    })
    req.end()
   }
  }
  const req=(isHttps?https:http).request(target,{method:options.method,headers:options.headers,signal:options.signal,agent},r=>{
   r.once('close',()=>{if(agent)agent.destroy()})
   const hasBody=![204,205,304].includes(r.statusCode)
   if(!hasBody)r.resume()
   resolve(new Response(hasBody?Readable.toWeb(r):null,{status:r.statusCode,headers:r.headers}))
  })
  req.once('error',e=>{if(agent)agent.destroy();reject(e)})
  if(options.body)req.write(options.body)
  req.end()
 })
}
export async function modelFetch(p,url,options,route){
 if(p.kind==='api'&&(route.url||route.direct))return nativeRequest(url,options,route.url)
 return fetch(url,options)
}
