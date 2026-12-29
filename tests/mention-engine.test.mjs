import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const code = readFileSync(new URL('../client-src/07-mention-engine.js',import.meta.url),'utf8')
const {apply,scan,undo,coord,hits,rebase} = Function(code + '\nreturn {apply:loomMentionApply,scan:loomMentionScan,undo:loomMentionUndo,coord:loomMentionCoordinate,hits:loomMentionOccurrences,rebase:loomMentionRebase}')()
const word='林澈', text='林澈见到林澈，苏婉叫住林澈和林澈。'
const people=[{id:'L',name:word,alias:'小林'},{id:'S',name:'苏婉'}]
const pos=hits(text,word)
const ranges={
  current:[{start:pos[0].start,end:pos[2].end}],
  custom:[pos[1],pos[3]],all:[]
}
const ids=(ops,t=text)=>scan(t,people,ops).filter(h=>h.word===word).map(h=>h.instanceId ?? h.status)
const bind=(ops,mode,id,r=ranges[mode],t=text)=>apply(ops,{text:t,word,mode,ranges:r,characterId:'L',instanceId:id,status:id?'bound':'unset'})
const affected={current:[0,1,2],custom:[1,3],all:[0,1,2,3]}
for (const a of Object.keys(ranges)) for(const b of Object.keys(ranges)){
 test('77/79 '+a+' → '+b+' override, unset, reload, rebind, undo',()=>{
   const before=bind([],a,'A')
   for (const next of ['B',null]){
     const after=JSON.parse(JSON.stringify(bind(before,b,next)))
     assert.deepEqual(ids(after),pos.map((_,i)=>affected[b].includes(i)?next||'unset':affected[a].includes(i)?'A':'candidate'))
     assert.deepEqual(undo(after),before)
     assert.deepEqual(ids(bind(after,'all','C')),Array(4).fill('C'))
   }
 })
}
test('78/85 single continuous range, no stolen names or mutation',()=>{
 const ops=bind(bind(bind([],'all','A'),'current','base'),'current','B',[pos[1]])
 assert.deepEqual(ids(ops),['base','B','base','A'])
 const copy=structuredClone(ops)
 assert.deepEqual(undo(bind(ops,'all','C')),copy)
 assert.deepEqual(ops,copy)
 assert.equal(scan(text,people,ops).find(x=>x.word==='苏婉').status,'candidate')
})
test('80/88 partial overlaps, gaps, empty ranges, cancellation',()=>{
 const base=bind(bind([],'current','A'),'current','B',[{start:pos[1].start,end:pos[3].end}])
 assert.deepEqual(ids(base),['A','B','B','B'])
 const next=bind(base,'custom',null,[{start:0,end:pos[1].end},pos[0],pos[3],pos[3]])
 assert.deepEqual(ids(next),['unset','unset','B','unset'])
 assert.equal(next.at(-1).ranges.length,3)
 assert.equal(bind(base,'custom','B',[]),base)
 assert.equal(bind(base,'custom','B',[{start:1,end:2}]),base)
 assert.deepEqual(undo(next),base)
})
test('81 anchored insertion, copy outside, unique paragraph move and deletion',()=>{
 const t='前言\n林澈在家。\n林澈出门。'
 const ops=bind([],'current','B',[{start:3,end:8}],t)
 for(const [after,expected] of [
   ['序文\n'+t,['B','candidate']],
   [t.replace('在家','在家，林澈'),['B','B','candidate']],
   [t+'\n林澈在家。',['B','candidate','candidate']],
   ['前言\n林澈出门。\n林澈在家。',['candidate','B']]
 ]) assert.deepEqual(ids(rebase(ops,t,after),after),expected)
 const stale=rebase(ops,t,'前言\n林澈出门。')
 assert.equal(stale[0].ranges[0].stale,true)
 assert.deepEqual(ids(stale,'前言\n林澈出门。'),['candidate'])
 assert.deepEqual(ids([],t),['candidate','candidate'])
})
test('82 same paragraph, new mention pauses inheritance, explicit override wins',()=>{
 const both=bind(bind([],'all','A'),'current','B',[pos[1]])
 const more=text+'林澈！'
 const after=rebase(both,text,more)
 assert.deepEqual(ids(after,more),['A','B','A','A','pending'])
 assert.deepEqual(ids(bind(after,'all','C',[],more),more),Array(5).fill('C'))
 const singles=bind(bind([],'current','A',[pos[0]]),'current','B',[pos[1]])
 assert.deepEqual(ids(singles),['A','B','pending','pending'])
})
test('83 no world mutation, deleted targets wait for review, pending has no actor',()=>{
 const old=structuredClone(people)
 const ops=bind([],'all','A')
 assert.equal(scan(text,[],ops)[0].status,'pending')
 const pending=apply(ops,{text,word,status:'pending',mode:'all',identityLabel:'蒙面人'})
 const h=scan(text,people,pending)[0]
 assert.deepEqual([h.status,h.identityLabel,h.characterId],['pending','蒙面人',null])
 assert.deepEqual(people,old)
})
test('86–87 UTF-16 offsets and logical line coordinates; token deletion stays in UI',()=>{
 const t='💡\r\n前言\n林澈、林澈\n\n林澈'
 const p=hits(t,word)
 assert.equal(coord(t,word,p[1]),'第3行第2处')
 assert.equal(coord(t,word,{start:p[1].start,end:t.length}),'第3行第2处 – 第5行第1处')
 assert.equal(coord(t,word,{start:0,end:1}),'')
})
test('known names and aliases never auto-bind, ambiguous duplicates retain both candidates',()=>{
 const rows=scan('小林 林澈',[...people,{id:'X',name:'林澈'}],[])
 assert.deepEqual(rows.map(r=>[r.status,r.characterId]),[['candidate',null],['ambiguous',null]])
 assert.deepEqual(rows[1].candidateIds,['L','X'])
})

test('81 identical prefix must follow its own paragraph through a swap or deletion',()=>{
 const t='林澈推门。\n林澈转身。'
 const op=bind([],'current','B',[{start:0,end:2}],t)
 const moved='林澈转身。\n林澈推门。'
 assert.deepEqual(ids(rebase(op,t,moved),moved),['candidate','B'])
 const removed='林澈转身。'
 assert.equal(rebase(op,t,removed)[0].ranges[0].stale,true)
})

test('81/82 moving a mixed-instance paragraph retains inherited and explicit names',()=>{
 const body='林澈看见林澈，随后林澈走来。'
 const before='序言。\n'+body+'\n尾声。'
 const after=body+'\n尾声。\n序言。'
 const ops=bind(bind([],'all','A',[],before),'current','B',[hits(before,word)[1]],before)
 const moved=rebase(ops,before,after)
 assert.deepEqual(ids(moved,after),['A','B','A'])
 const changed=after.replace('走来。','走来。林澈回头。')
 assert.deepEqual(ids(rebase(moved,after,changed),changed),['A','B','A','pending'])
 const unset=bind(ops,'current',null,[hits(before,word)[2]],before)
 assert.deepEqual(ids(rebase(unset,before,after),after),['A','B','unset'])
})

test('81 deleting a repeated paragraph keeps indistinguishable local anchors for review',()=>{
 const line='林澈开门。', before=line+'\n'+line
 for(const pos of hits(before,word)) {
   const original=bind([],'current','B',[pos],before)
   const changed=rebase(original,before,line)
   assert.equal(changed[0].ranges[0].stale,true)
   assert.deepEqual(ids(changed,line),['candidate'])
   assert.deepEqual(ids(rebase(original,before,'前言\n'+before),'前言\n'+before),ids(original,before))
 }
})

test('isolated chapter.save → reopen → edit → stale rejection → undo → reopen', async()=>{
 const {WorldLoomCore}=await import('../src/core.js')
 const {mkdtempSync,rmSync}=await import('node:fs')
 const {join}=await import('node:path')
 const {tmpdir}=await import('node:os')
 const draftFromChapter=Function(readFileSync(new URL('../client-src/07-stories.js',import.meta.url),'utf8').split('function wordCount')[0]+'\nreturn draftFromChapter')()
 const dir=mkdtempSync(join(tmpdir(),'loom-p1-mention-check-'))
 const open=()=>new WorldLoomCore({dataDir:dir})
 try {
   let core=open()
   const {worldId}=core.createWorld({title:'P1合成章'})
   const characterId=core.saveCharacter({worldId,item:{name:word}}).item.id
   const seriesId=core.saveSeries({worldId,item:{title:'测试系列'}}).item.id
   const {id}=core.saveChapter({worldId,item:{title:'测试章节',seriesId,content:text}}).item
   const read=()=>core.state().worlds.find(w=>w.id===worldId).chapters.find(c=>c.id===id)
   const save=async (content,mentions,expected=read().updatedAt)=>core.handle('chapter.save',{worldId,item:{id,content,mentions,expected}})
   const rows=()=>{ const d=draftFromChapter(read());return scan(d.content,[{id:characterId,name:word}],d.mentions).map(h=>h.instanceId||h.status) }
   const all=apply([],{text,word,mode:'all',characterId,instanceId:'A',status:'bound'})
   const local=apply(all,{text,word,mode:'custom',ranges:[pos[0],pos[0],pos[2]],status:'unset'})
   assert.equal(local.at(-1).ranges.length,2)
   await save(text,local)
   core=open()
   assert.deepEqual(rows(),['unset','A','unset','A'])
   const old=read()
   const changed='序言。\n'+text+'\n林澈离开。'
   const moved=rebase(old.mentions,text,changed)
   await save(changed,moved)
   await assert.rejects(save(text,local,old.updatedAt),/冲突|过期|变更/)
   core=open()
   assert.deepEqual(rows(),['unset','A','unset','A','A'])
   assert.deepEqual(read().characterIds,[])
   await save(changed,undo(read().mentions))
   assert.deepEqual(rows(),Array(5).fill('A'))
   core.historyUndo()
   core=open()
   assert.deepEqual(rows(),['unset','A','unset','A','A'])
   assert.equal(read().content,changed)
   assert.deepEqual(core.state().worlds.find(w=>w.id===worldId).events,[])
 } finally { rmSync(dir,{recursive:true,force:true}) }
})
