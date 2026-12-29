/* Author-initiated text links. All changes stay in the current manuscript until Save. */
function useLoomMentions({app,ink,paper,chapter,d,setDraft,enabled,composing,co,hideDrawer}) {
  const {world,toast}=app
  const [session,set]=useState(null),[scanned,scan]=useState(false),[limit,show]=useState(24)
  const panel=useRef(null), coords=useRef(null), live=useRef(null), launching=useRef(false)
  const lastLink=useRef(null)
  const [picked,setPicked]=useState([])
  const [shortcuts,changeShortcuts]=useState(()=>({bind:'l',clear:'u',...loadPrefs().mentionKeys}))
  const shortcutName=k=>shortcuts[k]?'Ctrl+Alt+'+shortcuts[k].toUpperCase():'未启用'
  function shortcutSelect(k,label){
    return h('label',null,label,' ',h('select',{'aria-label':label+'快捷键',value:shortcuts[k],onChange:e=>{
      const next={...shortcuts,[k]:e.target.value}
      changeShortcuts(next);savePrefs({mentionKeys:next})
    }},h('option',{value:''},'关闭'),
      [...'abcdefghijlmnopqrtuvwx'].map(v=>h('option',{key:v,value:v,disabled:v===shortcuts[k==='bind'?'clear':'bind']},'Ctrl+Alt+'+v.toUpperCase()))))
  }
  const text=d?.content||'', ops=d?.mentions||[], chars=world.characters
  const key=world.id+'/'+chapter?.id
  const active=enabled && session?.key===key && session.text===text ? session:null
  live.current={key,text,active}
  useEffect(()=>()=>{live.current=null},[])
  useEffect(()=>{set(null);scan(false);show(24)},[key,ink.working])
  useEffect(()=>{setPicked([]);lastLink.current=null},[key,ink.working,text])
  useEffect(()=>{
    if(session && (!enabled||session.text!==text||session.key!==key))set(null)
  },[enabled,text,key])
  const patch=delta=>set(s=>s?{...s,...delta}:null)
  const current=()=>{
    const f=ink.field.current
    return f&&f.selectionEnd>f.selectionStart?{start:f.selectionStart,end:f.selectionEnd}:null
  }
  function restore(r,locate=false) {
    const f=ink.field.current
    if(!f||!r||!f.isConnected||f.value!==text)return
    f.focus({preventScroll:true})
    f.setSelectionRange(r.start,r.end,r.direction)
    if(!locate){
      if(r.scroll!=null)paper.current.scrollTop=r.scroll
      if(r.inner!=null)f.scrollTop=r.inner
    }else{
      // Measure wrapped lines using the native textarea font, width and spacing.
      const mirror=document.createElement('div'),cs=getComputedStyle(f)
      Object.assign(mirror.style,{position:'fixed',visibility:'hidden',pointerEvents:'none',whiteSpace:'pre-wrap',overflowWrap:'break-word',
        width:f.clientWidth+'px',font:cs.font,lineHeight:cs.lineHeight,letterSpacing:cs.letterSpacing,top:'0'})
      mirror.textContent=text.slice(0,r.start)+'\u200b'
      document.body.appendChild(mirror)
      const offset=mirror.offsetHeight;mirror.remove()
      f.scrollTop=Math.max(0,offset-f.clientHeight/2)
      const el=paper.current
      el.scrollTop+=f.getBoundingClientRect().top-el.getBoundingClientRect().top+offset-f.scrollTop-el.clientHeight/2
    }
  }
  const close=(focus=true)=>{
    if(launching.current)return
    set(null)
    if(focus&&active){
      const f=ink.field.current
      const a=f?.selectionStart,b=f?.selectionEnd
      requestAnimationFrame(()=>{
        if(!f||!f.isConnected||live.current?.active||live.current?.key!==active.key)return
        if(document.activeElement!==document.body&&document.activeElement!==f)return
        if(f.selectionStart===a&&f.selectionEnd===b)restore(active.orig)
      })
    }
  }
  function open(kind,r=current(),xy=null,batch=null) {
    if(!enabled||composing.current||launching.current)return
    if(!r){toast('请先在正文中选中文字。','info');return}
    const f=ink.field.current
    const orig={start:r.start,end:r.end,scroll:paper.current.scrollTop,inner:f.scrollTop,direction:f.selectionDirection}
    const raw=text.slice(r.start,r.end).trim()
    const word=r.word||(!/[\s，。？！、；：「」“”]/.test(raw)&&raw.length<=24?raw:'')
    const all=loomMentionScan(text,chars,ops)
    const words=[...new Set(all.filter(x=>loomMentionInside(r,x)).map(x=>x.word))]
    let initial=word || (words.length===1 ? words[0] : '')
    if(kind==='new')initial=raw.slice(0,512)
    const exact=all.find(x=>x.word===initial&&loomMentionInside(r,x))
    const id=exact?.characterId||(exact?.candidateIds.length===1?exact.candidateIds[0]:'')
    hideDrawer()
    set({key,text,orig,kind,xy,word:initial,words,mode:batch?'custom':'current',ranges:batch||[orig],status:'bound',id,
      name:initial,label:exact?.identityLabel||'',replace:-1,pick:-1,filter:'',token:uid('mention')})
  }
  const type=active?.kind, word=active?.word.trim()||''
  const isCustom=active?.mode==='custom'
  const ranges=isCustom?active.ranges:active?[active.orig]:[]
  const matches=useMemo(()=>loomMentionOccurrences(text,word),[text,word])
  const chosen=active?.mode==='all'?matches:matches.filter(x=>ranges.some(r=>loomMentionInside(r,x)))
  const invalid=isCustom&&ranges.some(r=>!matches.some(x=>loomMentionInside(r,x)))
  const hits=useMemo(()=> (active || (scanned && ink.side==='资料' && !ink.working)) ? loomMentionScan(text,chars,ops):[],[scanned,ink.side,ink.working,text,chars,ops,!!active])
  const decisions=active?hits.filter(x=>x.word===word&&x.operationIndex>=0&&(active.mode==='all'||ranges.some(r=>loomMentionInside(r,x)))):[]
  const coord=r=>loomMentionCoordinate(text,word,r)
  function change(kind){
    patch({kind,xy:null,...(kind==='new'?{name:word}:{}),...(kind==='pending'?{status:'pending'}:{})})
  }
  function addRange(){
    if(!isCustom||composing.current)return
    const range=current()
    if(!range)return
    if(!coord(range)){toast('选区内没有完整的「'+word+'」。请重选。','info');return}
    const same=ranges.findIndex(r=>r.start===range.start&&r.end===range.end)
    if(same>=0){patch({pick:same,replace:-1});return}
    const next=ranges.slice(),i=active.replace>=0?active.replace:next.length
    next[i]=range
    patch({ranges:next,pick:-1,replace:-1})
  }
  const removeRange=i=>patch({ranges:ranges.filter((_,j)=>j!==i),pick:-1,replace:-1})
  const chooseMode=mode=>patch({mode,replace:-1,pick:-1})
  const esc=()=>active.replace>=0?patch({replace:-1}):close()
  const composingNow=e=>e.nativeEvent?.isComposing||e.isComposing||composing.current||e.keyCode===229
  function fieldKey(e){
    if(!enabled||composingNow(e)||e.getModifierState?.('AltGraph'))return false
    if(!active&&(e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='z'&&lastLink.current===ops){
      e.preventDefault();e.stopPropagation();undoLink();return true
    }
    if(active&&e.key==='Escape'){e.preventDefault();esc();return true}
    if(isCustom&&e.key==='Enter'&&!e.ctrlKey&&!e.metaKey&&current()){e.preventDefault();addRange();return true}
    if(current()&&(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))){e.preventDefault();open('menu');return true}
    const command=['bind','clear'].find(k=>shortcuts[k]&&shortcuts[k]===e.key.toLowerCase())
    if(e.ctrlKey&&e.altKey&&!e.shiftKey&&command){
      e.preventDefault();e.stopPropagation();open(command);return true
    }
    return false
  }
  const fieldProps={
    onContextMenu:e=>{
      if(!enabled||!current()||composingNow(e)||e.shiftKey)return
      e.preventDefault()
      open('menu',current(),{x:e.clientX,y:e.clientY})
    },
    onMouseUp:e=>{if(isCustom&&e.button===0)addRange()}
  }
  React.useLayoutEffect(()=>{
    if(!active||!panel.current)return
    const node=panel.current
    if(type==='menu'){
      const p=active.xy||ink.field.current.getBoundingClientRect()
      const box=node.getBoundingClientRect()
      node.style.left=Math.max(6,Math.min(innerWidth-box.width-8,p.x))+'px'
      node.style.top=Math.max(6,Math.min(innerHeight-box.height-8,Math.max(p.y,60)))+'px'
    }
    node.querySelector('[data-primary]')?.focus({preventScroll:true})
  },[type,active?.token])
  useEffect(()=>{
    if(type!=='menu')return
    const outside=e=>{if(!panel.current?.contains(e.target))set(null)}
    document.addEventListener('pointerdown',outside,true)
    return ()=>document.removeEventListener('pointerdown',outside,true)
  },[type])
  function clip(action) {
    const f=ink.field.current
    restore(active.orig)
    set(null)
    if(action==='selectAll'){f.select();return}
    if(action==='paste'){
      const fail=()=>toast('请在正文中按 Ctrl+V 粘贴。','info')
      if(!navigator.clipboard?.readText)return fail()
      navigator.clipboard.readText().then(s=>{
        if(!f.isConnected||f.value!==text||document.activeElement!==f||f.selectionStart!==active.orig.start||f.selectionEnd!==active.orig.end)return fail()
        if(s&&!document.execCommand('insertText',false,s))fail()
      }).catch(fail)
    }else if(!document.execCommand(action))toast('请使用原生编辑快捷键，或按住 Shift 右键。','info')
  }
  const locked=!active||active.busy||invalid||!chosen.length||!word||word.length>512||
    (type==='new'&&!active.name.trim())||(type==='bind'&&!active.id)
  async function apply(){
    if(locked||launching.current||active.replace>=0)return
    const status=type==='clear'?'unset':type==='pending'?'pending':'bound'
    let characterId=active.id
    if(type==='new'){
      launching.current=true
      patch({busy:true})
      try{
        const result=await api('character.save',{worldId:world.id,item:{name:active.name.trim()}})
        if(!result?.item?.id)throw Error('未取得人物档案，未添加关联。')
        if(live.current?.key!==key)return
        app.applyResult(result)
        if(live.current?.active?.token!==active.token){toast('档案已创建，选文已改变，请重新关联。','info');return}
        characterId=result.item.id
      }catch(e){toast(e.message,'error');patch({busy:false});return}
      finally{launching.current=false}
    }
    const identityLabel=type==='bind'||type==='pending'?active.label.trim():''
    const instanceId=status==='bound'&&identityLabel?
      ops.find(o=>o.characterId===characterId&&o.identityLabel===identityLabel&&o.instanceId)?.instanceId||uid('local'):null
    const next=loomMentionApply(ops,{word,mode:active.mode,ranges,status,text,characterId,instanceId,identityLabel})
    if(next===ops){toast('选区已变化，请重新选择。','info');return}
    lastLink.current=next
    setPicked([])
    setDraft({mentions:next})
    scan(true)
    close()
    toast((type==='new'?'档案已建。':'')+chosen.length+' 处'+(type==='clear'?'已取消关联':'已标记')+'，保存正文后生效。','success')
  }
  const btn=(label,fn,props={})=>h('button',{className:'ink-button',type:'button',onClick:fn,...props},label)
  const input=(title,value,onChange,props={})=>h('input',{'aria-label':title,placeholder:title,
    maxLength:512,value,onChange:e=>onChange(e.target.value),...props})
  const row=(...children)=>h('div',{className:'mention-row'},...children)
  const menuKey=e=>{
    if(composingNow(e))return
    if(e.key==='Escape'){e.stopPropagation();e.preventDefault();esc();return}
    if(type==='menu'&&['ArrowUp','ArrowDown'].includes(e.key)){
      const buttons=[...panel.current.querySelectorAll('button:not(:disabled)')]
      buttons[(buttons.indexOf(e.target)+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()
      e.preventDefault()
    }
    if(type!=='menu'&&!e.target.closest('input,select,textarea')){
      if(['1','2','3'].includes(e.key)){
        e.preventDefault();chooseMode(['current','custom','all'][+e.key-1])
      }
    }
  }
  const menu=type==='menu'&&h('div',{ref:panel,className:'mention-menu',role:'group','aria-label':'正文操作',onKeyDown:menuKey},
    row(...[['撤销','undo'],['剪切','cut'],['复制','copy'],['粘贴','paste'],['全选','selectAll']].map(([s,id])=>btn(s,()=>clip(id),{key:id}))),
    btn('关联人物',()=>change('bind'),{'data-primary':'',title:shortcutName('bind')}),
    btn('新建人物'+(word?'「'+excerpt(word,15)+'」':''),()=>change('new')),
    btn('身份待定',()=>change('pending')),
    btn('取消关联',()=>change('clear'),{title:shortcutName('clear')}),
    btn('选段共创',()=>{restore(active.orig);set(null);co()}),
    btn('关闭',()=>close()))
  const chipBox=isCustom&&h('div',{ref:coords,className:'mention-coords',role:'group',tabIndex:0,'aria-label':'坐标框',
    onKeyDown:e=>{
      if(e.key!=='Backspace'||composingNow(e))return
      e.preventDefault();e.stopPropagation()
      if(ranges.length)removeRange(active.pick<0?ranges.length-1:active.pick)
      coords.current.focus()
    }},
    ...ranges.map((r,i)=>h('span',{key:r.start+'-'+r.end,className:cls('mention-chip',active.pick===i&&'picked')},
      btn(coord(r)||'无匹配',()=>{restore(r,true);patch({pick:i});coords.current.focus({preventScroll:true})},
        {title:text.slice(Math.max(0,r.start-8),r.end+8)}),
      btn(active.replace===i?'重选中':'重选',()=>{patch({replace:i,pick:i});ink.field.current.focus({preventScroll:true})},{'aria-label':'重选第'+(i+1)+'项'}),
      btn('×',()=>removeRange(i),{'aria-label':'移除第'+(i+1)+'项'}))),
    h('small',null,active.replace>=0?'下一次选文替换第 '+(active.replace+1)+' 项 · Esc 返回':'拖选可追加，键盘选区按 Enter 追加。在框内按退格移除坐标。'))
  const actions={bind:'关联人物',pending:'身份待定',new:'新建人物',clear:'取消关联'}
  const ids=chars.filter(c=>!active?.filter||[c.name,c.alias,c.faction,c.title].join(' ').includes(active.filter)||c.id===active.id)
  const labels=[...new Set(ops.filter(o=>o.characterId===active?.id&&o.identityLabel).map(o=>o.identityLabel))]
  const bar=active&&type!=='menu'&&h('section',{ref:panel,className:'mention-bar','aria-label':'正文人物关联',onKeyDown:menuKey},
    row(h('b',null,actions[type]),h('small',null,'仅记录提及，不改变登场或事件'),
      type!=='clear'&&btn(type==='bind'?'身份待定':'选择人物',()=>change(type==='bind'?'pending':'bind')),
      type==='bind'&&btn('新建人物',()=>change('new'))),
    row(input('正文称呼',active.word,v=>patch({word:v,id:'',label:''}),{'data-primary':'',list:'loom-mention-words'}),
      h('datalist',{id:'loom-mention-words'},active.words.map(w=>h('option',{key:w,value:w}))),
      type==='bind'&&input('搜索人物',active.filter,v=>patch({filter:v,id:'',label:''})),
      type==='bind'&&h('select',{'aria-label':'目标人物',value:active.id,onChange:e=>{
        const c=chars.find(c=>c.id===e.target.value)
        const best=[c?.name,c?.alias].find(v=>v&&text.slice(active.orig.start,active.orig.end).includes(v))
        patch({id:e.target.value,label:'',word:active.word||best||''})
      }},h('option',{value:''},'选择人物'),ids.map(c=>h('option',{key:c.id,value:c.id},
        [c.name,c.title,c.faction,c.alias,chars.some(x=>x!==c&&x.name===c.name)?c.id.slice(-5):''].filter(Boolean).join(' · ')))),
      type==='new'&&input('人物姓名',active.name,v=>patch({name:v})),
      (type==='bind'||type==='pending')&&input(type==='bind'?'临时身份，如分身甲（可空）':'待定称呼（可空）',active.label,v=>patch({label:v}),{list:'loom-mention-labels'}),
      h('datalist',{id:'loom-mention-labels'},labels.map(v=>h('option',{key:v,value:v})))),
    type==='new'&&h('small',null,'应用后独立建档，放弃本章修改不会删除档案。'),
    h('div',{className:'mention-row',role:'group','aria-label':'应用范围',onKeyDown:e=>{
      if(composingNow(e))return
      const modes=['current','custom','all']
      if(e.key==='Enter'&&e.target.getAttribute('aria-pressed')==='true'){
        e.preventDefault();apply();return
      }
      const ix=['1','2','3'].includes(e.key)?+e.key-1:e.key==='ArrowRight'?(modes.indexOf(active.mode)+1)%3:e.key==='ArrowLeft'?(modes.indexOf(active.mode)+2)%3:-1
      if(ix>=0){e.preventDefault();e.stopPropagation();chooseMode(modes[ix]);e.currentTarget.children[ix].focus()}
    }},...[['current','仅此处'],['custom','自定义范围'],['all','全选（本章同称呼）']].map(([k,v])=>btn(v,()=>chooseMode(k),{key:k,'aria-pressed':active.mode===k}))),
    chipBox,
    row(h('small',{role:'status'},invalid?'有坐标未匹配，请重选或移除':!word?'请指定正文中的称呼':!chosen.length?'没有匹配，请调整选区或称呼':
      (isCustom?ranges.length+' 个范围 · ':'')+'共 '+chosen.length+' 处 · 替换 '+decisions.length+' 处'),
      btn('取消',()=>close(),{disabled:active.busy}),btn(active.busy?'建档中…':type==='new'?'建档并关联':'应用',apply,{disabled:locked||active.replace>=0,className:'ink-button ink-primary'})))
  function scanNow(){scan(true);show(24)}
  function undoLink(){
    if(!ops.length||!enabled)return
    lastLink.current=null
    set(null);setPicked([]);setDraft({mentions:loomMentionUndo(ops)});scanNow()
  }
  function editPicked(kind){
    // Never reuse old character IDs after a sidebar rescan.
    const rows=hits.filter(x=>picked.some(r=>r.start===x.start&&r.end===x.end&&r.word===x.word))
    if(rows.length!==picked.length){setPicked([]);toast('选文已变化，请重新选择。','info');return}
    const ranges=rows.map(({start,end})=>({start,end}))
    if(rows.length)open(kind,rows[0],null,ranges)
  }
  const stale=ops.reduce((n,o)=>n+(o.ranges||[]).filter(r=>r.stale).length,0)
  const nameOf=id=>chars.find(c=>c.id===id)?.name
  const summary=r=>r.status==='bound'?[nameOf(r.characterId),r.identityLabel||'仅提及'].join(' · '):
    ({unset:'未定',pending:'待确认',candidate:'候选',ambiguous:'同名待选'})[r.status]
  const groups=useMemo(()=>{
    const byWord=new Map()
    for(const r of hits){
      if(!byWord.has(r.word))byWord.set(r.word,{word:r.word,rows:[],ids:new Set()})
      const group=byWord.get(r.word)
      group.rows.push(r)
      if(r.status==='bound'&&r.characterId)group.ids.add(r.characterId)
    }
    return [...byWord.values()]
  },[hits])
  const occurrence=r=>h('div',{key:r.start+':'+r.end,className:'mention-entry'},
        row(h('input',{type:'checkbox','aria-label':'选择'+r.word+' · '+loomMentionCoordinate(text,r.word,r),
            disabled:!enabled||!!(picked.length&&picked[0].word!==r.word),
            checked:picked.some(x=>x.start===r.start&&x.end===r.end&&x.word===r.word),
            onChange:e=>setPicked(e.target.checked?[...picked,r]:picked.filter(x=>x.start!==r.start||x.end!==r.end))}),
          btn(loomMentionCoordinate(text,r.word,r),()=>{hideDrawer();requestAnimationFrame(()=>restore(r,true))},{title:loomMentionCoordinate(text,r.word,r)+' · 定位'}),
          h('small',null,summary(r)),btn('指定',()=>open('bind',r)),r.operationIndex>=0&&btn('解除',()=>open('clear',r))),
        h('small',null,text.slice(Math.max(0,r.start-10),r.end+12)))
  const groupView=({word,rows,ids})=>{
    const bound=rows.filter(x=>x.status==='bound').length
    return h('section',{className:'mention-group',key:word},
      h('div',{className:'mention-group-head'},h('strong',null,word),h('small',null,rows.length+' 处 · '+(bound===rows.length?'全部已关联':(rows.length-bound)+' 处待定'))),
      ...[...ids].map(id=>{
        const c=chars.find(c=>c.id===id)
        if(!c)return null
        const title=c.name+(chars.some(other=>other.id!==id&&other.name===c.name)?' · '+(c.title||c.faction||'')+' '+id.slice(-5):'')
        return btn(ids.size>1||c.name!==word||title!==word?title+' · 在舞台查看':'在舞台查看',()=>app.openMapRecord('character',id,chapter.id),
          {key:id,'aria-label':'在舞台查看'+title,title:'在舞台查看'+title,className:'ink-button mention-stage-link'})
      }),
      h('details',null,h('summary',null,'查看提及 · '+rows.length+' 处'),
        ...rows.slice(0,limit).map(occurrence),
        rows.length>limit&&btn('查看更多提及',()=>show(limit+24))))
  }
  const sidebar=ink.side==='资料'&&h('section',{className:'mention-side','aria-label':'本章人物'},
    h('div',{className:'mention-heading'},h('h3',null,'本章人物'),btn('新建人物',()=>app.openModal('character',{}))),
    row(btn('扫描本章',scanNow,{className:'ink-button ink-primary'}),btn('关联所选文字',()=>open('bind')),btn('取消关联',()=>open('clear'))),
    h('small',null,'只匹配已登记的姓名与别名，关联随正文保存。'),
    ops.length>0&&btn('撤销上次关联',undoLink,{disabled:!enabled}),
    stale>0&&h('p',null,stale+' 个旧范围待复核，请按当前正文重选。'),
    scanned&&h('div',{className:'mention-results'},
      h('small',null,'找到 '+hits.length+' 处 · 已关联 '+hits.filter(x=>x.status==='bound').length+' 处'),
      picked.length>0&&row(h('small',null,'已选「'+picked[0].word+'」'+picked.length+' 处'),
        btn('批量指定',()=>editPicked('bind')),btn('批量取消关联',()=>editPicked('clear')),btn('清空选择',()=>setPicked([]))),
      ...groups.slice(0,limit).map(groupView),
      groups.length>limit&&btn('查看更多称呼',()=>show(limit+24))),
    h('details',{className:'mention-hotkeys'},h('summary',null,'关联快捷键'),row(shortcutSelect('bind','关联'),shortcutSelect('clear','取消关联'))))
  return {key:fieldKey,fieldProps,overlay:menu||bar,sidebar}
}
