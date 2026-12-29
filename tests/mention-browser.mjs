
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
  const source='林澈见到苏婉，林澈叫住林澈。\n林澈独行。\n林澈回头，林澈停住。\n林澈说话。\n林澈再见。\n白雪落下。'
  const content=source+'\n'+'一盏灯。'.repeat(26)
  for(const ch of w.chapters)core.saveChapter({worldId,item:{id:ch.id,expected:ch.updatedAt,content}})
  const current=()=>core.state().worlds[0]
  const shot=async name=>{if(shots)await p.screenshot({path:path.join(shots,'P1.1-复测-'+name+'.png')})}
  const loc=s=>p.locator(s), area=loc('textarea.wl-ch-content'), bar=loc('.mention-bar'), side=loc('.mention-side')
  const button=(l,name)=>l.getByRole('button',{name,exact:true})
  const click=async(l,name)=>button(l,name).click()
  const enter=async()=>{await p.goto(url);await loc('.wl-nav-btn').filter({hasText:'故事工坊'}).click();await area.waitFor()}
  await enter()
  assert.equal(await area.inputValue(),content)
  console.log('Edge',browser.version(),'offline')
  const starts=[...source.matchAll(/林澈/g)].map(m=>m.index)
  const select=async(start,end)=>area.evaluate((el,[a,b])=>{el.focus();el.setSelectionRange(a,b)},[start,end])
  const one=async i=>select(starts[i],starts[i]+2)
  const right=async()=>area.dispatchEvent('contextmenu',{clientX:420,clientY:330,button:2})
  const menu=loc('.mention-menu'), chips=loc('.mention-chip'), box=loc('.mention-coords')
  const sel=async()=>area.evaluate(el=>[el.selectionStart,el.selectionEnd,document.activeElement===el])
  const command=async name=>{await right();await click(menu,name)}
  const apply=async(label='应用')=>{await click(bar,label);await bar.waitFor({state:'hidden'});await p.waitForFunction(()=>document.activeElement?.matches('textarea.wl-ch-content'))}
  const append=async(i,j=i)=>{await select(starts[i],starts[j]+2);await p.keyboard.press('Enter')}
  const stats=()=>bar.getByRole('status').innerText()
  const resize=async width=>{await p.setViewportSize({width,height:900});await p.waitForTimeout(140)
    const widths=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('.mention-bar,.mention-coords,.wl-ch-content')].map(x=>[x.clientWidth,x.scrollWidth]))
    assert.ok(widths.every(([w,s])=>s<=w+2),JSON.stringify(widths));console.log(width,widths)}
  await one(0)
  assert.equal(await menu.count(),0)
  await right();await menu.waitFor();await shot('菜单');await click(menu,'关联人物')
  await click(bar,'全选（本章同称呼）')
  await bar.getByPlaceholder('临时身份',{exact:false}).fill('分身甲')
  assert.match(await stats(),/共 8 处/)
  await apply()
  assert.deepEqual(await sel(),[0,2,true])
  await select(0,source.indexOf('\n'))
  await p.keyboard.press('Control+Alt+l')
  await bar.waitFor()
  await bar.getByLabel('目标人物').selectOption({label:'林澈'})
  assert.match(await stats(),/共 3 处/)
  assert.equal(await chips.count(),0)
  await apply()
  console.log('85 PASS')
  // A future longer name must not be replaced by a known substring.
  await select(0,4);await right();assert.equal(await menu.getByText('新建人物「林澈见到」',{exact:true}).count(),1)
  await p.keyboard.press('Escape')
  await one(5)
  await p.keyboard.press('Control+Alt+u')
  await click(bar,'自定义范围')
  // Use the real mouse over the first two glyphs on line four.
  const xy=await area.evaluate(el=>{
    const b=el.getBoundingClientRect(),cs=getComputedStyle(el)
    return {x:b.x+parseFloat(cs.paddingLeft)+1,y:b.y+parseFloat(cs.paddingTop)+parseFloat(cs.lineHeight)*3.5,dx:parseFloat(cs.fontSize)*2}
  })
  await p.mouse.move(xy.x,xy.y);await p.mouse.down();await p.mouse.move(xy.x+xy.dx,xy.y,{steps:5});await p.mouse.up()
  assert.deepEqual((await sel()).slice(0,2),[starts[6],starts[6]+2])
  await append(7)
  assert.equal(await chips.count(),3)
  assert.match(await chips.first().innerText(),/第3行第2处/)
  await click(box,'重选第2项');await append(2)
  assert.match(await chips.nth(1).innerText(),/第1行第3处/)
  const old=await chips.allTextContents()
  await shot('多选');await resize(1024);await resize(760);await shot('窄屏')
  assert.deepEqual(await chips.allTextContents(),old)
  console.log('86 PASS')
  await chips.nth(1).locator('button').first().click()
  assert.equal(await box.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Backspace',bubbles:true,cancelable:true,isComposing:true}))),true)
  assert.equal(await chips.count(),3)
  await p.keyboard.press('Backspace');assert.equal(await chips.count(),2)
  assert.match(await chips.last().innerText(),/第5行第1处/)
  await p.keyboard.press('Backspace');await p.keyboard.press('Backspace')
  assert.equal(await chips.count(),0);assert.equal(await button(bar,'应用').isDisabled(),true)
  assert.equal(await area.inputValue(),content)
  await click(bar,'取消')
  await resize(1440)
  await area.focus();await p.keyboard.press('Control+End');await p.keyboard.press('Backspace')
  assert.equal(await area.inputValue(),content.slice(0,-1))
  await p.keyboard.type('!')
  console.log('87 keyboard PASS')
  await one(0);await command('取消关联');await click(bar,'自定义范围')
  await append(0,2);await append(6)
  assert.match(await stats(),/共 4 处/)
  await apply()
  await click(loc('.ink-side-tabs'),'资料')
  await side.waitFor()
  assert.equal(await side.getByText('未定',{exact:true}).count(),4)
  await click(side,'撤销上次关联')
  assert.equal(await side.getByText('未定',{exact:true}).count(),0)
  assert.equal(await side.getByText('林澈 · 分身甲',{exact:true}).count(),5)
  console.log('88 PASS')
  await side.locator('.mention-group').filter({has:p.locator('.mention-group-head strong',{hasText:'林澈'})}).locator('details > summary').click()
  const checks=side.getByRole('checkbox',{name:/选择林澈/})
  await checks.first().check();await checks.last().check()
  await click(side,'批量取消关联')
  assert.equal(await chips.count(),2);await apply()
  assert.equal(await side.getByText('未定',{exact:true}).count(),2)
  await p.keyboard.press('Control+z')
  assert.equal(await side.getByText('未定',{exact:true}).count(),0)
  assert.equal(await area.inputValue(),content.slice(0,-1)+'!')
  await side.getByText('关联快捷键',{exact:true}).click()
  await side.getByLabel('关联快捷键',{exact:true}).selectOption('i')
  await one(0);await p.keyboard.press('Control+Alt+i')
  await bar.waitFor();await p.keyboard.press('Escape')
  console.log('sidebar batch, ctrl-z, remap PASS')
  await select(source.indexOf('白雪'),source.indexOf('白雪')+2);await right();await menu.getByText(/^新建人物/).click()
  await apply('建档并关联')
  assert.ok(current().characters.some(c=>c.name==='白雪'))
  await shot('资料')
  const sources=loc('.v-sources')
  await sources.getByRole('button',{name:/调整引用|选择灵感/}).click()
  const first=sources.locator('input[type=checkbox]').first()
  if(!(await first.isChecked()))await first.check()
  await sources.getByRole('button',{name:/下一步/}).click();await click(sources,'继续 / 跳过');await click(sources,'确认并保存')
  await sources.getByText(/^本章灵感/).waitFor()
  assert.ok(current().chapters.every(ch=>ch.content===content&&!ch.mentions?.length))
  assert.equal(await area.inputValue(),content.slice(0,-1)+'!')
  console.log('references do not publish draft PASS')
  await area.focus();await p.keyboard.press('Control+Enter')
  await loc('.wl-ch-save-state.is-saved').waitFor()
  const changed=current().chapters.filter(c=>c.mentions?.length)
  assert.equal(changed.length,1);assert.equal(changed[0].mentions.length,3)
  await enter()
  assert.equal(await area.inputValue(),content.slice(0,-1)+'!')
  if(!(await side.isVisible()))await click(loc('.ink-side-tabs'),'资料')
  await click(side,'扫描本章')
  assert.equal(await side.getByText('林澈 · 分身甲',{exact:true}).count(),5)
  assert.deepEqual(errors,[])
  console.log('save and reload PASS')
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
