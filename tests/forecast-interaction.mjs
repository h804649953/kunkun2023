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
try {
  const req=createRequire(import.meta.url)
  const {chromium}=req(process.env.LOOM_PLAYWRIGHT||path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'))
  browser=await chromium.launch({channel:process.env.LOOM_BROWSER||'msedge',headless:true,args:['--disable-background-networking']})
  p=await browser.newPage({viewport:{width:1440,height:900}})
  p.setDefaultTimeout(4500)
  const errors=[]
  p.on('pageerror',err=>errors.push(err.message))
  await p.route('**/*',r=>[url+'/','blob:','data:','about:'].some(prefix=>r.request().url().startsWith(prefix))?r.continue():r.abort())
  // Offline fixtures exercise browser cancellation, failed save, retry, clipboard,
  // local record deletion and protection against late replies.
  const initial = core.state()
  const calls = []
  let scenario = 'offline'
  await p.addInitScript(()=>{
    window.__forecastCopies=[]
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async text=>window.__forecastCopies.push(text)
    }})
  })
  p.on('dialog',d=>d.accept())
  await p.route('**/*',async route=>{
    const req=route.request()
    if(!req.url().startsWith(url+'/')||req.method()!=='POST')return route.fallback()
    const {action,payload}=req.postDataJSON()
    const json=data=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)})
    if(action==='model.catalog')return json({ok:true,host:false,choices:scenario==='offline'?[]:[{id:'gguf:test',label:'本地测试模型'}],profiles:[]})
    if(action==='desk.stream'){
      calls.push(payload)
      if(scenario==='abort')await new Promise(r=>setTimeout(r,600))
      const body=scenario==='fail'?{error:'模拟连接中断'}:{text:'测试推演原文：盐滩上的浪刚刚退去。',done:true,model:'fixture'}
      try{return await route.fulfill({status:200,contentType:'application/x-ndjson',body:JSON.stringify(body)+'\n'})}
      catch(e){if(scenario!=='abort')throw e;return}
    }
    if(action==='forecast.save'&&scenario==='disk')return json({ok:false,error:'模拟空间不足'})
    return route.fallback()
  })
  const loc=s=>p.locator(s)
  const modal=loc('.forecast-modal')
  const click=name=>modal.getByRole('button',{name,exact:true}).click()
  const open=async()=>{
    await p.goto(url)
    await loc('.wl-nav-btn').filter({hasText:'故事工坊'}).click()
    const entry=loc('.ink-manuscript-mode .forecast-open')
    for(const width of [415,760,900,1440]){
      await p.setViewportSize({width,height:800})
      await p.waitForTimeout(180)
      await entry.click({trial:true,timeout:3000})
      const box=await entry.boundingBox()
      assert.ok(box && box.x>=0 && box.x+box.width<=width && box.y<400,'人物入口超出上方工具栏 '+width+JSON.stringify(box))
    }
    await entry.click()
    await loc('.forecast-pick input').first().check()
  }
  const note=loc('textarea[aria-label="推演要求"]')
  const files=()=>fs.readdirSync(temp,{recursive:true}).map(f=>path.join(temp,f)).filter(f=>fs.statSync(f).isFile()).map(f=>fs.readFileSync(f,'utf8')).join('')
  await open()
  await modal.getByText('尚无可用模型',{exact:false}).waitFor()
  assert.ok(await loc('.forecast-start').isDisabled())
  scenario='abort'
  await click('重新读取')
  await note.fill('只推演灯塔值夜人的下一步。')
  await click('开始推演')
  await click('停止推演')
  await p.waitForTimeout(850)
  assert.equal(await loc('.forecast-answer').innerText(),'')
  assert.match(await modal.innerText(),/已停止/)
  assert.doesNotMatch(files(),/测试推演原文|灯塔值夜人/)
  scenario='fail'
  await click('重新推演')
  await modal.getByText(/模拟连接中断/).waitFor()
  assert.doesNotMatch(files(),/灯塔值夜人/)
  scenario='disk'
  await click('重新推演')
  await modal.getByText(/模拟空间不足/).waitFor()
  assert.match(await loc('.forecast-answer').innerText(),/测试推演原文/)
  assert.doesNotMatch(files(),/测试推演原文|灯塔值夜人/)
  scenario='ok'
  await click('重试保存')
  await loc('.forecast-delete').waitFor()
  assert.equal(calls.length,3)
  assert.match(files(),/灯塔值夜人/)
  await click('复制要求');await click('复制结果')
  assert.deepEqual(await p.evaluate(()=>window.__forecastCopies),['只推演灯塔值夜人的下一步。','测试推演原文：盐滩上的浪刚刚退去。'])
  await click('推演历史')
  await loc('.forecast-history-item').first().click()
  await loc('.forecast-delete').click()
  await loc('.wl-modal-sm .wl-btn-ghost').click()
  assert.match(files(),/灯塔值夜人/)
  await loc('.forecast-delete').click()
  await loc('.wl-modal-sm .wl-btn-danger').click()
  await modal.getByText(/还没有保存的推演/).waitFor()
  await click('返回人物近况')
  assert.equal(await note.inputValue(),'')
  assert.doesNotMatch(files(),/测试推演原文|灯塔值夜人/)
  assert.doesNotMatch(await p.evaluate(()=>JSON.stringify(localStorage)),/测试推演原文|灯塔值夜人/)
  assert.deepEqual(core.state(),initial)
  for(const width of [1440,900,760,415]){
    await p.setViewportSize({width,height:800})
    await p.waitForTimeout(120)
    const fits=await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+2)
    assert.ok(fits,'推演面板溢出：'+width)
  }
  assert.deepEqual(errors,[])
  console.log('PASS: no model, stop/late result, stream failure, failed persistence & save-only retry, clipboard stub, deletion/cancel, width and isolated world')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  assert.equal(path.dirname(temp),os.tmpdir())
  assert.ok(path.basename(temp).startsWith('loom-p1-browser-'))
  fs.rmSync(temp,{recursive:true,force:true})
}
