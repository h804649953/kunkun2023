import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'

const memory=new WeakMap()
const win=process.platform==='win32'
function cache(core){let m=memory.get(core);if(!m){m=new Map();memory.set(core,m)}return m}
const binding=(core,p)=>createHash('sha256').update(JSON.stringify([(win?path.resolve(core.dataDir).toLowerCase():path.resolve(core.dataDir)),p.id,p.kind,p.url])).digest()
const slot=(core,p)=>binding(core,p).toString('hex')
const filename=(core,p)=>path.join(core.dataDir,'.loom-credentials',slot(core,p)+'.dpapi')
export function credentialMode(){return win?'windows-dpapi':'session-only'}
export function saved(core,p){return !p.env&&(cache(core).has(slot(core,p))||win&&fs.existsSync(filename(core,p)))}
function dpapi(core,p,bytes,protect){
 const entropy=binding(core,p).toString('base64')
 // The secret passes over private stdio, never an argument, environment variable or script file.
 const script="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $e=[Convert]::FromBase64String('"+entropy+"'); try {$x=[Security.Cryptography.ProtectedData]::"+(protect?'Protect':'Unprotect')+"($b,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([Convert]::ToBase64String($x))} finally {[Array]::Clear($b,0,$b.Length); if ($x) {[Array]::Clear($x,0,$x.Length)}}"
 const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
 const r=spawnSync(exe,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:bytes.toString('base64'),encoding:'utf8',windowsHide:true,timeout:6000,maxBuffer:65536})
 if(r.status!==0||r.error||!/^[A-Za-z0-9+/=]+$/.test(r.stdout||''))throw Error('Windows 用户凭据加密或解密失败，请在原 Windows 账户中重新保存密钥。未以明文保存。')
 return Buffer.from(r.stdout,'base64')
}
export function readCredential(core,p){
 if(p.env)return ''
 const key=slot(core,p),m=cache(core);if(m.has(key))return m.get(key)
 if(!win||!fs.existsSync(filename(core,p)))return ''
 let clear
 try{clear=dpapi(core,p,fs.readFileSync(filename(core,p)),false);const secret=clear.toString('utf8');m.set(key,secret);return secret}
 finally{clear?.fill(0)}
}
export function saveCredential(core,p,secret){
 if(!secret)return
 if(win){const dest=filename(core,p);fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});const tmp=dest+'.'+randomUUID(),clear=Buffer.from(secret,'utf8');try{const encrypted=dpapi(core,p,clear,true);fs.writeFileSync(tmp,encrypted,{mode:0o600,flag:'wx'});fs.renameSync(tmp,dest)}finally{clear.fill(0);fs.rmSync(tmp,{force:true})}}
 cache(core).set(slot(core,p),secret)
}
export function forgetCredential(core,p){
 if(win)fs.rmSync(filename(core,p),{force:true})
 cache(core).delete(slot(core,p))
}
