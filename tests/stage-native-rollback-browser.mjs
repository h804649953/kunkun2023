
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const ed=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'), root=path.dirname(ed);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'loom-v6-rollback-'));
const target=name=>path.join(ed,name);
let code=fs.readFileSync(target('scripts/build-client.mjs'),'utf8').split(/\r?\n/).filter(l=>!l.startsWith('import ')&&!l.startsWith('const root = ')&&!l.startsWith('fs.writeFileSync(')&&!l.startsWith('console.log(')).join('\n');
const bundle=new Function('fs','path','root',code+'\nreturn out')(fs,path,ed);
new Function(bundle);
const {WorldLoomCore}=await import(pathToFileURL(target('src/core.js')));
const {createApiHandler}=await import(pathToFileURL(target('src/routes.js')));
const core=new WorldLoomCore({dataDir:temp});core.getLlm=()=>null;
const handle=createApiHandler(core);
const files={'/r.js':path.join(root,'node_modules/react/umd/react.production.min.js'),'/d.js':path.join(root,'node_modules/react-dom/umd/react-dom.production.min.js')};
const server=createServer((req,res)=>{
 if(req.headers.host!==new URL(url).host || (req.method==='POST'&&req.headers.origin!==url)){res.writeHead(403);return res.end()}
 if(req.method==='POST')return handle(req,res);
 if(req.url==='/client.js'){res.setHeader('content-type','text/javascript');return res.end(bundle)}
 if(Object.hasOwn(files,req.url)){res.setHeader('content-type','text/javascript');return res.end(fs.readFileSync(files[req.url]))}
 if(req.url!=='/'){res.writeHead(404);return res.end()}
 res.setHeader('content-type','text/html;charset=utf-8');
 res.end('<title>Preview</title><style>body{margin:0}#app{height:100vh;display:flex;flex-direction:column}</style><div id=app></div><script src="/r.js"></script><script src="/d.js"></script><script>window.__ModuleLoader__={load:m=>m.factory(()=>React).apply({effect:f=>f(),slots:{inject:(n,f)=>f(),register:(o,C)=>{if(o.key)ReactDOM.createRoot(document.querySelector("#app")).render(React.createElement(C))}}})}</script><script src="/client.js"></script>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;
let browser;
try {
 const req=createRequire(pathToFileURL(path.join(root,'package.json')));
 const {chromium}=req('playwright-core');
 browser=await chromium.launch({channel:'msedge',headless:true});
 const p=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log('PAGE_EXCEPTION '+e.message)});p.setDefaultTimeout(12000);
 await p.route('**/*',r=>[url+'/','blob:', 'data:', 'about:'].some(x=>r.request().url().startsWith(x))?r.continue():r.abort());

 const w=core.statePayload().state.worlds[0];
 const wid=w.id, parent=core.saveRegion({worldId:wid,item:{name:'原生测试岬地',kind:'country',x:475,y:335,rx:300,ry:185}}).item;
 const middle=core.saveRegion({worldId:wid,item:{name:'原生测试城池',kind:'city',parentId:parent.id,x:575,y:350,rx:110,ry:70}}).item;
 const place=core.saveRegion({worldId:wid,item:{name:'原生测试书院',kind:'landmark',parentId:middle.id,x:616,y:385,rx:45,ry:25}}).item;
 const layer=core.saveLayer({worldId:wid,item:{name:'地下原生测试层',scopeRegionId:middle.id,color:'#516488'}}).item;
 const below=core.saveRegion({worldId:wid,item:{name:'原生测试地室',kind:'landmark',layerId:layer.id,x:580,y:385,rx:48,ry:32}}).item;
 const ch=core.saveChapter({worldId:wid,item:{id:w.chapters[0].id,expected:w.chapters[0].updatedAt,regionId:place.id,title:'原生地图章节',content:'一章用于核验原地图与写作往返。'}}).item;
 const scene={format:'loom-plan-1',id:'plugin-'+wid,title:'保留不激活的旧场景',nodes:[{name:'场景仅归档',x:450,y:320,kind:'世界',parent:-1}],events:[],links:[],roads:[],library:{chapters:[],book:{ideas:[]}}};
 const saved=await core.handle('map.scene.save',{worldId:wid,expectedRevision:null,scene});
 const original=fs.readFileSync(path.join(temp,'worlds.json'));
 await p.goto(url);
 const nav=(label)=>p.locator('.wl-nav-btn').filter({hasText:label});
 await nav('舞台').click();
 const svg=p.locator('svg.wl-map-svg');
 await svg.waitFor();
 assert.equal(await svg.count(),1);
 assert.equal(await p.locator('iframe').count(),0);
 assert.equal(await p.getByText('场景仅归档',{exact:true}).count(),0);
 const labels=(name)=>p.locator('.wl-region-tree .wl-tree-lead').filter({has:p.getByText(name,{exact:true})});
 for(const [reg,depth] of [[parent,0],[middle,12],[place,24]]){
  assert.equal(await labels(reg.name).evaluate(el=>parseInt(el.style.paddingLeft)),depth);
  const g=svg.locator('[data-wl-region-id="'+reg.id+'"]').first();
  assert(await g.count());
  assert(await g.locator('path').first().count(),'original native shape is not replaced by an image');
 }
 await labels(parent.name).getByRole('button',{name:'折叠子区域'}).click();
 assert.equal(await labels(place.name).count(),0);
 await labels(parent.name).getByRole('button',{name:'展开子区域'}).click();
 await labels(place.name).waitFor();
 const layers=p.getByRole('tablist',{name:'空间层级切换'});
 await layers.getByText(layer.name,{exact:true}).click();
 const svgRegion=(id)=>svg.locator('[data-wl-region-id="'+id+'"]');
 assert(await svgRegion(below.id).count());
 assert.equal(await svgRegion(parent.id).count(),0);
 assert.equal(await svgRegion(middle.id).first().evaluate(el=>+el.style.opacity),.42);
 await layers.getByText('全部层级',{exact:true}).click();
 assert(await svgRegion(place.id).count());
 assert(await svgRegion(below.id).count());
 console.log('PASS original path, three nested regions, collapse/expand and translucent native layer scope');
 await nav('故事工坊').click();
 await p.locator('.wl-nav-chapter').filter({hasText:ch.title}).click();
 await p.getByRole('button',{name:'章节地图',exact:true}).click();
 await svg.waitFor();
 await p.locator('.wl-focus-title').getByText(place.name,{exact:true}).waitFor();
 assert.equal(await p.locator('iframe').count(),0);
 await p.getByRole('button',{name:'返回当前章节',exact:true}).click();
 assert.equal(await p.getByRole('textbox',{name:'章节标题'}).inputValue(),ch.title);
 assert.equal(await p.getByRole('textbox',{name:'章节正文'}).inputValue(),ch.content);
 assert.deepEqual(fs.readFileSync(path.join(temp,'worlds.json')),original);
 assert.deepEqual(core.statePayload().state.worlds[0].stageScene,saved.item);
 assert.deepEqual(errors,[]);
 console.log('PASS chapter round trip focuses its actual region, and full persisted world bytes/old generated stage scene were not touched');
}finally{
 if(browser)await browser.close();
 await new Promise(r=>server.close(r));
 const checked=fs.realpathSync(temp), parent=fs.realpathSync(os.tmpdir());
 if(path.dirname(checked)!==parent||!path.basename(checked).startsWith('loom-v6-rollback-'))throw Error('Unexpected QA path');
 fs.rmSync(checked,{recursive:true,force:true});
}
