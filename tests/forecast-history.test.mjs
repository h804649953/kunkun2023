import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {WorldLoomCore} from '../src/core.js'
import {forecastHistory} from '../src/forecast-history.js'

function setup(t) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'loom-forecast-'))
  t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}))
  const open=()=>new WorldLoomCore({dataDir})
  const core=open()
  const w=core.state().worlds[0]
  const args={worldId:w.id,chapterId:w.chapters[0].id,characterIds:w.characters.slice(0,2).map(c=>c.id),
    requirement:'独有要求-31572',result:'独有推演-82311'}
  const run=(action,patch={},instance=core)=>forecastHistory(instance,'forecast.'+action,{...args,...patch})
  return {args,run,core,open,dataDir}
}
test('complete history survives reopen, deletion removes both text fields without touching another entry',t=>{
  const {args,run,open,core,dataDir}=setup(t)
  const {item}=run('save')
  const other=run('save',{requirement:'  ',result:'按近况推演'}).item
  assert.equal(other.requirement,'')
  assert.equal(item.characterNames.length,2)
  assert.equal(run('list',{},open()).items.length,2)
  const {worldId}=core.createWorld({title:'另一个世界'})
  assert.deepEqual(run('list',{worldId}).items,[])
  assert.throws(()=>run('delete',{worldId,id:item.id}))
  assert.throws(()=>run('delete',{id:'../worlds'}))
  run('delete',{id:item.id})
  core.store.undo()
  assert.deepEqual(run('list',{},open()).items,[other])
  const disk=fs.readdirSync(dataDir,{recursive:true}).map(f=>path.join(dataDir,f)).filter(f=>fs.statSync(f).isFile()).map(f=>fs.readFileSync(f,'utf8')).join('')
  for(const key of ['requirement','result'])assert.equal(disk.includes(args[key]),false)
})
test('rejects missing characters, chapters and empty results; history never becomes a world fact',t=>{
  const {run,core}=setup(t)
  for(const patch of [{characterIds:[]},{characterIds:['missing']},{result:' '},{chapterId:'lost'}])assert.throws(()=>run('save',patch))
  const initial=core.state()
  run('save')
  assert.deepEqual(core.state(),initial)
})
