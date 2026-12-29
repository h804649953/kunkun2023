import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createSampleWorld} from '../src/sample.js'

const source=['00-util','05-stage-map','07-mention-engine','06b-character-context','07g-forecast']
  .map(f=>readFileSync(new URL('../client-src/'+f+'.js',import.meta.url),'utf8')).join('\n')
const {makeQuery,prompt,tail}=Function('React', source+'\nreturn {makeQuery:createCharacterContextQuery,prompt:forecastPrompt,tail:forecastSceneTail}')({createContext(){}})
const hero='char-heng', outsider='char-qi'
const read=(w,ids,note='')=>{
  const chapter=w.chapters[0]
  const query=makeQuery(w,{chapterId:chapter.id})
  return prompt(chapter,ids.map(query),note)
}

test('推演留白接续既有状态，自定义要求和多选仅使用本次选中资料',()=>{
  const w=createSampleWorld(),ch=w.chapters[0]
  ch.content='尾声。'
  w.characters.find(c=>c.id===outsider).notes='未入选私人设定'
  w.chapters[1].content='后文秘密'
  const blank=read(w,[hero],' \n  ')
  assert.equal(blank,read(w,[hero]))
  assert.match(blank,/作者未另提要求/)
  assert.match(blank,/沉灯事故/)
  assert.doesNotMatch(blank,/后文秘密|未入选私人设定|归潮者|所选人物 2/)
  const two=read(w,[hero,outsider],' 以信件为转机。 ')
  assert.match(two,/所选人物 2/)
  assert.match(two,/作者本次要求：以信件为转机。$/)
  assert.doesNotMatch(two,/作者未另提要求|未入选私人设定/)
  assert.equal(two.split('尾声。').length,2)
})

test('结尾取最多两百个码点，不跨章，不把未复核或特殊身份的场景发送',()=>{
  const w=createSampleWorld(),ch=w.chapters[0]
  ch.content='开头私密。'+'🌙'.repeat(199)+'潮'
  assert.equal(tail(ch,[{allowTail:true}]),'🌙'.repeat(199)+'潮')
  assert.doesNotMatch(read(w,[hero]),/开头私密/)
  assert.doesNotMatch(read(w,[outsider]),/本章已保存正文结尾/)
  ch.timelineReview=[{id:'review'}]
  assert.match(read(w,[hero]),/待复核/)
  assert.doesNotMatch(read(w,[hero]),/🌙/)
  ch.timelineReview=[]
  ch.mentions=[{word:'蒙面人',identityLabel:'不可透露',characterId:hero}]
  assert.doesNotMatch(read(w,[hero]),/不可透露|🌙/)
})
