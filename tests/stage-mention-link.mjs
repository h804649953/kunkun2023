
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const ed=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'), root=fs.existsSync(path.join(ed,'node_modules/react/umd'))?ed:path.dirname(ed);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'loom-stage-mention-'));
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
const shots=process.env.LOOM_STAGE_SHOTS
try {
  const req=createRequire(import.meta.url)
  const {chromium}=req(process.env.LOOM_PLAYWRIGHT||'playwright-core')
  browser=await chromium.launch({channel:process.env.LOOM_BROWSER||'msedge',headless:true,args:['--disable-background-networking']})
  p=await browser.newPage({viewport:{width:1440,height:900}})
  p.setDefaultTimeout(4500)
  const errors=[]
  p.on('pageerror',err=>errors.push(err.message))
  await p.route('**/*',r=>[url+'/','blob:','data:','about:'].some(prefix=>r.request().url().startsWith(prefix))?r.continue():r.abort())
  const {computeState}=await import(pathToFileURL(target('src/engine.js')))
  const w=core.state().worlds[0],worldId=w.id
  const content='白雪落在窗台。\n沈棠捡起一封信。\n林澈正在等候。\n江衡的名字写在信上。'
  const existing=core.saveCharacter({worldId,item:{name:'林澈',title:'船主',regionId:w.regions[0].id}}).item
  const other=core.saveCharacter({worldId,item:{name:'林澈',title:'医师'}}).item
  for(const ch of w.chapters)core.saveChapter({worldId,item:{id:ch.id,expected:ch.updatedAt,content}})
  const event=core.saveEvent({worldId,item:{title:'渡海',at:1,participantIds:[existing.id],effects:[
    {type:'move',characterId:existing.id,regionId:w.regions[1].id},
    {type:'tag',characterId:existing.id,add:['受伤'],remove:[]}
  ]}}).item
  const current=()=>core.state().worlds.find(x=>x.id===worldId)
  const initial=current()
  assert.equal(event.effects.length,2)
  const assertBoundary=()=>{
    const world=current()
    assert.deepEqual(world.events,initial.events)
    assert.deepEqual(world.relations,initial.relations)
    for(const old of initial.chapters){
      const now=world.chapters.find(c=>c.id===old.id)
      assert.deepEqual(now.characterIds,old.characterIds)
      assert.equal(now.povCharacterId,old.povCharacterId)
      assert.equal(now.regionId,old.regionId)
    }
    const before=computeState(world,0).characters,after=computeState(world,2).characters
    assert.equal(before[existing.id].regionId,w.regions[0].id)
    assert.equal(after[existing.id].regionId,w.regions[1].id)
    assert.ok(after[existing.id].tags.includes('受伤'))
    for(const id of [other.id,...world.characters.filter(c=>!initial.characters.some(i=>i.id===c.id)).map(c=>c.id)]){
      assert.ok(!after[id].tags.includes('受伤'))
      assert.equal(before[id].regionId,after[id].regionId)
    }
  }
  assertBoundary()
  const loc=s=>p.locator(s), area=loc('textarea.wl-ch-content'), bar=loc('.mention-bar'), side=loc('.mention-side')
  const shot=async name=>{
    if(!shots)return
    await p.waitForTimeout(500)
    const file=path.join(shots,'P1.1-联动-'+name+'.png')
    if(fs.existsSync(file))throw Error('请指定空截图目录。')
    await p.screenshot({path:file})
  }
  const button=(l,name)=>l.getByRole('button',{name,exact:typeof name==='string'})
  const click=async(l,name)=>button(l,name).click()
  const nav=async name=>loc('.wl-nav-btn').filter({hasText:name}).click()
  const data=async()=>{
    if(!await side.isVisible())await click(loc('.ink-side-tabs'),'资料')
    await side.waitFor()
    await click(side,'扫描本章')
  }
  const select=async word=>{
    const start=(await area.inputValue()).indexOf(word)
    assert.ok(start>=0)
    await area.evaluate((el,[a,b])=>{el.focus();el.setSelectionRange(a,b)},[start,start+word.length])
  }
  const right=async word=>{
    await select(word)
    await area.dispatchEvent('contextmenu',{clientX:430,clientY:320,button:2})
    await loc('.mention-menu').waitFor()
  }
  const apply=async()=>{
    await bar.locator('button.ink-primary').click()
    await bar.waitFor({state:'hidden'})
    await p.waitForFunction(()=>document.activeElement?.matches('textarea.wl-ch-content'))
  }
  const save=async()=>{
    await area.focus()
    await p.keyboard.press('Control+Enter')
    await loc('.wl-ch-save-state.is-saved').waitFor()
  }
  const currentChapter=()=>current().chapters.find(ch=>ch.mentions?.length)
  const bound=word=>currentChapter().mentions.filter(op=>op.word===word).at(-1)
  const baseline=process.env.LOOM_STAGE_BASELINE==='1'
  const stageLink=name=>button(side,new RegExp('^在舞台查看'+name+'(?: · |$)'))
  const stage=async name=>{
    if(baseline){
      await nav('舞台')
      if(!(await loc('.wl-people-head').isVisible()))await click(p,'人物')
      await loc('.wl-people-side-name').getByText(name,{exact:true}).first().click()
    }else await stageLink(name).click()
    await loc('.wl-people-head .wl-people-name').filter({hasText:name}).waitFor()
  }
  const back=async()=>{
    if(baseline)await nav('故事工坊')
    else await click(p,'返回当前章节')
    await area.waitFor()
  }
  const bindExisting=async(word,id)=>{
    await right(word);await click(loc('.mention-menu'),/^关联人物/)
    const sel=bar.getByLabel('目标人物',{exact:true})
    await sel.waitFor()
    if(word==='林澈'){
      assert.equal(await sel.inputValue(),'','重复姓名不可默认指派')
      assert.ok(await sel.locator('option').filter({hasText:'医师'}).count())
    }
    await sel.selectOption({value:id})
    await apply()
  }
  await p.goto(url);await nav('故事工坊');await area.waitFor()
  assert.equal(await area.inputValue(),content)
  console.log('Edge',browser.version(),'offline, sample world')
  await area.focus();await p.keyboard.press('Control+End');await p.keyboard.type('!')
  await right('沈棠');await click(loc('.mention-menu'),/^新建人物/);await apply()
  const created=current().characters.filter(c=>c.name==='沈棠')
  assert.equal(created.length,1)
  const quickId=created[0].id
  assert.ok(current().chapters.every(ch=>ch.content===content&&!ch.mentions?.length))
  assertBoundary()
  await data()
  const beforeGuard=await area.inputValue()
  assert.equal(beforeGuard,content+'!')
  if(baseline)await nav('舞台')
  else await stageLink('沈棠').click()
  await button(p,'继续编辑').waitFor()
  await shot('未保存保护')
  await click(p,'继续编辑')
  assert.equal(await area.inputValue(),beforeGuard)
  assert.ok(current().chapters.every(ch=>ch.content===content&&!ch.mentions?.length))
  await save()
  assert.equal(bound('沈棠').characterId,quickId)
  const chapterId=currentChapter().id
  assert.equal(currentChapter().content,beforeGuard)
  assertBoundary()
  console.log('quick creation, dirty guard, separate text save PASS')
  if(!baseline){
    // A cancelled guarded jump must not become the target of a later unrelated navigation.
    await nav('舞台')
    await loc('.wl-stage').first().waitFor()
    assert.equal(await button(p,'返回当前章节').count(),0)
    assert.equal(await loc('.wl-people-head .wl-people-name').filter({hasText:'沈棠'}).count(),0)
    await nav('故事工坊')
    await area.waitFor()
    assert.equal(await area.inputValue(),beforeGuard)
    await data()
  }
  await stage('沈棠')
  await shot('舞台')
  await click(p,'编辑角色')
  await p.getByPlaceholder('如：沈潮生',{exact:true}).fill('沈棠秋')
  await p.getByPlaceholder('如：守灯人',{exact:true}).fill('引航员')
  await click(p,'保存修改')
  await loc('.wl-people-name').filter({hasText:'沈棠秋'}).waitFor()
  assert.equal(current().characters.find(c=>c.id===quickId).name,'沈棠秋')
  assert.equal(current().characters.length,initial.characters.length+1)
  await click(p,'新建角色')
  await p.getByPlaceholder('如：沈潮生',{exact:true}).fill('江衡')
  await click(p,'创建角色')
  await loc('.wl-people-side-name').filter({hasText:'江衡'}).waitFor()
  const stageId=current().characters.find(c=>c.name==='江衡').id
  await back()
  assert.equal(await area.inputValue(),beforeGuard)
  assert.equal(currentChapter().id,chapterId)
  await data()
  await side.getByText(/沈棠秋/).first().waitFor()
  assert.equal(bound('沈棠').characterId,quickId)
  await shot('工坊回读')
  await bindExisting('江衡',stageId)
  await bindExisting('林澈',existing.id)
  await save()
  assert.equal(bound('江衡').characterId,stageId)
  assert.equal(bound('林澈').characterId,existing.id)
  assertBoundary()
  if(!baseline){
    await data()
    assert.equal(await stageLink('林澈').count(),1)
    assert.match(await stageLink('林澈').getAttribute('aria-label'),/船主/)
    await stage('林澈')
    assert.match(await loc('.wl-people-head .wl-people-sub').innerText(),/船主/)
    await shot('同名消歧')
    await back()
    assert.equal(await area.inputValue(),beforeGuard)
  }
  console.log('reverse edit, identity preserved, stage creation, duplicate chooser PASS')
  await right('林澈');await click(loc('.mention-menu'),/取消关联|解除关联/);await apply()
  await save()
  assert.equal(bound('林澈').status,'unset')
  assert.equal(bound('林澈').characterId,null)
  assertBoundary()
  await data()
  assert.equal(await stageLink('林澈').count(),0)
  await shot('取消后')
  await p.reload();await nav('故事工坊');await area.waitFor()
  assert.equal(await area.inputValue(),beforeGuard)
  await data()
  await side.getByText(/沈棠秋/).first().waitFor()
  assert.equal(bound('林澈').status,'unset')
  assert.equal(bound('江衡').characterId,stageId)
  assertBoundary()
  assert.deepEqual(errors,[])
  console.log('unlink and reload with unchanged cast, event, position, injury PASS')
} catch(e){
  console.error(await p?.locator('body').innerText().then(x=>x.slice(-720)).catch(()=>''));throw e
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  assert.equal(path.dirname(temp),os.tmpdir())
  assert.ok(path.basename(temp).startsWith('loom-stage-mention-'))
  fs.rmSync(temp,{recursive:true,force:true})
}
