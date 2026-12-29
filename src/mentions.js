// Chapter-local annotations. They never populate characterIds, events or model input.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const label = value => typeof value === 'string' && value.length <= 512
const invalid = () => { throw Error('正文关联格式无效，请重新选择人物或范围。原稿未修改。') }

function validateRange(range, word, text) {
  if (!record(range)) invalid()
  const { start, end, stale } = range
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end) invalid()
  if (stale !== undefined && typeof stale !== 'boolean') invalid()
  if (!stale && (end > text.length || !text.slice(start, end).includes(word))) invalid()
  for (const key of ['version','paragraphId','before','after']) {
    if (range[key] != null && !label(range[key])) invalid()
  }
}

export function chapterMentions(operations, text, ids, { importing = false } = {}) {
  if (!Array.isArray(operations)) invalid()
  return operations.map(op => {
    if (!record(op) || !label(op.word) || !op.word.trim()) invalid()
    const { mode, status, ranges, holds = [], characterId, instanceId, identityLabel } = op
    if (!['current','custom','all'].includes(mode) || !['bound','unset','pending'].includes(status)) invalid()
    for (const value of [characterId,instanceId,identityLabel,op.version]) {
      if (value != null && !label(value)) invalid()
    }
    if (!Array.isArray(ranges) || !Array.isArray(holds)) invalid()
    if (mode === 'all' ? ranges.length !== 0 : !ranges.length || (mode === 'current' && ranges.length !== 1)) invalid()
    for (const r of ranges) validateRange(r, op.word, text)
    for (const r of holds) validateRange(r, op.word, text)
    if (status !== 'bound' && (characterId || instanceId)) invalid()
    if (status === 'bound' && (!characterId || !ids.has(characterId))) {
      if (!importing) throw Error('关联人物已不存在或不属于本世界，请重新选择。')
      return detached(op)
    }
    return structuredClone(op)
  })
}

function detached(op) {
  return { ...op, status:'pending', characterId:null, instanceId:null }
}

export function detachCharacter(chapter, id) {
  let changed = false
  for (const item of [chapter, ...(Array.isArray(chapter.manuscripts) ? chapter.manuscripts : [])]) {
    if (!Array.isArray(item?.mentions) || !item.mentions.some(op => op.characterId === id)) continue
    item.mentions = item.mentions.map(op => op.characterId === id ? detached(op) : op)
    changed = true
  }
  return changed
}

export function validateWorldMentions(world) {
  const ids = new Set((world.characters || []).map(c => c.id))
  for (const chapter of world.chapters || []) {
    for (const item of [chapter, ...(Array.isArray(chapter.manuscripts) ? chapter.manuscripts : [])]) {
      if (item?.mentions === undefined) continue
      item.mentions = chapterMentions(item.mentions, String(item.content ?? ''), ids, { importing:true })
    }
  }
}

// A legacy writer supplied replacement prose without rebased anchors.
// Keep local evidence for review, never transfer a positional binding to a different phrase.
export function invalidateAnchors(operations) {
  const stale = r => ({ ...r, stale:true })
  return operations.map(op => ({
    ...(op.status === 'bound' ? detached(op) : op),
    ranges: op.ranges.map(stale),
    ...(op.holds ? { holds:op.holds.map(stale) } : {}),
  }))
}
