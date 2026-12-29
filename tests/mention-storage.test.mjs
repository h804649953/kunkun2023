import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { WorldLoomCore } from '../src/core.js'
import { registerWorldLoomTools } from '../src/tools.js'
import { migrateWorld } from '../src/migrate.js'

const text = '🌳林澈见到林澈。'
const range = { start:2,end:4,before:'🌳',after:'见到林澈。',paragraphId:'p1',version:'v',other:{preserve:true} }
const ops = id => [
  {mode:'all',word:'林澈',ranges:[],status:'bound',characterId:id,instanceId:'local-A',identityLabel:'PRIVATE-INSTANCE',extra:[1,2]},
  {mode:'custom',word:'林澈',ranges:[range,{start:45,end:47,stale:true}],status:'unset',characterId:null,instanceId:null},
  {mode:'current',word:'林澈',ranges:[{start:6,end:8}],status:'pending',identityLabel:'PRIVATE-UNKNOWN'},
]
function fixture(t) {
  const parent=fs.realpathSync(os.tmpdir())
  const dir=fs.mkdtempSync(path.join(parent,'loom-p1-mentions-'))
  t.after(()=>{
    assert.equal(fs.realpathSync(dir),dir)
    assert.equal(path.dirname(dir),parent)
    assert.ok(path.basename(dir).startsWith('loom-p1-mentions-'))
    fs.rmSync(dir,{recursive:true})
  })
  const open=()=>new WorldLoomCore({dataDir:dir})
  const core=open()
  const before=core.state().worlds[0]
  const worldId=before.id, chapterId=before.chapters[0].id
  const world=()=>core.state().worlds[0]
  const ch=()=>world().chapters[0]
  const save=item=>core.saveChapter({worldId,item:{id:chapterId,expected:ch().updatedAt,...item}}).item
  const actor=core.saveCharacter({worldId,item:{name:'林澈'}}).item
  const mentions=ops(actor.id)
  return {core,dir,open,before,worldId,chapterId,world,ch,save,actor,mentions}
}

test('P1 quick character creation does not publish text; mentions have no world effects', t=>{
  const {before,ch,world,save,mentions}=fixture(t)
  assert.deepEqual(ch(),before.chapters[0])
  const changed=save({content:text,mentions})
  assert.deepEqual(changed.characterIds,before.chapters[0].characterIds)
  assert.deepEqual(world().events,before.events)
  assert.equal(changed.povCharacterId,before.chapters[0].povCharacterId)
  assert.deepEqual(changed.mentions,mentions)
  mentions[0].extra.push(9)
  assert.deepEqual(ch().mentions[0].extra,[1,2])
})

test('P1 metadata edits, history, undo, redo, save slots and disk reopen retain ordered decisions', t=>{
  const {core,open,worldId,ch,save,mentions}=fixture(t)
  save({content:text,mentions})
  save({title:'题目'})
  save({manuscript:{name:'草稿',content:text,mentions}})
  const slot=core.saveCreate({worldId}).save.id
  assert.deepEqual(ch().manuscripts[0].mentions,mentions)
  const replaced=save({content:'另稿',mentions:[]})
  assert.deepEqual(replaced.manuscripts[0].mentions,mentions)
  core.historyUndo()
  assert.deepEqual(ch().mentions,mentions)
  core.historyRedo()
  assert.deepEqual(ch().mentions,[])
  core.saveRestore({saveId:slot})
  assert.deepEqual(open().state().worlds[0].chapters[0].mentions,mentions)
})

test('P1 legacy v1 fields preserved without inventing occurrences, dangling identity becomes pending', t=>{
  const {core,worldId,actor,ch,save,mentions}=fixture(t)
  const legacy=migrateWorld({id:'v1',stories:[{id:'A',content:'old',probe:42}],events:[]},1)
  assert.equal(legacy.chapters[0].legacyStoryFields.probe,42)
  assert.deepEqual(legacy.chapters[0].mentions,[])
  save({content:text,mentions})
  save({manuscript:{content:text,mentions}})
  core.deleteCharacter({worldId,id:actor.id})
  assert.equal(ch().mentions[0].status,'pending')
  assert.equal(ch().manuscripts[0].mentions[0].characterId,null)
  core.historyUndo()
  assert.deepEqual(ch().mentions,mentions)
})

test('P1 invalid input and stale or missing stamps leave disk and undo count unchanged', t=>{
  const {dir,ch,save,core,mentions}=fixture(t)
  const stamp=ch().updatedAt
  save({content:text,mentions})
  const file=path.join(dir,'worlds.json')
  const before=fs.readFileSync(file), n=core.historyState().history.undoCount
  const bad=[null,{},[null],[{...mentions[0],characterId:'ghost'}],[{...mentions[1],ranges:[{start:-1,end:2}]}],
    [{...mentions[0],holds:'bad'}],[{...mentions[2],ranges:[{start:0,end:1}]}],[{...mentions[0],word:'X'.repeat(513)}]]
  for(const value of bad) assert.throws(()=>save({mentions:value}),/关联/)
  for(const expected of [undefined,stamp]) assert.throws(()=>save({mentions:[],expected}),/版本冲突/)
  assert.equal(core.historyState().history.undoCount,n)
  assert.deepEqual(fs.readFileSync(file),before)
})

test('P1 browser export through DSH import_world keeps chapters, protects extensions and private annotations',async t=>{
  const {core,dir,world,save,mentions,chapterId}=fixture(t)
  save({content:text,mentions})
  const tools={}
  registerWorldLoomTools({tools:{register:x=>{tools[x.name]=x;return ()=>{}}}},core)
  const data=world()
  data.chapters[0].extension={foo:'kept'}
  const filePath=path.join(dir,'wrapped.json')
  fs.writeFileSync(filePath,JSON.stringify({format:'world-loom-world',version:2,world:data}))
  const result=await tools.world_loom_write.execute({action:'import_world',filePath})
  const {worldId}=JSON.parse(result.text)
  const imported=core.state().worlds.find(w=>w.id===worldId)
  assert.notEqual(imported.id,data.id)
  assert.equal(imported.chapters.length,data.chapters.length)
  assert.deepEqual(imported.chapters[0].mentions,mentions)
  assert.equal(imported.chapters[0].extension.foo,'kept')
  const full=await tools.world_loom_read.execute({action:'get_world',world:worldId,full:true})
  assert.ok(JSON.parse(full.text).chapters.length)
  assert.doesNotMatch(full.text,/PRIVATE-|mentions/)
  const response=await tools.world_loom_write.execute({action:'save_chapter',world:worldId,item:{id:chapterId,title:'new'}})
  assert.doesNotMatch(response.text,/PRIVATE-|mentions/)
  const reject=await tools.world_loom_write.execute({action:'save_chapter',world:worldId,item:{id:chapterId,mentions:[]}})
  assert.match(reject.text,/故事工坊/)
  let called=false
  core.callLlm=async input=>{called=true;assert.doesNotMatch(JSON.stringify(input),/PRIVATE-|local-A/);return {raw:'ok'}}
  await core.aiChat({worldId,chapterId,message:'probe'})
  assert.ok(called)
})

test('P1 invalid imports are rejected without an empty replacement world',t=>{
  const {core,world}=fixture(t)
  const before=core.state()
  for (const bad of [{},{world:null},{worlds:[world(),world()]},{...world(),schemaVersion:99},
    {...world(),series:[]},{...world(),chapters:[{...world().chapters[0],mentions:[{}]}]}]) {
    assert.throws(()=>core.importWorld({world:bad}))
  }
  assert.deepEqual(core.state(),before)
})

test('P1 stale review and pipeline responses cannot update a newer chapter',async t=>{
  const {core,ch,worldId,chapterId,save}=fixture(t)
  let counter=0
  core._reviewChapterPass=async()=>{
    save({content:'新稿'+(++counter)})
    return {observations:[],summary:'stale',parsed:true}
  }
  for(const op of ['ai.reviewChapter','ai.pipelineChapter']) {
    await assert.rejects(core.handle(op,{worldId,chapterId}),/版本冲突/)
    assert.equal(ch().content,'新稿'+counter)
    assert.notEqual(ch().lastReview?.summary,'stale')
  }
})

test('P1 explicit revision stamps and legacy candidates protect edits and preserve old evidence',async t=>{
  const {core,ch,worldId,chapterId,save,mentions}=fixture(t)
  save({content:text,mentions})
  const opts={worldId,chapterId}
  core._reviewChapterPass=async()=>({observations:[{id:'o',severity:'issue'}],summary:'ok',parsed:true})
  core._reviseChapterPass=async()=>({revisedContent:'校订稿'})
  await core.aiReviewChapter(opts)
  const rev=await core.aiReviseChapter({...opts,observationIds:['o']})
  save({title:'新标题'})
  for(const expected of [rev.expected,undefined]) {
    assert.throws(()=>core.applyChapterRevision({...opts,expected,revisedContent:rev.revisedContent}),/版本冲突/)
  }
  assert.equal(ch().content,text)
  const fresh=await core.aiReviseChapter({...opts,observationIds:['o']})
  core.applyChapterRevision({...opts,...fresh})
  assert.equal(ch().content,'校订稿')
  assert.equal(ch().mentions[1].ranges[0].stale,true)
  assert.deepEqual(ch().manuscripts[0].mentions,mentions)
})

test('P1 duplicate names and colliding aliases cannot pick participants, POV, effects or locations by order',async()=>{
  const {makeNameResolver,normalizeGeneration}=await import('../src/prompts.js')
  const a={id:'a',name:'林澈',alias:'云客'},b={id:'b',name:'林 澈',alias:'小林'},c={id:'c',name:'云客',aliases:['云客','清风']}
  const input={chapters:[{characters:['林澈'],pov:'林澈',region:'酒馆',events:[
    {participants:['云客'],effects:[{type:'life',character:'林澈',status:'dead'}]}
  ]}]}
  for(const characters of [[a,b,c],[c,b,a]]) {
    const w={characters,regions:[{id:'X',name:'酒馆'},{id:'Y',name:'酒馆'}]}
    const resolver=makeNameResolver(w)
    assert.equal(resolver.char('小林'),'b')
    assert.equal(resolver.char('清风'),'c')
    assert.equal(resolver.char('云客'),null)
    const generated=normalizeGeneration(w,'story',JSON.stringify(input))
    const ch=generated.draft.chapters[0]
    assert.equal(ch.povCharacterId,null)
    assert.equal(ch.regionId,null)
    assert.deepEqual(ch.characterIds,[])
    assert.deepEqual(ch.events[0].effects,[])
    assert.deepEqual(ch.events[0].participantIds,[])
    assert.deepEqual(generated.unresolved.sort(),['角色「林澈」','角色「云客」','区域「酒馆」'].sort())
  }
})

test('P1 masked identities stay local across tool, chat, generation, review and revision requests; explicit author wording survives',async t=>{
  const {core,worldId,actor,world,chapterId,save,mentions}=fixture(t)
  const prompts=await import('../src/prompts.js')
  const alias='SecretAlias'
  core.saveCharacter({worldId,item:{id:actor.id,alias}})
  save({content:text,characterIds:[actor.id],mentions})
  const data=world(),ch=data.chapters[0]
  assert.equal(prompts.makeNameResolver(data).char(alias),actor.id)
  const privateFields=/PRIVATE-|local-A|SecretAlias/
  for(const request of [prompts.buildGenerationPrompt(data),prompts.buildChapterReviewPrompt(data,ch),
    prompts.buildChapterRevisionPrompt(data,ch,[]),prompts.buildChapterBriefPrompt(data,ch)]) {
    assert.doesNotMatch(JSON.stringify(request),privateFields)
  }
  let called=false
  core.callLlm=async input=>{
    called=true
    assert.doesNotMatch(input.system,privateFields)
    assert.match(JSON.stringify(input.messages),/SecretAlias/)
    return {raw:'ok'}
  }
  await core.aiChat({worldId,chapterId,message:'请沿用我的称呼 SecretAlias'})
  assert.ok(called)
  const tools={}
  registerWorldLoomTools({tools:{register:x=>{tools[x.name]=x;return ()=>{}}}},core)
  for(const req of [{action:'get_world',full:true},{action:'get_world'},{action:'export_markdown'}]) {
    const res=await tools.world_loom_read.execute({...req,world:worldId})
    assert.match(res.text,/林澈/)
    assert.doesNotMatch(res.text,privateFields)
  }
  assert.match(core.exportMarkdown({worldId}).markdown,/SecretAlias/)
  assert.equal(world().characters.find(c=>c.id===actor.id).alias,alias)
})
