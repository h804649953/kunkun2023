/* Chapter-local author decisions. Offsets are textarea UTF-16 [start,end).
 * Operations are immutable and ordered. Never mutate a character or a world event. */
function loomMentionOccurrences(text, word) {
  const hits = []
  if (!word || typeof word !== 'string') return hits
  for (let pos = text.indexOf(word); pos >= 0; pos = text.indexOf(word, pos + word.length)) {
    hits.push({ start: pos, end: pos + word.length })
  }
  return hits
}

function loomMentionCoordinate(text, word, range) {
  if (!range || range.stale) return '待复核'
  const hits = loomMentionOccurrences(text, word)
  let line = 1, count = 0, i = 0, first = '', last = ''
  for (const hit of hits) {
    if (hit.end > range.end) break
    while (i < hit.start) {
      if (text[i] === '\n' || (text[i] === '\r' && text[i + 1] !== '\n')) { line++; count = 0 }
      i++
    }
    count++
    if (hit.start < range.start) continue
    last = '第' + line + '行第' + count + '处'
    if (!first) first = last
  }
  return first === last ? first : first + ' – ' + last
}

function loomMentionInside(range, hit) {
  return !range.stale && range.start <= hit.start && hit.end <= range.end
}

// Content stamp, not a persistence revision or an authorization token.
function loomMentionStamp(str) {
  let hash = 0
  for (let i = 0; i < str.length; i++) hash = (Math.imul(hash, 31) + str.charCodeAt(i)) | 0
  return str.length.toString(36) + '-' + (hash >>> 0).toString(36)
}

function loomMentionAnchor(text, range, version) {
  const {start, end} = range
  const base = start ? text.lastIndexOf('\n', start - 1) + 1 : 0
  const nl = text.indexOf('\n', start)
  const paragraphId = range.paragraphId || version + ':' + base + ':' + loomMentionStamp(text.slice(base, nl < 0 ? text.length : nl))
  return { ...range, start, end, version, paragraphId,
    before: text.slice(Math.max(0, start - 16), start), after: text.slice(end, end + 16) }
}

function loomMentionApply(mentions = [], options = {}) {
  const {text, word, mode, status, ranges = []} = options
  if (!['current','custom','all'].includes(mode) || !['bound','unset','pending'].includes(status)
    || typeof text !== 'string' || typeof word !== 'string' || !word.trim() || word.length > 512
    || (status === 'bound' && !options.characterId)) return mentions
  const hits = loomMentionOccurrences(text, word)
  if (!hits.length) return mentions
  const version = loomMentionStamp(text)
  const selected = []
  if (mode !== 'all') {
    const seen = new Set()
    for (const r of ranges) {
      if (!r || r.stale || !Number.isInteger(r.start) || !Number.isInteger(r.end) ||
        r.start < 0 || r.end > text.length || !hits.some(h => loomMentionInside(r,h))) continue
      const key = r.start + ':' + r.end
      if (seen.has(key)) continue
      seen.add(key)
      selected.push(loomMentionAnchor(text, {start:r.start, end:r.end}, version))
      if (mode === 'current') break
    }
    if (!selected.length) return mentions
  }
  return [...mentions, {word, mode, ranges:selected, status, version,
    characterId:status === 'bound' ? options.characterId : null,
    instanceId:status === 'bound' ? options.instanceId || null : null,
    identityLabel:status === 'unset' ? '' : options.identityLabel || ''}]
}

function loomMentionUndo(mentions = []) { return mentions.slice(0,-1) }

function loomMentionScan(text, characters = [], mentions = []) {
  const names = new Map(), ids = new Set(), decisions = new Map(), results = []
  for (const c of characters) {
    if (!c || !c.id) continue
    ids.add(c.id)
    for (const raw of [c.name, c.alias, ...(Array.isArray(c.aliases) ? c.aliases : [])]) {
      if (typeof raw !== 'string' || !raw.trim()) continue
      const word = raw.trim()
      if (!names.has(word)) names.set(word, new Set())
      names.get(word).add(c.id)
    }
  }
  for (let i = 0; i < mentions.length; i++) {
    const op = mentions[i]
    if (!op || !op.word) continue
    if (!names.has(op.word)) names.set(op.word, new Set())
    if (!decisions.has(op.word)) decisions.set(op.word, [])
    decisions.get(op.word).push(i)
  }
  for (const [word, candidates] of names) {
    const order = decisions.get(word) || []
    const candidateIds = [...candidates]
    const paragraphActors = new Map(), unbound = []
    for (const hit of loomMentionOccurrences(text, word)) {
      let index = -1
      for (let j=order.length-1; j>=0; j--) {
        const op = mentions[order[j]]
        if (op.mode === 'all' || (op.ranges || []).some(r => loomMentionInside(r,hit))) { index = order[j]; break }
      }
      const op = mentions[index]
      const held = op?.holds?.some(r => loomMentionInside(r, hit))
      const status = !op ? (candidates.size > 1 ? 'ambiguous' : 'candidate')
        : held || (op.status === 'bound' && !ids.has(op.characterId)) ? 'pending' : op.status
      const row = {...hit, word, status, candidateIds, operationIndex:index,
        characterId:status === 'bound' ? op.characterId : null,
        instanceId:status === 'bound' ? op.instanceId || null : null,
        identityLabel:held ? '' : op?.identityLabel || ''}
      results.push(row)
      if (order.length > 1) {
        const paragraph = text.lastIndexOf('\n', hit.start)
        if (row.characterId) {
          if (!paragraphActors.has(paragraph)) paragraphActors.set(paragraph,new Set())
          paragraphActors.get(paragraph).add(row.instanceId || row.characterId)
        } else if (!op) unbound.push([paragraph,row])
      }
    }
    for (const [p,row] of unbound) if (paragraphActors.get(p)?.size > 1) row.status = 'pending'
  }
  return results.sort((a,b) => a.start-b.start || b.end-a.end)
}

// A unique paragraph match is stronger than raw offsets when prose moves as a block.
function loomMentionRelocate(range, oldText, text, edit, word) {
  if (range.stale) return range
  let {start, end} = range
  const {left, right, delta, version} = edit
  const fail = () => ({...range, stale:true})
  if (start < 0 || end > oldText.length || end <= start) return fail()
  // Two paragraphs may begin with exactly the same name. A character diff
  // alone would incorrectly leave that leading name on its former line.
  if (edit.lines) {
    const p = start ? oldText.lastIndexOf('\n', start - 1) + 1 : 0
    const nl = oldText.indexOf('\n', start)
    if (nl < 0 || end <= nl) {
      const paragraph = oldText.slice(p, nl < 0 ? oldText.length : nl)
      const to = edit.lines.after.get(paragraph)
      // Offsets cannot tell which identical copy survived a paragraph deletion.
      // Keep the decision for review instead of assigning it to the survivor.
      if (edit.lines.before.get(paragraph) === -1 && edit.lines.balance.get(paragraph) > 0) return fail()
      if (to >= 0 && edit.lines.before.get(paragraph) === p) {
        return loomMentionAnchor(text, {...range,start:start+to-p,end:end+to-p},version)
      }
      // A removed paragraph and a surviving neighbour have the same prefix.
      // Never reassign a decision to the neighbour merely because its offsets match.
      if (to === undefined && edit.lines.before.get(paragraph) === p && edit.lines.dropped) {
        const pos = start >= right ? start + delta : start
        const base = pos ? text.lastIndexOf('\n',pos-1) + 1 : 0
        const endLine = text.indexOf('\n',pos)
        const survivor = text.slice(base,endLine < 0 ? text.length : endLine)
        if (edit.lines.before.has(survivor)) return fail()
      }
    }
  }
  if (end <= left) {
    // Editing after a range keeps its original anchors.
  } else if (start >= right) {
    start += delta
    end += delta
  } else {
    const p = start ? oldText.lastIndexOf('\n', start - 1) + 1 : 0
    const nl = oldText.indexOf('\n', end)
    const block = oldText.slice(p, nl < 0 ? oldText.length : nl)
    const unique = (source, target) => {
      const pos = source.indexOf(target)
      return pos >= 0 && source.indexOf(target, pos + 1) === -1 ? pos : -1
    }
    const moved = unique(text, block)
    if (moved >= 0 && unique(oldText, block) === p) {
      start += moved - p
      end += moved - p
    } else if (start <= left && right <= end && end-start > word.length && (start < left || right < end)) {
      end += delta
    } else {
      // Never silently jump to the only remaining copy when one repeated clause was deleted.
      const fragment = oldText.slice(start, end)
      const to = unique(text, fragment)
      if (to < 0 || unique(oldText, fragment) !== start) return fail()
      start = to
      end = start + fragment.length
    }
  }
  if (start < 0 || end > text.length || !text.slice(start,end).includes(word)) return fail()
  return loomMentionAnchor(text, {...range,start,end}, version)
}

function loomMentionRebase(mentions = [], oldText, newText) {
  if (oldText === newText || !mentions.length) return mentions
  let left = 0, right = oldText.length
  const delta = newText.length - oldText.length
  while (left < oldText.length && left < newText.length && oldText[left] === newText[left]) left++
  while (right > left && right+delta > left && oldText[right-1] === newText[right+delta-1]) right--
  const edit = {left,right,delta,version:loomMentionStamp(newText)}
  const removed = oldText.slice(left,right), added = newText.slice(left,right+delta)
  if (removed.includes('\n') || added.includes('\n')) {
    const balance = new Map()
    const locations = (value,increment) => {
      const lines = new Map()
      let offset = 0
      for (const line of value.split('\n')) {
        lines.set(line,lines.has(line) ? -1 : offset)
        balance.set(line,(balance.get(line)||0)+increment)
        offset += line.length+1
      }
      return lines
    }
    edit.lines = {before:locations(oldText,1),after:locations(newText,-1),balance,dropped:removed.includes('\n')}
  }
  const next = mentions.map(op => {
    const move = r => loomMentionRelocate(r,oldText,newText,edit,op.word)
    const updated = {...op, version:edit.version, ranges:(op.ranges || []).map(move)}
    if (op.holds) updated.holds = op.holds.map(move)
    return updated
  })
  // Preserve prior, explicit assignments. Newly typed mentions in a paragraph with
  // more than one active referent require author choice rather than inheriting all.
  const changed = newText.slice(Math.max(0,left-512),right+delta+512)
  const ids = new Set(next.map(op=>op.characterId).filter(Boolean))
  const identities = new Set(next.map(op=>op.instanceId || op.characterId).filter(Boolean))
  if (identities.size < 2 || !next.some(op => changed.includes(op.word))) return next
  const hits = loomMentionScan(newText,[...ids].map(id=>({id})),next)
  const groups = new Map()
  for (const h of hits) {
    if (h.status !== 'bound') continue
    const key = h.word + '\n' + newText.lastIndexOf('\n', h.start)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(h)
  }
  const unchangedLines = new Map()
  for (const group of groups.values()) {
    if (new Set(group.map(h=>h.instanceId || h.characterId)).size < 2) continue
    // Moving an intact paragraph is not a new mention. A text diff can span
    // several unchanged lines, including a scene with mixed identities.
    if (edit.lines) {
      const base = newText.lastIndexOf('\n', group[0].start) + 1
      if (!unchangedLines.has(base)) {
        const nl = newText.indexOf('\n',base)
        const paragraph = newText.slice(base, nl < 0 ? newText.length : nl)
        unchangedLines.set(base, edit.lines.after.get(paragraph) === base &&
          edit.lines.before.get(paragraph) >= 0)
      }
      if (unchangedLines.get(base)) continue
    }
    for (const h of group) {
      if (h.end <= left || h.start >= right+delta) continue
      const op = next[h.operationIndex]
      if (op.mode !== 'all' && op.ranges.some(r=>r.start===h.start && r.end===h.end)) continue
      const hold = loomMentionAnchor(newText, {start:h.start,end:h.end},edit.version)
      op.holds = [...(op.holds || []),hold]
    }
  }
  return next
}
