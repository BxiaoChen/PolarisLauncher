'use strict'
const $=s=>document.querySelector(s)
const $$=s=>[...document.querySelectorAll(s)]
const api=window.polaris
const call=api.call
const icons={
  person:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  search:'M19 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2.4 5.8L22 21.5',
  refresh:'M21 11a9 9 0 0 0-15-5L3 9m0-6v6h6m-6 4a9 9 0 0 0 15 5l3-3m0 6v-6h-6',
  next:'m9 5 7 7-7 7',back:'M21 12H4m7-7-7 7 7 7',
  home:'M3 10 12 2.5 21 10v10a1.5 1.5 0 0 1-1.5 1.5H4.5A1.5 1.5 0 0 1 3 20Z M9 21v-7h6v7',
  download:'M12 2v13m-6-6 6 6 6-6M3 16v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3',
  cube:'M12 2 22 7v10l-10 5-10-5V7ZM2 7l10 5 10-5M12 12v10',
  puzzle:'M3 5h6a3 3 0 1 1 6 0h5v6a3 3 0 1 1 0 6v4h-6a3 3 0 1 0-6 0H3v-6a3 3 0 1 0 0-6Z',
  gear:'M10 2h4l.7 2.5 1.9.85 2.3-1.1 2.8 2.85-1.25 2.25.8 1.8L23 12v2l-2.5.8-.8 1.85 1.2 2-2.7 2.6-2.3-1.2-1.5.65L14 23h-4l-.7-2.45-1.9-.8-2.2 1.15-2.7-2.8 1.1-2.25-.8-1.9L1 13v-2l2.5-.8.7-1.8-1.1-2.2 2.7-2.7 2.25 1.1 1.55-.55ZM16 12.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  sliders:'M2 5h11m4 0h5M2 12h4m4 0h12M2 19h9m4 0h7M17 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0M10 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M15 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  down:'m4 8 8 8 8-8',x:'M4 4l16 16M20 4 4 20',min:'M3 12h18',max:'M4 4h16v16H4Z',
  play:'M5 3 Q5 1 7 2 L21 10.5 Q23 12 21 13.5 L7 22 Q5 23 5 21Z',
  plus:'M12 3v18M3 12h18',check:'M3 12l6 6L21 6',folder:'M2 5h8l2 3h10v12H2Z',
  star:'M12 1Q13 11 23 12Q13 13 12 23Q11 13 1 12Q11 11 12 1Z'
}
const icon=name=>'<svg viewBox="0 0 24 24" aria-hidden="true" fill="'+(name==='play'?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="'+icons[name]+'"/></svg>'
$$('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon))
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const kinds={Vanilla:'原版',Fabric:'Fabric',Forge:'Forge',NeoForge:'NeoForge',Custom:'自制客户端'}
const titles={download:'下载游戏',instances:'我的实例',mods:'管理模组',prefs:'启动器设置',account:'玩家档案'}
const tabs=(values,current,attr)=>'<div class="tabs">'+Object.entries(values).map(([key,label])=>'<button class="'+(key===current?'active':'')+'" data-'+attr+'="'+key+'">'+label+'</button>').join('')+'</div>'
const nav=$('nav'),panel=$('main'),content=$('#content'),picker=$('#picker'),edge=$('#edge'),area=$('aside')
let state,hideTimer,messageTimer,page='home'
const active=()=>state.instances.find(i=>i.id===state.selected)
function notify(message){
  clearTimeout(messageTimer)
  const el=$('#notice')
  el.textContent=message
  el.hidden=false
  messageTimer=setTimeout(()=>el.hidden=true,message.length>42?9500:3700)
}
function fail(e){notify(e.message||String(e))}
function showNav(){
  clearTimeout(hideTimer)
  document.body.classList.add('revealed')
  nav.inert=false
  edge.setAttribute('aria-expanded','true')
}
function hideNav(){
  if(!state||!state.settings.autohide||!panel.hidden)return
  document.body.classList.remove('revealed')
  nav.inert=true
  edge.setAttribute('aria-expanded','false')
}
function leaveNav(e){
  if(e.pointerType==='touch'||area.contains(e.relatedTarget)||e.relatedTarget===edge)return
  clearTimeout(hideTimer)
  hideTimer=setTimeout(()=>{if(!nav.matches(':has(:focus-visible)'))hideNav()},165)
}
for(const hit of [area,edge]){
  hit.onpointerenter=e=>{if(e.pointerType!=='touch')showNav()}
  hit.onpointerleave=leaveNav
}
edge.onclick=e=>{showNav();if(!e.detail)nav.querySelector('button').focus()}
nav.onfocusout=e=>{if(!area.contains(e.relatedTarget)&&!area.matches(':hover'))hideNav()}
window.onblur=hideNav
document.addEventListener('pointerdown',e=>{
  if(!area.contains(e.target)&&e.target!==edge)hideNav()
  if(!picker.contains(e.target)&&!e.target.closest('#choose'))picker.hidden=true
})
document.addEventListener('pointermove',e=>{
  const el=e.target.closest('.primary')
  if(el&&el.id!=='play')el.style.setProperty('--mx',e.clientX-el.getBoundingClientRect().left+'px')
})
document.onkeydown=e=>{
  if(e.key!=='Escape')return
  if(!picker.hidden)picker.hidden=true
  else if(page==='download'&&$('#changeVersion'))$('#changeVersion').click()
  else if(page==='mods'&&$('#modBack'))$('#modBack').click()
  else if(page!=='home'){
    // Escape changes the last clicked navigation button to :focus-visible.
    // Release it on explicit dismissal so it cannot keep the sidebar pinned.
    if(nav.contains(document.activeElement))document.activeElement.blur()
    go('home')
  }
  else hideNav()
}
function applyAppearance(prefs){
  document.documentElement.dataset.accent=prefs.accent
  document.documentElement.dataset.motion=prefs.motion
  scenery(prefs.motion,prefs.sensitivity)
}
function update(newState){
  if (newState.job) picker.hidden=true
  state=newState
  const current=active()
  renderIdentity()
  $('#choose .loader-icon').src=loaderImage(current?.kind||'Vanilla')
  $('#version').textContent=current?current.mc+' '+kinds[current.kind]:'选择版本'
  $('#instance').textContent=current?.name||'创建首个实例'
  const playLabel=!current?'安装游戏':state.account?'启动游戏':state.profileIssue?'查看登录':state.accounts.length?'选择账号':'登录账号'
  $('#play>span:last-child').textContent=state.running?'运行中':state.job==='launch'?'启动中':playLabel
  $('#play').disabled=!!(state.running||state.job)
  $('#task').hidden=!state.job||(state.job==='login'&&page==='account')
  $('#resume').hidden=state.job!=='login'
  $('#cancel').hidden=!['install','mods'].includes(state.job)
  if(state.job)progress(state.progress||{title:'正在准备'})
  if(!state.settings.autohide)showNav()
  applyAppearance(state.settings)
}
function progress(data){
  if(data.stage){
    state.progress=data
    if(page==='account'&&$('#loginStage'))showAuthorization(data)
  }
  $('#task strong').textContent=data.stage||data.title
  $('#task small').textContent=data.total?(state.job==='mods'?data.done+'%':data.done+' / '+data.total):''
  const bar=$('progress')
  const details=[data.bytes>0?(data.bytes/1048576).toFixed(1)+' MB':'',data.total?data.done+' / '+data.total:''].filter(Boolean)
  $('#task').title=details.join(' · ')
  if(data.total){bar.max=data.total;bar.value=data.done}
  else bar.removeAttribute('value')
}
api.on('notice',notify)
api.on('state',value=>{
  const was=state?.job
  update(value)
  if(value.job==='login'&&page==='account')go('account')
  if(was==='mods'&&!value.job&&page==='mods'&&$('#projectPage'))return
  if(was&&!value.job&&page!=='home'&&page!=='prefs')go(page)
})
api.on('progress',progress)
function item(entry){
  const selected=entry.id===state.selected
  return '<button title="'+esc(entry.name+' · '+kinds[entry.kind]+' '+entry.loader)+'" class="item '+(selected?'activeLine':'')+'" data-select="'+entry.id+'">'+loaderIcon(entry.kind)+'<span class="col flex"><strong class="truncate">'+esc(entry.name)+'</strong><small class="truncate">'+esc(entry.mc)+' · '+esc(kinds[entry.kind])+' '+esc(entry.loader)+'</small></span>'+(selected?icon('check'):'')+'</button>'
}
const addButton='<button class="subtle new" data-go="download">'+icon('plus')+'新建实例</button>'
function empty(){return '<p class="hint">还没有已安装的实例。选择游戏版本和加载器，创建你的第一个世界。</p>'+addButton}
function go(target){
  clearInterval(codeTimer)
  picker.hidden=true
  page=target
  panel.classList.toggle('modPanel',target==='mods')
  panel.classList.toggle('downloadPanel',target==='download')
  panel.classList.toggle('accountPanel',target==='account')
  $('#findMods').hidden=target!=='download'
  if(state.job==='login')$('#task').hidden=target==='account'
  const i=['home','download','instances','mods','prefs'].indexOf(target)
  $('nav i').style.transform='translateY('+Math.max(0,i)*77+'rem)'
  $('nav i').hidden=i===-1
  panel.hidden=target==='home'
  document.body.classList.toggle('panel',!panel.hidden)
  applyAppearance(state.settings)
  if(panel.hidden){
    content.replaceChildren()
    if(!area.matches(':hover')&&!nav.matches(':has(:focus-visible)'))hideNav()
    return
  }
  showNav()
  $('h1').textContent=titles[target]
  content.scrollTop=0
  if(target==='download')downloads()
  if(target==='instances')instances()
  if(target==='mods')mods().catch(fail)
  if(target==='prefs')preferences()
  if(target==='account')account()
  if(state.settings.motion!=='off'&&!matchMedia('(prefers-reduced-motion:reduce)').matches)
    content.animate([{opacity:.2,transform:'translateX(-7px)'},{opacity:1,transform:'none'}],{duration:210,easing:'ease-out'})
}
function javaControl(host,initial,required,onChange=()=>{},newInstance=false){
  host.innerHTML='<div class="row spread"><label class="hint" for="javaList">Java 运行环境</label><span class="row"><button class="text compact" id="rescan">重新检测</button><button class="text compact" id="browse">手动添加</button></span></div>'+
    '<select id="javaList" disabled><option value="">检测本机 Java…</option></select><small class="truncate" id="javaInfo"></small>'
  const select=host.querySelector('select'),info=host.querySelector('#javaInfo')
  const rescan=host.querySelector('#rescan'),browse=host.querySelector('#browse')
  let selected=initial||'',scanId=0
  const fits=j=>j.bits===64&&(!required||j.major===required)
  async function scan(refresh=false){
    const seq=++scanId
    rescan.disabled=browse.disabled=select.disabled=true
    info.textContent='正在检测本机环境…'
    try{
      const list=await call('scanJava',refresh)
      if(seq!==scanId||!host.isConnected)return
      const available=list.filter(fits)
      const found=list.find(j=>j.path.toLowerCase()===selected.toLowerCase())
      if(found)selected=found.path
      if(newInstance&&(!found||!fits(found)))selected=''
      const needed=required?'Java '+required:'对应的 Java'
      const auto='自动匹配'+(required?' · '+needed+(available.length?' 已检测到':' 缺少时下载'):'')
      select.innerHTML='<option value="">'+auto+'</option>'+list.map(j=>{
        const name=j.major===8&&j.version.startsWith('1.8.')?'8 ('+j.version+')':j.version
        const detail='Java '+name+' · '+j.bits+' 位 · '+j.source+(j.vendor&&j.source!==j.vendor?' · '+j.vendor:'')
        return '<option value="'+esc(j.path)+'" '+(fits(j)?'':'disabled')+' title="'+esc(j.path)+'">'+esc(detail)+(fits(j)?'':'（不匹配）')+'</option>'
      }).join('')
      if(selected&&!found){
        const missing=new Option('上次指定 · '+selected,selected)
        missing.disabled=true
        select.add(missing)
      }
      select.value=selected
      select.disabled=false
      select.onchange=()=>{
        selected=select.value
        const picked=list.find(j=>j.path===selected)
        const valid=!selected||!!(picked&&fits(picked))
        info.classList.toggle('error',!valid)
        info.textContent=valid?selected||('发现 '+list.length+' 个环境'+(required?'，'+available.length+' 个匹配此版本。':'。')):
          (picked?'需要 64 位 '+needed+'，请重新选择。':'未找到上次指定的环境，请重新选择或改用自动匹配。')
        if(newInstance&&!required&&!selected)info.textContent='暂时无法读取 Java 要求，将在安装时匹配。'
        info.title=selected||available.map(j=>j.path).join('\n')
        select.title=info.title
        onChange(selected,valid)
      }
      select.onchange()
    }catch(e){
      if(seq!==scanId||!host.isConnected)return
      info.textContent=e.message
      onChange(selected,!selected)
    }
    finally{rescan.disabled=browse.disabled=false}
  }
  rescan.onclick=()=>scan(true)
  browse.onclick=async()=>{
    try{
      const java=await call('browseJava')
      if(!java||!host.isConnected)return
      if(fits(java))selected=java.path
      else notify('所选环境不匹配，请使用 64 位 Java '+(required||''))
      await scan(true)
    }catch(e){fail(e)}
  }
  return scan()
}
function instances(){
  const cur=active()
  if(!cur){content.innerHTML=empty();return}
  content.innerHTML='<div class="row spread"><small>已安装 '+state.instances.length+' 个实例</small>'+addButton+'</div><div class="stack">'+state.instances.map(i=>item(i)).join('')+'</div>'+
    '<hr><div class="row"><input id="rename" class="flex" maxlength="40" aria-label="当前实例名称" value="'+esc(cur.name)+'"><button class="subtle" data-action="rename">重命名</button></div>'+
    '<div class="row"><button class="subtle" data-folder="">'+icon('folder')+'实例目录</button><button class="subtle" data-folder="saves">存档</button><button class="subtle" data-folder="logs">日志</button><button class="text" data-action="repair">修复实例</button></div>'
}
function preferences(){
  const s=state.settings
  const flag=(name,text)=>'<label class="row spread">'+text+'<input type="checkbox" id="'+name+'" '+(s[name]?'checked':'')+'></label>'
  content.innerHTML='<div class="row spread"><span>动态背景</span>'+tabs({full:'完整',soft:'轻柔',off:'静止'},s.motion,'motion')+'</div>'+
    '<label class="row spread">鼠标视差<input type="range" id="sensitivity" min="0" max="100" value="'+s.sensitivity+'"></label>'+
    '<div class="row spread"><span>界面配色</span>'+tabs({rose:'蔷薇',iris:'鸢尾',ice:'冰川'},s.accent,'accent')+'</div>'+
    flag('autohide','首页自动隐藏左侧导航')+flag('minimize','启动游戏后最小化')+
    '<hr><label class="row spread">最大内存（MB）<input id="memory" type="number" min="1024" max="65536" step="256" value="'+s.memory+'"></label>'+
    '<div id="javaBox" class="col"></div><hr>'+
    '<div class="row spread"><span>模组下载源</span><button class="subtle" data-mod-tab="curse">配置 CurseForge</button></div>'+
    '<div class="row spread"><button class="text" data-folder="root">'+icon('folder')+'数据目录</button><button class="primary" id="save">保存设置</button></div>'
  const current=active()
  const pending={...s,javaTarget:current?.id,javaChoice:current?.javaPath??s.java}
  javaControl($('#javaBox'),pending.javaChoice,current?.javaVersion?.majorVersion,(file,ok)=>{
    pending.javaChoice=file
    if($('#save'))$('#save').disabled=!ok&&file!==(current?.javaPath??s.java)
  })
  $('#javaBox label').textContent=current?'Java · '+current.name:'新实例的默认 Java'
  $('#javaBox label').title=current?.name||''
  const preview=()=>{
    pending.sensitivity=Number($('#sensitivity').value)
    pending.autohide=$('#autohide').checked
    pending.minimize=$('#minimize').checked
    pending.memory=Number($('#memory').value)
    applyAppearance(pending)
  }
  for(const field of ['motion','accent']){
    for(const btn of $$('#content button[data-'+field+']'))btn.onclick=()=>{
      pending[field]=btn.dataset[field]
      btn.parentElement.querySelector('.active').classList.remove('active')
      btn.classList.add('active');preview()
    }
  }
  $('#sensitivity').oninput=preview
  $('#save').onclick=async()=>{
    preview()
    try{
      update(await call('prefs',pending))
      go('home')
      notify('设置已保存')
    }catch(e){fail(e)}
  }
}
function pickerToggle(){
  if(!state.instances.length)return go('download')
  if(state.job)return notify('请等待当前任务完成')
  if(!picker.hidden){picker.hidden=true;return}
  go('home')
  picker.innerHTML='<div class="item-list">'+state.instances.map(i=>item(i)).join('')+'</div>'+addButton
  picker.hidden=false
  picker.querySelector('.activeLine')?.scrollIntoView({block:'nearest'})
}
async function action(name){
  const id=state.selected
  switch(name){
    case 'rename':update(await call('rename',{id,name:$('#rename').value}));go('instances');break
    case 'repair':go('home');update(await call('repair',id));notify('实例已修复');break
    case 'import':await call('importMods',id);if(page==='mods'&&modTab==='local'&&state.selected===id)go('mods');break
    case 'copyCode':await call('copyCode');notify('设备码已复制');break
    case 'verify':await call('verify');break
  }
}
document.addEventListener('click',async e=>{
  const el=e.target.closest('button')
  if(!el||el.disabled)return
  const d=el.dataset
  try{
    if(d.op){await call('window',d.op);return}
    if(!state)return
    if(d.modTab){modTab=d.modTab;go('mods');return}
    if(d.go){go(d.go);return}
    if(d.select){
      update(await call('select',d.select))
      go(page==='instances'?'instances':'home')
      return
    }
    if('folder' in d){await call('folder',{id:state.selected,sub:d.folder});return}
    if(d.action){await action(d.action);return}
    if(el.id==='choose')pickerToggle()
    if(el.id==='cancel')await call('cancel')
    if(el.id==='play'){
      if(!active())return go('download')
      if(!state.account)return go('account')
      go('home')
      try{await call('launch')}
      catch(err){
        if(state.profileIssue?.saved)return go('account')
        throw err
      }
    }
  }catch(err){fail(err)}
})
document.addEventListener('click',e=>{
  if(e.target===document.body && page!=='home')go('home')
})
$('#quickLogin').onclick=()=>state.profileIssue?go('account'):startLogin()
$('#notice').onclick=()=>$('#notice').hidden=true
call('state').then(data=>{update(data);go('home')}).catch(fail)
