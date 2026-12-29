/* Shared, read-only character projections. A chapter window limits the evidence
 * shown. It never truncates the earlier events needed to calculate state. */
function createCharacterContextQuery(world, options = {}) {
  const {chapterId} = options
  const limit = clamp(Math.trunc(Number(options.limit)) || 5, 1, 30)
  const unit = world.time?.unit || '年'
  const chapters = world.chapters || []
  const chapter = chapterId && chapters.find(ch => ch.id === chapterId)
  if (chapterId && !chapter) return () => null // Never fall back to a different chapter.
  const seriesById = new Map((world.series || []).map(s=>[s.id,s]))
  const anchor = ch => numOrNull(ch.worldAt)
  const chapterOrder = (a,b) => num(a.order)-num(b.order) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  const sameSeries = chapter ? chapters.filter(ch=>ch.seriesId === chapter.seriesId).sort(chapterOrder) : []
  const through = chapter ? sameSeries.slice(0, sameSeries.indexOf(chapter)+1) : []
  const availableIds = new Set(through.map(ch=>ch.id))
  const events = world.events || []
  const lastEvent = new Map()
  for (const ev of events) {
    if (!ev.chapterId || numOrNull(ev.at) === null) continue
    const last = lastEvent.get(ev.chapterId)
    if (!last || Number(last.at) < Number(ev.at) || (Number(last.at) === Number(ev.at) && Number(last.seq) < Number(ev.seq))) lastEvent.set(ev.chapterId,ev)
  }

  // Explicit world anchors take precedence. A fuzzy series date or a date in
  // different units cannot establish a world time by itself.
  const chapterTime = ch => {
    const direct = anchor(ch)
    if (direct !== null) return direct
    const ev = lastEvent.get(ch.id)
    if (ev) return Number(ev.at)
    const matching = (seriesById.get(ch.seriesId)?.timeline?.unit || unit) === unit
    return matching && ch.time?.reliability === 'exact' ? numOrNull(ch.time.from) : null
  }
  let t = numOrNull(options.t) ?? numOrNull(world.time?.now) ?? 0
  let seqLimit = numOrNull(options.seqLimit)
  let notice = '', timeLabel
  if (chapter) {
    const ref = through.slice().reverse().find(ch=>chapterTime(ch) !== null)
    t = ref ? chapterTime(ref) : null
    const last = ref && lastEvent.get(ref.id)
    seqLimit = last && Number(last.at) === t ? numOrNull(last.seq) : null
    if (!ref) notice = '世界时间未定，仅列初始档案和已写章节。'
    else if (ref !== chapter) notice = '本章时间未定，状态参考《'+ref.title+'》的时点。'
    else if (anchor(chapter) === null) notice = last ? '本章未设世界纪年，参考本章最后一件事件。' : '按与世界纪年同单位的明确章节时间估算。'
    timeLabel = '截至《'+(chapter.title || '未命名章节')+'》'+(t === null ? '' : ' · '+formatTimeNumber(t,unit))
  } else {
    timeLabel = '舞台 · '+formatTimeNumber(t,unit)
  }
  if (options.timeOnly) return {t,seqLimit}
  const eventCut = seqLimit === null ? null : {bucket:Math.floor(t),seqLimit}
  const visible = chapter ? events.filter(e => {
    if (t === null || Number(e.at)>t) return false
    if (e.chapterId) return availableIds.has(e.chapterId)
    if (e.seriesId && e.seriesId !== chapter.seriesId) return false
    return true
  }) : events
  const projection = clientStateAt({...world,events:visible}, t ?? 0, {eventCut})
  const appliedEvents = projection.events.filter(e=>e.status !== 'future')
  const appliedIds = new Set(appliedEvents.map(e=>e.id))
  const started = new Set(appliedEvents.map(e=>e.chapterId))
  const partial = new Set(events.filter(e=>e.chapterId && !appliedIds.has(e.id)).map(e=>e.chapterId))
  const pastChapters = chapter ? through.filter(ch=>ch===chapter || t===null || chapterTime(ch)===null || chapterTime(ch)<=t) :
    chapters.filter(ch=>chapterTime(ch)!==null && chapterTime(ch)<=t &&
      (!eventCut || chapterTime(ch) < t || started.has(ch.id)))
      .sort((a,b)=>chapterTime(a)-chapterTime(b) || chapterOrder(a,b))
  const window = pastChapters.slice(-limit).reverse()
  const windowIds = new Set(window.map(ch=>ch.id))
  const activity = new Map()
  const tailIds = new Set()
  const hasReview = ch=>!!ch.timelineReview?.length
  const sensitive = ch=>ch.mentions?.some(op=>op.identityLabel || (op.instanceId && op.instanceId!==op.characterId))
  const tailEligible = chapter && !partial.has(chapter.id) && !hasReview(chapter) && !sensitive(chapter)
  const people = new Map(world.characters.map(c=>[c.id,c]))
  const names = new Map(), ordinal = new Map()
  for (const c of people.values()) {
    names.set(c.name, (names.get(c.name) || 0)+1)
    ordinal.set(c.id,names.get(c.name))
  }
  const display = id => {
    const c = people.get(id)
    return !c ? '未知人物' : c.name+(names.get(c.name)>1 ? '（同名 '+ordinal.get(id)+'）' : '')
  }
  const add = (chId,id,line) => {
    if (!people.has(id) || !windowIds.has(chId)) return
    if (!activity.has(chId)) activity.set(chId,new Map())
    const rows = activity.get(chId)
    if (!rows.has(id)) rows.set(id,[])
    rows.get(id).push(line)
  }

  for (const ch of window) {
    // Text and chapter-wide assertions can reveal the end of a partially
    // executed chapter, even where the individual event was filtered.
    if (partial.has(ch.id)) continue
    const cast = new Set(ch.characterIds || [])
    for (const id of cast) {
      add(ch.id,id,'登场')
      if (ch===chapter) tailIds.add(id)
    }
    if (ch.povCharacterId) add(ch.id,ch.povCharacterId,'叙事视角')
    const text = ch.content || ''
    const mentioned = new Map()
    if (ch.mentions?.length && text) {
      // Scan only words attached to an actual decision, never the whole cast's
      // names and aliases. Reuse the editor's overlap and cancellation rules.
      const ids = [...new Set(ch.mentions.map(m=>m.characterId).filter(id=>people.has(id)))]
      for (const hit of loomMentionScan(text, ids.map(id=>({id})), ch.mentions)) {
        if (!hit.characterId) continue
        const record = mentioned.get(hit.characterId) || {n:0}
        record.last = hit
        record.n++
        mentioned.set(hit.characterId,record)
      }
    }
    for (const [id,{n,last}] of mentioned) {
      add(ch.id,id,'正文提及 '+n+' 处'+(cast.has(id) ? '' : '（不代表登场）'))
      // Only ordinary, directly bound names can supply an excerpt. Never
      // include a private alias/instance mapping, notes or review metadata.
      if (!hasReview(ch) && last.word===people.get(id).name && (!last.instanceId || last.instanceId===id) && !last.identityLabel) {
        if (ch===chapter) tailIds.add(id)
        const start = Math.max(text.lastIndexOf('\n',last.start)+1,last.start-24)
        add(ch.id,id,'已保存正文 · '+excerpt(text.slice(start,start+160).split('\n',1)[0],82))
      }
    }
  }
  const relationLabel = ef=>ef.label || T.relationKinds[ef.kind]?.label || '关系'
  const describe = (ef,id) => {
    if (ef.type==='relation' || ef.type==='relationRemove') {
      if (![ef.from,ef.to].includes(id)) return ''
      return (ef.type==='relationRemove'?'解除':'建立')+'与'+display(id===ef.from?ef.to:ef.from)+'的'+relationLabel(ef)
    }
    if (ef.characterId!==id) return ''
    if (ef.type==='move') return ef.regionId ? '移至'+regionLabel(world,ef.regionId) : '离开原地'
    if (ef.type==='life') return T.life[ef.status] || '生死未定'
    if (ef.type==='tag') return [...(ef.remove||[]).map(x=>'失去「'+x+'」'),...(ef.add||[]).map(x=>'获得「'+x+'」')].join('、')
    return ''
  }
  const worldEvents = new Map()
  for (const ev of appliedEvents) {
    if (ev.chapterId && !windowIds.has(ev.chapterId)) continue
    if (chapter && ev.chapterId===chapter.id) for (const id of ev.participantIds || []) tailIds.add(id)
    const targets = new Set(ev.participantIds || [])
    for (const ef of ev.effects || []) for (const id of [ef.from,ef.to,ef.characterId]) if(id) targets.add(id)
    for (const id of targets) {
      const effects = (ev.effects || []).map(ef=>describe(ef,id)).filter(Boolean)
      const line = (ev.participantIds?.includes(id)?'参与':'受影响')+' · '+(ev.title || '未命名事件')+(effects.length?'（'+effects.join('；')+'）':'')
      if (ev.chapterId) add(ev.chapterId,id,line)
      else {
        if (!worldEvents.has(id)) worldEvents.set(id,[])
        worldEvents.get(id).push(formatTimeNumber(ev.at,unit)+' · '+line)
      }
    }
  }
  const rels = new Map()
  for (const r of projection.relations) {
    for (const id of [r.from,r.to]) {
      if (!rels.has(id)) rels.set(id,[])
      rels.get(id).push(display(r.from)+' → '+display(r.to)+' · '+r.label)
    }
  }
  const cache = new Map()
  return function readCharacter(id) {
    if (!people.has(id)) return null
    if (cache.has(id)) return cache.get(id)
    const c = t === null ? people.get(id) : projection.characters[id]
    const unborn = c.born===false
    const recent = []
    for (const ch of window) {
      const lines = activity.get(ch.id)?.get(id)
      if (!lines?.length) continue
      const detail = [...lines]
      if (hasReview(ch)) detail.push('时间线已变，正文和概要待复核。')
      if (!partial.has(ch.id) && !hasReview(ch) && (ch.povCharacterId===id || ch.characterIds?.includes(id))) {
        if (!ch.mentions?.some(op=>op.characterId===id || op.word===c.name) && names.get(c.name)===1 && c.name && ch.content?.includes(c.name)) {
          // The cast was explicitly set by the author. A quotation is only
          // supporting prose, never an inferred identity or a state effect.
          const at = ch.content.lastIndexOf(c.name)
          const start = Math.max(ch.content.lastIndexOf('\n',at)+1,at-24)
          detail.push('已保存正文 · '+excerpt(ch.content.slice(start,start+160).split('\n',1)[0],82))
        }
        if (ch.summary?.trim()) detail.push('章节概要（供参考） · '+excerpt(ch.summary,100))
      }
      const facts = detail.filter(s=>s==='登场' || s==='叙事视角' || s.startsWith('正文提及 '))
      const grouped = facts.length ? [facts.join(' · '),...detail.filter(s=>!facts.includes(s))] : detail
      recent.push({id:ch.id,title:ch.title || '未命名章节',lines:grouped})
    }
    const info = {
      id, name:c.name, displayName:display(id), timeLabel, notice,
      allowTail: !!tailEligible && tailIds.has(id),
      location:unborn ? '未定位' : regionLabel(world,c.regionId),
      life:unborn ? '尚未出生' : T.life[c.lifeStatus] || '未知',
      age:unborn || t===null ? null : c.lifeStatus==='dead' ? c.ageAtDeath : c.age,
      tags:unborn ? [] : [...(c.tags || [])],
      relations:rels.get(id) || [], recent, limit,
      worldEvents:(worldEvents.get(id)||[]).slice(-limit).reverse()
    }
    cache.set(id,info)
    return info
  }
}

function characterChapterTime(world,chapterId) {
  if (!chapterId || !chapterOf(world,chapterId)) return {t:null,seqLimit:null}
  return createCharacterContextQuery(world,{chapterId,timeOnly:true})
}

function getCharacterContext(world, options) {
  return createCharacterContextQuery(world,options)(options.characterId)
}

function characterContextState(info) {
  const age = info.age == null ? '' : (info.life==='已故'?'享年 ':'') + info.age+' 岁'
  return [info.life,age,info.location,...info.tags].filter(Boolean).join(' · ')
}

function characterForecastContext(info) {
  if (!info) return ''
  return [
    info.displayName+'｜'+info.timeLabel+'｜'+characterContextState(info),
    info.notice,
    info.relations.length ? '关系：'+info.relations.join('；') : '',
    ...info.recent.map(ch=>{
      // Manually maintained synopses can lag the latest saved manuscript.
      const cited=ch.lines.some(line=>line.startsWith('已保存正文 · '))
      return '《'+ch.title+'》'+ch.lines.filter(line=>!cited || !line.startsWith('章节概要（供参考） · ')).join('；')
    }),
    ...info.worldEvents,
    !info.recent.length && !info.worldEvents.length ? '所选范围无该人物的近期记录，不虚构其过往。' : ''
  ].filter(Boolean).join('\n')
}

function CharacterContextView({context}) {
  if (!context) return h('p', {className:'wl-muted'}, '人物已不存在，请重新选择。')
  const entries = (title,lines) => h('div',{key:title,style:{borderTop:'1px solid var(--wl-border)',paddingTop:5}},
    h('strong',null,title), ...lines.map((line,i)=>h('div',{key:i,style:{marginTop:3}},line)))
  return h('section',{className:'wl-character-context',style:{display:'grid',gap:5,fontSize:13,lineHeight:1.5,overflowWrap:'anywhere'}},
    h('div',null,h('strong',null,context.displayName),' · ',context.timeLabel,'　',characterContextState(context)),
    context.notice && h('div',{className:'wl-muted'},context.notice),

    context.relations.length ? h('div',null,h('strong',null,'关系　'),context.relations.join('；')) : null,
    ...context.recent.map(ch=>h(React.Fragment,{key:ch.id},entries('《'+ch.title+'》',ch.lines))),
    !context.recent.length && h('div',{className:'wl-muted'},'近 '+context.limit+' 章暂无该人物的记录。'),
    context.worldEvents.length ? entries('近期世界事件',context.worldEvents) : null)
}

function StageCharacterContext({world,characterId,chapterId,t,seqLimit}) {
  const [limit,setLimit] = useState(5)
  const [expanded,toggle] = useState(true)
  const info = useMemo(()=>expanded ? getCharacterContext(world,{characterId,chapterId,t,seqLimit,limit}) : null,[expanded,world,characterId,chapterId,t,seqLimit,limit])
  return h('section',{className:'wl-stage-character-context',style:{
    position:'relative',zIndex:1,minWidth:0,flex:'0 1 auto',minHeight:40,maxHeight:'42%',display:'flex',
    flexDirection:'column',borderBottom:'1px solid var(--wl-border)',background:'var(--wl-surface)',overflow:'auto'
  }},
    h('div',{style:{display:'flex',flexWrap:'wrap',alignItems:'center',gap:8,padding:'6px 14px'}},
      h('strong',{style:{fontSize:13,marginRight:'auto'}},chapterId?'人物近况 · 按章节查阅':'人物近况 · 按舞台时间'),
      expanded && h('select',{className:'wl-select','aria-label':'人物近况回看章节数',value:limit,onChange:e=>setLimit(Number(e.target.value)),style:{width:'auto',minWidth:0}},
        ...[3,5,10].map(n=>h('option',{key:n,value:n},'近 '+n+' 章'))),
      h('button',{type:'button',className:'ink-button','aria-expanded':expanded,onClick:()=>toggle(!expanded)},expanded?'收起近况':'展开近况')),
    expanded && h('div',{key:characterId,style:{padding:'0 14px 8px',overflow:'auto',minHeight:0,overscrollBehavior:'contain'}},
      h(CharacterContextView,{context:info})))
}
