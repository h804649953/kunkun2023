import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

// One durable record per finished run. Never put prompts/results in world snapshots,
// export payloads, undo history or the assistant conversation store.
const validId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function field(value, max) {
  if (typeof value !== 'string' || value.length > max) throw Error('推演内容格式或长度不正确。')
  return value.trim()
}
function regularDir(dir, create) {
  if (!fs.existsSync(dir)) {
    if (!create) return false
    fs.mkdirSync(dir, { mode: 0o700 })
  }
  if (!fs.lstatSync(dir).isDirectory()) throw Error('推演记录目录异常。')
  return true
}
export function forecastHistory(core, action, args) {
  const world = core.state().worlds.find(w => w.id === args.worldId)
  if (!world) throw Error('未找到当前世界。')
  const root = path.join(core.dataDir, 'forecast-history')
  const dir = path.join(root, createHash('sha256').update(world.id).digest('hex'))
  const save = action === 'forecast.save'
  const exists = regularDir(root, save) && regularDir(dir, save)
  if (action === 'forecast.list') {
    const items = []
    let unreadable = 0
    for (const file of exists ? fs.readdirSync(dir, {withFileTypes:true}) : []) {
      if (!file.isFile() || !file.name.endsWith('.json') || !validId.test(file.name.slice(0,-5))) continue
      try {
        const item = JSON.parse(fs.readFileSync(path.join(dir, file.name), 'utf8'))
        if (item.worldId !== world.id || item.id !== file.name.slice(0,-5) ||
            !Array.isArray(item.characterNames) || typeof item.result !== 'string') throw Error()
        items.push(item)
      } catch { unreadable++ }
    }
    items.sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return {ok:true, items, unreadable}
  }
  if (action === 'forecast.delete') {
    if (typeof args.id !== 'string' || !validId.test(args.id)) throw Error('无效的推演编号。')
    const file = path.join(dir, args.id + '.json')
    if (!exists || !fs.existsSync(file) || !fs.lstatSync(file).isFile()) throw Error('推演记录不存在，请刷新历史。')
    fs.unlinkSync(file)
    return {ok:true, id:args.id}
  }
  if (!save) throw Error('未知的推演操作。')
  const chapter = world.chapters.find(c => c.id === args.chapterId)
  if (!chapter) throw Error('原章节已不存在，未写入推演历史。')
  if (!Array.isArray(args.characterIds) || !args.characterIds.length) throw Error('请选择人物。')
  const characterIds = [...new Set(args.characterIds)]
  const characters = new Map(world.characters.map(c => [c.id,c.name]))
  if (characterIds.some(id => !characters.has(id))) throw Error('人物已发生变化，请重新选择。')
  const item = {
    id:randomUUID(), worldId:world.id, chapterId:chapter.id, chapterTitle:chapter.title,
    characterIds, characterNames:characterIds.map(id => characters.get(id)),
    requirement:field(args.requirement ?? '', 24000), result:field(args.result, 1000000),
    model:field(args.model ?? '', 512), createdAt:new Date().toISOString()
  }
  if (!item.result) throw Error('没有可保存的推演内容。')
  const file = path.join(dir, item.id + '.json')
  const pending = file + '.partial'
  try {
    fs.writeFileSync(pending, JSON.stringify(item), {flag:'wx',mode:0o600,flush:true})
    fs.renameSync(pending, file)
  } finally {
    if (fs.existsSync(pending)) fs.unlinkSync(pending)
  }
  return {ok:true,item}
}
