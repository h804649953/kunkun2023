
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const ed=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'), root=fs.existsSync(path.join(ed,'node_modules/react/umd'))?ed:path.dirname(ed);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'loom-p1-browser-'));
const target=name=>path.join(ed,name);const bundle=fs.readFileSync(target('client.js'),'utf8');new Function(bundle);
const {WorldLoomCore}=await import(pathToFileURL(target('src/core.js')));
const {createApiHandler,createAssetHandler}=await import(pathToFileURL(target('src/routes.js')));
if(process.env.LOOM_DEMO_WORLD)fs.copyFileSync(process.env.LOOM_DEMO_WORLD,path.join(temp,'worlds.json'))
const core=new WorldLoomCore({dataDir:temp});core.getLlm=()=>null;
const handle=createApiHandler(core);
const files={'/r.js':path.join(root,'node_modules/react/umd/react.production.min.js'),'/d.js':path.join(root,'node_modules/react-dom/umd/react-dom.production.min.js')};
const server=createServer((req,res)=>{
 if(req.headers.host!==new URL(url).host || (req.method==='POST'&&req.headers.origin!==url)){res.writeHead(403);return res.end()}
 if(req.method==='POST')return handle(req,res);
 if(req.url.includes('/world-loom/asset/'))return createAssetHandler(core)(req,res)
 if(req.url==='/client.js'){res.setHeader('content-type','text/javascript');return res.end(bundle)}
 if(Object.hasOwn(files,req.url)){res.setHeader('content-type','text/javascript');return res.end(fs.readFileSync(files[req.url]))}
 if(req.url!=='/'){res.writeHead(404);return res.end()}
 res.setHeader('content-type','text/html;charset=utf-8');
 res.end('<title>Preview</title><style>body{margin:0}#app{height:100vh;display:flex;flex-direction:column}</style><div id=app></div><script src="/r.js"></script><script src="/d.js"></script><script>window.__ModuleLoader__={load:m=>m.factory(()=>React).apply({effect:f=>f(),slots:{inject:(n,f)=>f(),register:(o,C)=>{if(o.key)ReactDOM.createRoot(document.querySelector("#app")).render(React.createElement(C))}}})}</script><script src="/client.js"></script>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;

let browser, p
const shots=process.env.LOOM_FORECAST_SHOTS
try {
  const req=createRequire(import.meta.url)
  const {chromium}=req(process.env.LOOM_PLAYWRIGHT||path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'))
  browser=await chromium.launch({channel:process.env.LOOM_BROWSER||'msedge',headless:true,args:['--disable-background-networking']})
  p=await browser.newPage({viewport:{width:1440,height:900}})
  p.setDefaultTimeout(4500)
  const errors=[]
  p.on('pageerror',err=>errors.push(err.message))
  await p.route('**/*',r=>[url+'/','blob:','data:','about:'].some(prefix=>r.request().url().startsWith(prefix))?r.continue():r.abort())
  const real=!!process.env.LOOM_FORECAST_MODEL
  if(real)assert.match(process.env.LOOM_FORECAST_MODEL,/^gguf:/)
  p.on('dialog',d=>real ? d.dismiss() : d.accept())
  const incoming=[]
  const requests=[]
  p.on('request',r=>{if(r.method()==='POST'&&r.postDataJSON()?.action==='desk.stream')requests.push(r.postDataJSON().payload)})
  if(!real)core.callLlm=async ({messages,onText})=>{
    incoming.push(messages[0].content[0].text)
    const raw='【试演】灯塔下的信还没有拆开。'+incoming.length
    onText(raw,'local','test')
    return {raw}
  }
  if(!real)core.getLlm=()=>({stream:true})
  const initial=core.state()
  const shot=async name=>{if(shots)await p.screenshot({path:path.join(shots,'推演-'+name+'.png')})}
  const loc=s=>p.locator(s)
  const open=async()=>{
    await p.goto(url)
    await loc('.wl-nav-btn').filter({hasText:'故事工坊'}).click()
    await loc('.forecast-open:visible').first().click()
    await loc('.forecast-pick input').first().waitFor()
  }
  const list=loc('.forecast-history-item')
  const checks=loc('.forecast-pick input[type=checkbox]')
  const start=loc('.forecast-start')
  const note=loc('textarea[aria-label="推演要求"]')
  const answer=loc('.forecast-answer')
  let runs=0
  p.on('response',async r=>{if(r.request().method()==='POST'&&r.request().postDataJSON()?.action==='forecast.save'&&r.ok())runs++})
  await open()
  assert.equal(await checks.count(),initial.worlds.find(w=>w.id===initial.activeWorldId).characters.length)
  if(!await checks.nth(0).isChecked())await checks.nth(0).check()
  if(!await checks.nth(1).isChecked())await checks.nth(1).check()
  if(real)await loc('select[aria-label="推演模型"]').selectOption(process.env.LOOM_FORECAST_MODEL)
  await note.fill(real?'':'   ')
  await shot('人物近况')
  const waitSave=async n=>{
    for(let k=0;k<(real?1800:60)&&runs<n;k++)await p.waitForTimeout(200)
    if(runs<n)console.log((await loc('body').innerText()).slice(-650))
    assert.equal(runs,n)
    await p.waitForTimeout(350)
  }
  await start.click()
  await waitSave(1)
  assert.ok((await answer.innerText()).trim().length>5)
  assert.match(requests[0].prompt,/未另提要求|沿用以上/)
  console.log('empty requirement submitted, response length:',(await answer.innerText()).length)
  await shot('生成结果')
  assert.deepEqual(core.state(),initial)
  if(!real){
    await p.getByRole('button',{name:'返回人物近况',exact:true}).click()
    await checks.nth(1).uncheck()
    await note.fill('只写他如何把信退回。')
    await start.click()
    await waitSave(2)
    assert.match(incoming[1],/只写他如何把信退回/)
    assert.doesNotMatch(incoming[1],/【试演】/)
    assert.deepEqual(core.state(),initial)
  }
  await open()
  await loc('.forecast-history-open').click()
  await list.first().waitFor()
  assert.equal(await list.count(),real?1:2)
  await list.first().click()
  await shot('历史')
  await loc('.forecast-delete:visible').first().click()
  await loc('.wl-modal-sm .wl-btn-danger').click()
  await p.waitForTimeout(500)
  await open()
  await loc('.forecast-history-open').click()
  await p.waitForTimeout(450)
  assert.equal(await list.count(),real?0:1)
  const disk=fs.readdirSync(temp,{recursive:true}).map(f=>path.join(temp,f)).filter(f=>fs.statSync(f).isFile()).map(f=>fs.readFileSync(f,'utf8')).join('')
  assert.doesNotMatch(disk,/只写他如何把信退回|【试演】灯塔下的信还没有拆开。2/)
  assert.deepEqual(core.state(),initial)
  assert.deepEqual(errors,[])
  console.log('forecast browser passed',requests.length)

} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  assert.equal(path.dirname(temp),os.tmpdir())
  assert.ok(path.basename(temp).startsWith('loom-p1-browser-'))
  fs.rmSync(temp,{recursive:true,force:true})
}
