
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
const shots=process.env.LOOM_P1_SHOTS
try {
  const req=createRequire(import.meta.url)
  const {chromium}=req(process.env.LOOM_PLAYWRIGHT||'playwright-core')
  browser=await chromium.launch({channel:process.env.LOOM_BROWSER||'msedge',headless:true,args:['--disable-background-networking']})
  p=await browser.newPage({viewport:{width:1440,height:900}})
  p.setDefaultTimeout(4500)
  const errors=[]
  p.on('pageerror',err=>errors.push(err.message))
  await p.route('**/*',r=>[url+'/','blob:','data:','about:'].some(prefix=>r.request().url().startsWith(prefix))?r.continue():r.abort())
  const w=core.state().worlds[0], worldId=w.id
  for(const name of ['林澈','苏婉'])core.saveCharacter({worldId,item:{name}})
  const content='盐汐港的灯在黄昏时一盏盏亮起来。\n\n沈潮生把信纸铺在窗台上。海风一吹，纸角又卷了回去。\n\n「你还记得那天的潮声吗？」陆晚汐问。\n\n他侧过耳朵。窗外，有人正沿着空街走来。'
  for(const ch of w.chapters)core.saveChapter({worldId,item:{id:ch.id,expected:ch.updatedAt,content}})
  const shot=async name=>{if(shots)await p.screenshot({path:path.join(shots,'P1.1-'+name+'.png')})}
  const loc=s=>p.locator(s), area=loc('textarea.wl-ch-content'), top=loc('.ink-assistant-top'), tabs=top.locator('.ink-side-tabs')
  const button=(l,name)=>l.getByRole('button',{name,exact:true})
  const click=(l,name)=>button(l,name).click()
  const verifyLayout=async width=>{
    await p.setViewportSize({width,height:900});await p.waitForTimeout(150)
    if(width<900&&!await top.isVisible())await click(loc('.ink-manuscript-footer'),'资料')
    await top.waitFor()
    const dims=await top.evaluate(t=>{
      const rect=el=>el.getBoundingClientRect()
      const buttons=[...t.querySelectorAll('.ink-side-tabs button, .ink-gallery-tool')]
      const parent=rect(t)
      return {width:t.clientWidth,overflow:t.scrollWidth-t.clientWidth,page:document.documentElement.scrollWidth-innerWidth,
        boxes:buttons.map(x=>[x.innerText,rect(x).height,rect(x).top-parent.top,rect(x).right-parent.right,x.scrollWidth-x.clientWidth])}
    })
    console.log(width,dims)
    assert.deepEqual(dims.boxes.map(x=>x[0]),['共创','资料','版本','图片库'])
    assert.ok(dims.boxes.every(([_,h,y,z,o])=>Math.abs(h-36)<=1&&Math.abs(y-dims.boxes[0][2])<=1&&z<=0&&o<=1))
    assert.ok(dims.overflow<=1&&dims.page<=1)
    for(const t of ['共创','版本','资料']){
      await click(tabs,t)
      assert.equal(await tabs.locator('[aria-pressed=true]').innerText(),t)
      assert.deepEqual(await tabs.locator('button').allTextContents(),['共创','资料','版本'])
    }
    const before=await top.boundingBox()
    const info=loc('.ink-sidebar-document-scroll')
    await info.evaluate(el=>el.scrollTop=el.scrollHeight)
    assert.deepEqual(await top.boundingBox(),before)
    await info.evaluate(el=>el.scrollTop=0)
    assert.equal(await loc('.mention-hotkeys').evaluate(el=>el.open),false)
  }
  await p.goto(url);await loc('.wl-nav-btn').filter({hasText:'故事工坊'}).click();await area.waitFor()
  await verifyLayout(1440)
  await shot('工坊')
  await click(top,'图片库')
  await p.getByText('本机工程共享素材',{exact:false}).waitFor()
  await p.keyboard.press('Escape')
  await p.getByText('本机工程共享素材',{exact:false}).waitFor({state:'hidden'})
  assert.equal(await tabs.locator('[aria-pressed=true]').innerText(),'资料')
  const extra=loc('.ink-chapter-extra')
  await extra.locator('summary').focus()
  await p.keyboard.press('Enter')
  assert.ok(await extra.locator('.ink-toggle-close').isVisible())
  assert.ok(await extra.locator('.wl-ch-summary-input').isVisible())
  await p.keyboard.press('Space')
  assert.ok(await extra.locator('.ink-toggle-open').isVisible())
  const checkPaper=async()=>{
    await area.focus();await p.keyboard.press('Control+End');await p.keyboard.type('a')
    const clean=await area.evaluate(el=>{const s=getComputedStyle(el);return [s.resize,s.outlineStyle,s.borderBottomWidth,s.boxShadow]})
    assert.deepEqual(clean,['none','none','0px','none'])
    await p.keyboard.press('Backspace')
    assert.equal(await area.inputValue(),content)
  }
  await checkPaper()
  await click(loc('.mention-side'),'扫描本章')
  assert.ok(await loc('.mention-group').count()>=2)
  assert.equal(await loc('.mention-group details[open]').count(),0)
  await shot('资料分组')
  await verifyLayout(1024)
  await shot('工坊1024')
  await verifyLayout(900)
  await verifyLayout(760)
  await shot('工坊760')
  await click(top,'收起')
  await verifyLayout(1440)
  await click(loc('.ink-manuscript-mode'),'写独立草稿')
  await p.getByLabel('章节草稿',{exact:true}).waitFor()
  await checkPaper()
  assert.equal(await tabs.locator('[aria-pressed=true]').innerText(),'版本')
  await shot('草稿')
  await p.emulateMedia({forcedColors:'active'})
  assert.equal(await area.evaluate(el=>getComputedStyle(el).outlineStyle),'solid')
  await p.emulateMedia({forcedColors:'none'})
  assert.ok(core.state().worlds[0].chapters.every(c=>c.content===content))
  assert.deepEqual(errors,[])
  console.log('Navigation, layout, details, gallery, paper and draft focus PASS')
} catch(e){
  console.error(await p?.locator('body').innerText().then(x=>x.slice(-720)).catch(()=>''));throw e
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  assert.equal(path.dirname(temp),os.tmpdir())
  assert.ok(path.basename(temp).startsWith('loom-p1-browser-'))
  fs.rmSync(temp,{recursive:true,force:true})
}
