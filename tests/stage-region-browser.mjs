
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const ed=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'), root=fs.existsSync(path.join(ed,'node_modules/react/umd'))?ed:path.dirname(ed);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'loom-region-focus-'));
const target=name=>path.join(ed,name);const bundle=fs.readFileSync(target('client.js'),'utf8');new Function(bundle);
const {WorldLoomCore}=await import(pathToFileURL(target('src/core.js')));
const {createApiHandler,createAssetHandler}=await import(pathToFileURL(target('src/routes.js')));
const fixture=process.env.LOOM_INN_JSON
if (fixture) {
  const data=JSON.parse(fs.readFileSync(fixture,'utf8'))
  const inn=data.worlds.find(w=>w.title==='风铃旅馆')
  assert.ok(inn)
  fs.writeFileSync(path.join(temp,'worlds.json'),JSON.stringify({...data,worlds:[inn],activeWorldId:inn.id}))
}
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
const shot=process.env.LOOM_REGION_SHOT
try {
  const req=createRequire(import.meta.url)
  const {chromium}=req(process.env.LOOM_PLAYWRIGHT||path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'))
  browser=await chromium.launch({channel:process.env.LOOM_BROWSER||'msedge',headless:true,args:['--disable-background-networking']})
  p=await browser.newPage({viewport:{width:1440,height:900}})
  p.setDefaultTimeout(4500)
  const errors=[]
  p.on('pageerror',err=>errors.push(err.message))
  await p.route('**/*',r=>[url+'/','blob:','data:','about:'].some(prefix=>r.request().url().startsWith(prefix))?r.continue():r.abort())
  const worldId=fixture ? core.state().activeWorldId : core.createWorld({title:'风铃旅馆'}).worldId
  const getWorld=()=>core.state().worlds.find(w=>w.title==='风铃旅馆')
  const add=(kind,item)=>core['save'+kind]({worldId,item}).item.id
  const region=(name,x,y,parentId=null,layerId='')=>getWorld().regions.find(r=>r.name===name)?.id ||
    add('Region',{name,kind:'landmark',x,y,parentId,layerId,rx:90,ry:55})
  const inn=region('风铃旅馆',500,330),front=region('前厅',330,350,inn)
  const outside=region('旧城钟楼',1100,740), empty=region('旧城门',1300,300)
  const layer=add('Layer',{name:'地窖层',scopeRegionId:inn,color:'#516488'})
  const cellar=region('地窖',480,340,null,layer)
  const owner=getWorld().characters.find(c=>c.name==='老板')?.id || add('Character',{name:'老板',regionId:front})
  const seriesId=getWorld().series[0]?.id || add('Series',{title:'三号房'})
  const chapterId=getWorld().chapters[0]?.id || add('Chapter',{title:'房费',regionId:front,seriesId})
  add('Chapter',{title:'城里的回信',regionId:outside,seriesId,order:1})
  const event=(title,at,regionId,summary,extra={})=>add('Event',{title,at,regionId,summary,...extra})
  event('旅馆开张',12,inn,'老板在门楣上挂起第一串风铃。')
  event('地窖封存',23,cellar,'地下的旧木箱被封了起来。')
  event('钟楼落水',39,outside,'旧城最后的街道淹没了。')
  event('拾剑归来',42,null,'老板赶在潮水上涨前回到前厅。',{effects:[{type:'move',characterId:owner,regionId:front}]})
  event('渡口散场',42,outside,'船只靠岸。',{effects:[{type:'tag',characterId:owner,add:['听过传闻'],remove:[]}]})
  event('旧剑抵房费',42,null,'客人解下腰间的剑，放在柜台上。',{chapterId,seriesId})
  const events=getWorld().events, expected=events.length-2
  await p.goto(url)
  await p.locator('.wl-nav-btn').filter({hasText:'舞台'}).click()
  await p.locator('svg.wl-map-svg').waitFor()
  const focus=async name=>{
    await p.getByLabel('检索舞台内容').fill(name)
    await p.locator('.wl-stage-search-item').filter({has:p.getByText(name,{exact:true})}).first().click()
    await p.locator('.wl-focus-title b').getByText(name,{exact:true}).or(p.locator('.wl-focus-title b').filter({hasText:name})).first().waitFor()
  }
  await focus('风铃旅馆')
  const tl=p.locator('.wl-tl-v3'),scope=p.getByLabel('时间轴地区范围'),cards=tl.locator('.wl-event-card'),target=p.getByLabel('选择时间轴')
  assert.equal(await scope.inputValue(),'area')
  assert.equal(await tl.locator('.wl-tl-tick.is-event').count(),fixture?4:3)
  await tl.getByText('按事件',{exact:true}).click()
  assert.equal(await cards.count(),expected)
  assert.equal(await cards.filter({hasText:'钟楼落水'}).count(),0)
  assert.equal(await cards.filter({hasText:'拾剑归来'}).count(),1)
  assert.equal(await cards.filter({hasText:'地窖封存'}).count(),1)
  await p.locator('.wl-focus-panel').getByText('旧剑抵房费',{exact:true}).click()
  await tl.locator('.wl-event-card.is-active').filter({hasText:'旧剑抵房费'}).waitFor()
  assert.equal(await tl.locator('[draggable=true]').count(),0)
  await p.locator('.wl-stage-side-rich').evaluate(el=>el.scrollTop=0)
  if(fixture&&shot){ await p.waitForTimeout(550);await p.screenshot({path:shot}) }
  await scope.selectOption('all')
  assert.equal(await cards.count(),events.length)
  await tl.locator('.wl-event-card.is-active').filter({hasText:'旧剑抵房费'}).waitFor()
  await scope.selectOption('area')
  await p.getByLabel('筛选事件年份').selectOption('42')
  assert.equal(await cards.count(),2)
  assert.equal(await p.locator('.wl-focus-group').filter({hasText:'事件'}).locator('.wl-focus-item').count(),2)
  await target.selectOption('series:'+seriesId)
  assert.equal(await tl.locator('.wl-tl-tick.is-chapter').count(),1)
  await tl.getByText('按事件',{exact:true}).click()
  assert.equal(await cards.count(),fixture?3:1)
  await target.selectOption('world')
  await focus('旧城门')
  await tl.getByText('按事件',{exact:true}).click()
  await tl.locator('.wl-tl-empty').waitFor()
  assert.equal(await cards.count(),0)
  await p.getByRole('button',{name:'退出聚焦',exact:true}).click()
  assert.equal(await scope.count(),0)
  assert.equal(await cards.count(),events.length)
  assert.deepEqual(getWorld().events,events)
  assert.deepEqual(errors,[])
  console.log('PASS region timeline, year, series, linked chapter, movement target, empty, clear, no event mutation')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  assert.equal(path.dirname(temp),os.tmpdir())
  assert.ok(path.basename(temp).startsWith('loom-region-focus-'))
  fs.rmSync(temp,{recursive:true,force:true})
}
