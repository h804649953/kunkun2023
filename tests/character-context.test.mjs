import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createSampleWorld} from '../src/sample.js'

const src = ['00-util','05-stage-map','07-mention-engine','06b-character-context']
  .map(f=>readFileSync(new URL('../client-src/'+f+'.js',import.meta.url),'utf8')).join('\n')
const {lookup,query,text,bind,clock} = Function('React',src+'\nreturn {lookup:getCharacterContext,query:createCharacterContextQuery,text:characterForecastContext,bind:loomMentionApply,clock:characterChapterTime}')({createContext(){}})
const hero='char-heng', night='chp-night', echo='chp-echo'
const sample = (w,ch,id=hero,limit=5)=>lookup(w,{chapterId:ch,characterId:id,limit})

test('工坊以章节为界推演，舞台选择同章得到相同人物状态',()=>{
  const w=createSampleWorld(), old=JSON.stringify(w)
  const before=sample(w,night)
  assert.equal(before.life,'已故')
  assert.equal(before.age,12)
  assert.equal(before.location,'潮汐灯塔')
  assert.ok(before.tags.includes('坠潮者'))
  assert.match(text(before),/沉灯事故/)
  assert.doesNotMatch(text(before),/归潮者|停灯决议|回声集/)
  const after=lookup(w,{chapterId:echo,characterId:hero,t:5})
  assert.deepEqual(after,sample(w,echo))
  assert.equal(after.life,'在世')
  assert.equal(after.location,'回澜街')
  assert.ok(after.tags.includes('归潮者'))
  assert.equal(JSON.stringify(w),old)
})

test('舞台同一纪年的逐事件切片不提前透露后文',()=>{
  const w=createSampleWorld()
  const at=seqLimit=>lookup(w,{t:20,seqLimit,characterId:hero})
  assert.equal(at(1).life,'在世')
  assert.equal(at(2).life,'已故')
  assert.doesNotMatch(text(at(1)),/坠潮者|沉灯事故|章节概要/)
  assert.match(text(at(2)),/沉灯事故/)
  assert.match(text(lookup(w,{t:20,seqLimit:2,characterId:'char-bai'})),/受影响.*互相责怪/)
})

test('回看范围含当前章；更早事件仍会影响当前状态',()=>{
  const w=createSampleWorld()
  w.events=w.events.filter(e=>e.chapterId===night)
  w.chapters=Array.from({length:9},(_,order)=>({...w.chapters[0],order,id:order?'n'+order:night,worldAt:20+order}))
  const result=sample(w,'n7')
  assert.deepEqual(result.recent.map(r=>r.id),['n7','n6','n5','n4','n3'])
  assert.equal(result.life,'已故')
  assert.equal(sample(w,'n7',hero,3).recent.length,3)
  assert.equal(sample(w,'n7',hero,10).recent.length,8)
  assert.equal(sample(w,'absent'),null)
  assert.equal(sample(w,'n7','absent'),null)
})

test('后章倒叙、别的系列及缺失章节都不能越过工坊截点',()=>{
  const w=createSampleWorld()
  w.events.push(...[echo,'foreign','dangling'].map((chapterId,i)=>({
    id:'extra'+i,chapterId,title:'未揭晓',at:19,seq:i,participantIds:[hero],effects:[{type:'tag',characterId:hero,add:['机密'+i]}]
  })))
  w.chapters.push({...w.chapters[0],seriesId:'other',id:'foreign',title:'不在当前系列'})
  assert.doesNotMatch(text(sample(w,night)),/未揭晓|机密|不在当前系列/)
  assert.match(text(sample(w,echo)),/机密0/)
})

test('没有世界锚点时不引入未来世界事件，回退依据可查',()=>{
  const w=createSampleWorld()
  for(const ch of w.chapters){ch.worldAt=null;ch.time={reliability:'fuzzy'}}
  w.events=[{id:'future',at:5,title:'未来事件',participantIds:[hero],effects:[{type:'life',characterId:hero,status:'dead'}]}]
  assert.match(sample(w,night).notice,/世界时间未定/)
  assert.doesNotMatch(text(sample(w,night)),/未来事件/)
  w.events.push({id:'done',chapterId:night,title:'夜巡',at:22,seq:0,participantIds:[hero]})
  assert.match(sample(w,night).notice,/最后一件事件/)
  assert.match(sample(w,echo).notice,/无灯之夜/)
  assert.match(text(sample(w,echo)),/夜巡/)
})

test('同名区分、提及不是登场，取消不回填，模型不读临时身份、作者注记或草稿',()=>{
  const w=createSampleWorld(), c=w.chapters[0]
  w.events=[];w.relations=[]
  w.characters=[{id:'A',name:'林澈',alias:'绝密别名',notes:'作者秘密',lifeStatus:'alive'},{id:'B',name:'林澈'}]
  Object.assign(c,{content:'林澈在门前等。门后的人没有开口。',characterIds:[],povCharacterId:null,summary:'未授权概要',drafts:[{content:'未采纳草稿'}]})
  c.mentions=bind([],{text:c.content,word:'林澈',mode:'all',characterId:'A',identityLabel:'分身保密',status:'bound'})
  const read=query(w,{chapterId:night})
  assert.match(text(read('A')),/提及 1 处（不代表登场）/)
  assert.doesNotMatch(text(read('A')),/绝密别名|作者秘密|分身保密|未授权概要|草稿|门前/)
  assert.equal(read('B').recent.length,0)
  assert.notEqual(read('A').displayName,read('B').displayName)
  c.mentions=bind(c.mentions,{text:c.content,word:'林澈',mode:'all',status:'unset'})
  assert.equal(sample(w,night,'A').recent.length,0)
})

test('本章不是登场人物也能查询状态，事件参与与受影响分别显示',()=>{
  const w=createSampleWorld()
  w.chapters[0].characterIds=[]
  const info=sample(w,night,'char-bai')
  assert.match(text(info),/参与 · 潮水停涨/)
  assert.match(text(info),/受影响 · 沉灯事故/)
  assert.ok(info.relations.some(line=>line.includes('互相责怪')))
  assert.doesNotMatch(text(info),/章节概要/)
})

test('最新保存正文与作者概要分别标注，推演优先正文，待复核章不发送两者',()=>{
  const w=createSampleWorld(), ch=w.chapters[0]
  ch.content='阿蘅拿着一把剑。\n阿蘅已经把剑送人了。'
  ch.summary='阿蘅仍然随身携剑'
  ch.manuscripts=[{source:'正文',content:'旧正文不应出现'}]
  ch.mentions=bind([],{text:ch.content,word:'阿蘅',mode:'all',status:'bound',characterId:hero})
  const info=sample(w,night)
  assert.ok(info.allowTail)
  assert.match(info.recent[0].lines.join(''),/章节概要（供参考）/)
  assert.match(text(info),/已保存正文 · 阿蘅已经把剑送人了/)
  assert.doesNotMatch(text(info),/仍然随身携剑|旧正文不应出现|拿着一把剑/)
  ch.timelineReview=[{id:'stale'}]
  const stale=sample(w,night)
  assert.equal(stale.allowTail,false)
  assert.match(text(stale),/待复核/)
  assert.doesNotMatch(text(stale),/随身携剑|把剑送人/)
})

test('章末片段只允许已确认参与、登场或普通实名关联，不在状态不完整时调用',()=>{
  const w=createSampleWorld(), ch=w.chapters[0]
  ch.characterIds=[]
  assert.equal(sample(w,night).allowTail,true)
  assert.equal(sample(w,night,'char-qi').allowTail,false)
  w.events=[]
  assert.equal(sample(w,night).allowTail,false)
  ch.mentions=bind([],{text:ch.content,word:'阿蘅',mode:'all',status:'bound',characterId:hero})
  assert.equal(sample(w,night).allowTail,true)
  ch.mentions[0].identityLabel='伪装'
  assert.equal(sample(w,night).allowTail,false)
  ch.mentions=[]
  ch.characterIds=[hero]
  w.events.push({id:'later',chapterId:night,at:51,participantIds:[hero],title:'不应出现'})
  assert.equal(sample(w,night).allowTail,false)
  assert.doesNotMatch(text(sample(w,night)),/不应出现/)
})

test('工坊跳转到舞台时保留章节时间和事件截止点',()=>{
  const w=createSampleWorld()
  assert.deepEqual(clock(w,'missing'),{t:null,seqLimit:null})
  assert.deepEqual(clock(w,night),{t:20,seqLimit:3})
})
