'use strict'
let modTab='local'
const modFilters={query:'',page:0,sort:'',category:''}
const modTypes={release:'正式版',beta:'Beta 测试版',alpha:'Alpha 测试版'}
const modCategories={'':'所有分类',redstone:'生电常用',optimization:'性能优化',building:'建筑工具',utility:'实用辅助',technology:'科技',decoration:'建筑装饰',
  adventure:'冒险',worldgen:'世界生成',storage:'存储',library:'前置库',equipment:'装备',transportation:'交通'}
const modSort={'':'综合排序',downloads:'下载最多',updated:'最近更新',newest:'新上线'}
const modOptions=(list,value)=>Object.entries(list).map(([k,v])=>'<option value="'+k+'" '+(k===value?'selected':'')+'>'+v+'</option>').join('')
const quantity=n=>new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1}).format(n||0)
const bytesLabel=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'
function projectIcon(p){
  return '<span class="modIcon">'+icon('cube')+(p.icon?'<img loading="lazy" referrerpolicy="no-referrer" alt="" src="'+esc(p.icon)+'">':'')+'</span>'
}
function modWait(text){
  return '<div class="modMessage row"><span class="pulse"></span>'+esc(text)+'</div>'
}
function modError(host,e,retry){
  if(!host.isConnected)return
  host.innerHTML='<div class="modMessage col"><p class="error">'+esc(e.message)+'</p><button class="subtle">重试</button></div>'
  host.querySelector('button').onclick=retry
}
async function mods(){
  const entry=active()
  const select=entry&&modTab!=='curse'?'<select id="modTarget" aria-label="目标游戏实例" title="切换当前实例" '+(state.job?'disabled':'')+'>'+
    state.instances.map(i=>'<option value="'+esc(i.id)+'" '+(i===entry?'selected':'')+'>'+esc(i.name+' · '+i.mc+' '+kinds[i.kind])+'</option>').join('')+'</select>':''
  content.innerHTML='<div class="row spread modTools">'+tabs({local:'本地模组',online:'Modrinth',curse:'CurseForge'},modTab,'mod-tab')+
    select+'</div><section id="modBody" class="stack"></section>'
  const body=$('#modBody')
  if(modTab==='curse')return curseSettings(body)
  if(!entry){
    body.innerHTML='<p class="hint">请先创建一个 Fabric、Forge 或 NeoForge 实例，再选择要安装的模组。</p>'+addButton
    return
  }
  $('#modTarget').onchange=async e=>{
    e.target.disabled=true
    try{update(await call('select',e.target.value));modFilters.page=0}
    catch(err){fail(err)}
    if(page==='mods')go('mods')
  }
  if(entry.kind==='Vanilla'){
    body.innerHTML='<div class="surface stack"><h2>当前实例是原版</h2><p class="hint">原版不会加载模组。可在上方切换到已安装的模组实例，或新建一个 Fabric、Forge、NeoForge 实例。</p>'+
      '<button id="newModInstance" class="primary">'+icon('plus')+'新建模组实例</button></div>'
    $('#newModInstance').onclick=()=>go('download')
    return
  }
  if(modTab==='online')return searchMods(body,entry)
  return localMods(body,entry)
}

async function curseSettings(body){
  body.innerHTML='<div class="surface stack"><div class="row spread"><h2>CurseForge</h2><small id="keyStatus">读取配置…</small></div>'+
    '<p class="hint">此处仅保存下载源配置，搜索和下载暂未接入。Modrinth 可以直接使用。</p>'+
    '<label class="col">CurseForge API Key<input type="password" autocomplete="off" spellcheck="false" maxlength="512" id="curseKey" placeholder="输入你自己的 API Key"></label>'+
    '<small>密钥使用 Windows 本机加密保存，不会发送给 Modrinth。</small>'+
    '<div class="row spread"><button id="clearCurse" class="text" hidden>清除密钥</button><button id="saveCurse" class="primary" disabled>保存配置</button></div></div>'
  const key=$('#curseKey'),save=$('#saveCurse'),remove=$('#clearCurse'),info=$('#keyStatus')
  const status=stored=>{
    key.value=''
    key.placeholder=stored?'已保存。输入新密钥可替换':'输入你自己的 API Key'
    info.textContent=stored?'本机已保存 · 未启用':'未配置'
    remove.hidden=!stored
    key.disabled=remove.disabled=false
    remove.textContent='清除密钥'
    save.disabled=true
  }
  key.oninput=()=>save.disabled=!key.value.trim()
  const apply=async value=>{
    save.disabled=key.disabled=remove.disabled=true
    try{status(await call('curseSave',value));notify(value?'已加密保存在本机':'已清除本机密钥')}
    catch(e){fail(e);key.disabled=remove.disabled=false;key.oninput()}
  }
  save.onclick=()=>apply(key.value)
  remove.onclick=()=>{
    if(remove.textContent==='清除密钥'){remove.textContent='确认清除';return}
    apply(null)
  }
  try{status(await call('curseConfigured'))}catch(e){modError(body,e,()=>curseSettings(body))}
}
async function localMods(body,entry){
  const locked=state.job||state.running?'disabled':''
  body.innerHTML='<div class="row modActions"><button class="primary" data-mod-tab="online">'+icon('download')+'下载模组</button>'+
    '<button class="subtle" data-action="import" '+locked+'>添加本地模组</button><button class="subtle" data-folder="mods">'+icon('folder')+'目录</button>'+
    '<button id="modUpdates" class="text" hidden>检查更新</button><button class="text" data-go="mods">刷新</button></div>'+
    '<div id="files" class="stack">'+modWait('读取实例模组…')+'</div>'
  if(state.job==='mods'){$('#files').innerHTML=modWait('正在安装，完成后将自动刷新…');return}
  const files=$('#files'),check=$('#modUpdates')
  try{
    const [names,managed]=await Promise.all([call('mods',entry.id),call('modManaged',entry.id)])
    if(!body.isConnected)return
    const byName=new Map(managed.map(m=>[m.file,m]))
    const draw=(updates=[])=>{
      files.innerHTML=names.length?'<small>已安装 '+names.length+' 项 · '+managed.length+' 项来自 Modrinth</small>'+names.map(name=>{
        const mod=byName.get(name),newer=updates.find(m=>m.file===name)
        const enabled=!/\.disabled$/i.test(name)
        return '<div class="row surface modLocal"><span class="col flex"><strong class="truncate" title="'+esc(name)+'">'+
          esc(mod?mod.title+' · '+mod.number:name.replace(/\.disabled$/i,''))+'</strong>'+
          (mod?'<small class="truncate" title="'+esc(name)+'">'+esc(newer?.error||name)+'</small>':'')+'</span>'+
          (mod?'<button class="'+(newer?.id?'subtle':'text')+'" data-project="'+esc(mod.project)+'" data-release="'+esc(newer?.id||mod.version)+'">'+
          (newer?.id?'更新至 '+esc(newer.latest):'版本')+'</button>':'')+
          '<input type="checkbox" aria-label="启用 '+esc(name)+'" data-file="'+esc(name)+'" '+(enabled?'checked':'')+' '+locked+'></div>'
      }).join(''):'<div class="surface modEmpty"><h2>还没有模组</h2><p class="hint">从 Modrinth 搜索适配 '+esc(entry.mc+' '+entry.kind)+' 的模组，也可添加本地 JAR 文件。</p></div>'
      for(const button of files.querySelectorAll('[data-project]')){
        button.onclick=()=>modDetails(body,entry,button.dataset.project,button.dataset.release,()=>localMods(body,entry))
      }
    }
    draw()
    // The checkbox survives a toggle. Keep focus, scroll position and its CSS transition.
    files.onchange=async e=>{
      const box=e.target
      const file=box.dataset.file
      if(!file)return
      const next=file.endsWith('.disabled')?file.slice(0,-9):file+'.disabled'
      box.disabled=true
      try{
        await call('toggle',{id:entry.id,file})
        if(!box.isConnected)return
        const mod=byName.get(file)
        if(mod){
          byName.delete(file)
          mod.disabled=!box.checked
          mod.file=next
          byName.set(next,mod)
        }
        names[names.indexOf(file)]=next
        box.dataset.file=next
        const row=box.closest('.modLocal')
        row.querySelector('strong').title=next
        if(mod){
          const detail=row.querySelector('small')
          detail.textContent=detail.title=next
        }
        check.hidden=!managed.some(m=>!m.disabled)
      }catch(e){box.checked=!box.checked;fail(e)}
      finally{box.disabled=false}
    }
    check.hidden=!managed.some(m=>!m.disabled)
    check.onclick=async()=>{
      check.disabled=true;check.textContent='检查中…'
      try{
        const found=await call('modUpdates',entry.id)
        if(!check.isConnected)return
        draw(found)
        const count=found.filter(x=>x.id).length
        notify(count?'有 '+count+' 项正式版更新':found.length?'部分模组未能检查更新':'已启用的 Modrinth 模组暂无正式版更新')
      }catch(e){fail(e)}
      finally{check.disabled=false;check.textContent='检查更新'}
    }
  }catch(e){modError(body,e,()=>localMods(body,entry))}
}

function searchMods(body,entry,scroll=0){
  body.innerHTML='<div class="row modSearch"><input id="modQuery" class="flex" type="search" autocomplete="off" aria-label="搜索模组" placeholder="搜索 Modrinth，例如 投影、钠、JEI" maxlength="90" value="'+esc(modFilters.query)+'">'+
    '<select id="modCategory" aria-label="分类">'+modOptions(modCategories,modFilters.category)+'</select>'+
    '<select id="modSort" aria-label="排序">'+modOptions(modSort,modFilters.sort)+'</select>'+
    '<button class="primary" id="modSubmit">搜索</button></div>'+
    '<div class="row spread"><small id="hitCount"></small><div class="row pager"><button class="text" id="modPrev">上一页</button><span id="modPage"></span><button class="text" id="modNext">下一页</button></div></div>'+
    '<div class="modResults" id="hits"></div>'
  const input=$('#modQuery'),category=$('#modCategory'),sort=$('#modSort')
  const prev=$('#modPrev'),next=$('#modNext'),num=$('#modPage'),count=$('#hitCount'),hits=$('#hits')
  let sequence=0
  const load=async(n,fresh=false,position=0)=>{
    const seq=++sequence
    Object.assign(modFilters,{query:input.value.trim(),category:category.value,sort:sort.value,page:n})
    prev.disabled=next.disabled=true
    count.textContent='筛选 '+entry.mc+' · '+entry.kind
    num.textContent=''
    hits.innerHTML=modWait('正在搜索 Modrinth…')
    try{
      const r=await call('modSearch',{id:entry.id,...modFilters,fresh})
      if(seq!==sequence||!hits.isConnected)return
      count.textContent=[entry.mc+' '+entry.kind,r.keyword!==modFilters.query?r.keyword:'',r.total.toLocaleString('zh-CN')+' 个结果'].filter(Boolean).join(' · ')
      num.textContent=(r.page+1)+' / '+Math.max(1,Math.ceil(r.total/r.limit))
      prev.disabled=!r.page
      next.disabled=(r.page+1)*r.limit>=r.total||r.page>=999
      if(!r.hits.length){
        hits.innerHTML='<p class="hint modMessage">没有找到匹配的客户端模组。试试英文名称或切换分类。</p>'
        return
      }
      hits.innerHTML=r.hits.map(p=>'<button class="modCard surface" data-pick="'+esc(p.id)+'">'+projectIcon(p)+
        '<span class="col flex"><strong class="truncate">'+esc(p.title)+'</strong>'+
        '<span class="modDesc">'+esc(p.summary)+'</span>'+
        '<small class="truncate">'+esc(quantity(p.downloads))+' 次下载 · '+esc(p.author)+' · '+esc(p.updated)+'</small></span></button>').join('')
      for(const button of hits.querySelectorAll('[data-pick]')){
        button.onclick=()=>{
          const y=content.scrollTop
          modDetails(body,entry,button.dataset.pick,'',()=>searchMods(body,entry,y))
        }
      }
      content.scrollTop=position
    }catch(e){if(seq===sequence)modError(hits,e,()=>load(n,true))}
  }
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)load(0,true)}
  input.onsearch=()=>{if(!input.value)load(0)}
  $('#modSubmit').onclick=()=>load(0,true)
  category.onchange=sort.onchange=()=>load(0)
  prev.onclick=()=>load(Math.max(0,modFilters.page-1))
  next.onclick=()=>load(modFilters.page+1)
  load(modFilters.page,false,scroll)
}
async function modDetails(body,entry,project,preferred,back){
  content.scrollTop=0
  body.innerHTML='<div class="row spread"><button class="text" id="modBack">‹ 返回'+(modTab==='local'?'本地模组':'搜索结果')+'</button>'+
    '<button class="text" id="modSite">在 Modrinth 查看 ↗</button></div><div id="projectPage" class="stack">'+modWait('读取兼容版本…')+'</div>'
  $('#modBack').onclick=back
  $('#modSite').onclick=()=>call('modSite',project).catch(fail)
  const host=$('#projectPage')
  try{
    const p=await call('modInfo',{id:entry.id,project})
    if(!host.isConnected)return
    const summary='<div class="row modSummary">'+projectIcon(p)+'<div class="col flex"><h2 class="truncate">'+esc(p.title)+'</h2><small>'+
      esc(quantity(p.downloads))+' 次下载 · 更新于 '+esc(p.updated)+' · '+esc(p.license)+'</small><p>'+esc(p.summary)+'</p></div></div>'
    if(!p.versions.length){
      host.innerHTML=summary+'<p class="hint">这个项目没有同时匹配 '+esc(entry.mc+' '+entry.kind)+' 的可用 JAR，请返回选择其他项目。</p>'
      return
    }
    host.innerHTML=summary+(p.side==='unknown'?'<small class="modWarning">作者未标明客户端支持情况，安装前请核对项目说明。</small>':'')+'<div class="row spread"><label class="flex col">模组版本<select id="modVersion">'+p.versions.map(v=>
      '<option value="'+esc(v.id)+'">'+esc(v.number)+' · '+modTypes[v.type]+' · '+esc(v.date)+'</option>').join('')+'</select></label>'+
      '<span class="badge best">'+esc(entry.mc+' · '+entry.kind)+'</span></div>'+
      '<div id="modPlan" class="stack"></div><details class="modDetails"><summary>此版本更新记录</summary><p id="modNotes"></p></details>'+
      (p.gallery.length?'<details class="modDetails"><summary>项目截图 · '+p.gallery.length+'</summary><div class="gallery">'+
        p.gallery.map(src=>'<img alt="项目截图" loading="lazy" referrerpolicy="no-referrer" src="'+esc(src)+'">').join('')+'</div></details>':'')
    const select=$('#modVersion'),plan=$('#modPlan'),notes=$('#modNotes')
    if(p.versions.some(v=>v.id===preferred))select.value=preferred
    let sequence=0
    select.onchange=async()=>{
      const seq=++sequence
      const version=select.value
      notes.textContent=p.versions.find(v=>v.id===version)?.changes||'作者未提供更新说明。'
      plan.innerHTML=modWait('匹配必需前置与本地文件…')
      try{
        const result=await call('modPreview',{id:entry.id,project,version})
        if(seq!==sequence||!plan.isConnected)return
        drawPlan(plan,entry,p,result,select)
      }catch(e){if(seq===sequence)modError(plan,e,()=>select.onchange())}
    }
    select.onchange()
  }catch(e){modError(host,e,()=>modDetails(body,entry,project,preferred,back))}
}
function drawPlan(plan,entry,project,result,select){
  const {items,optional,token}=result
  const needed=items.filter(n=>n.action!=='keep')
  const replacing=items.some(n=>n.action==='replace')
  const testing=items.some(n=>n.type!=='release')
  const label={install:'下载',replace:'替换',keep:'已安装'}
  const message=[items.length>1&&needed.length?'会按模组声明校正未锁定的前置版本。':'',optional?'不安装 '+optional+' 项可选前置。':'',testing?'包含测试版，请确认兼容性。':'',
    replacing?'替换前会将旧文件备份到实例的 polaris-mods 目录。':''].join('')
  const title=!needed.length?'已安装':replacing?'确认替换并安装':needed.length>1?'安装模组和前置':'安装到当前实例'
  plan.innerHTML='<div class="surface stack planList">'+items.map((n,i)=>
    '<div class="row"><span class="badge '+(i?'normal':'best')+'">'+(i?'必需前置':'主模组')+'</span>'+
    '<span class="col flex"><strong class="truncate" title="'+esc(n.file)+'">'+esc(n.title)+' · '+esc(n.number)+'</strong>'+
    (n.old?'<small class="truncate" title="'+esc(n.old)+'">替换 '+esc(n.old)+'</small>':'')+'</span>'+
    (n.type!=='release'?'<span class="badge test">'+modTypes[n.type]+'</span>':'')+
    '<small>'+label[n.action]+(n.action==='keep'?'':' · '+bytesLabel(n.size))+'</small></div>').join('')+'</div>'+
    (message?'<small class="modWarning">'+esc(message)+'</small>':'')+
    '<div class="row spread"><small class="flex truncate" title="'+esc(entry.name)+'">'+esc(entry.name)+(needed.length?' · 共 '+bytesLabel(needed.reduce((sum,x)=>sum+x.size,0)):'')+'</small>'+
    '<button class="primary" id="installMod" '+(!needed.length||state.job||state.running?'disabled':'')+'>'+icon(needed.length?'download':'check')+title+'</button></div>'+
    (state.running||state.job?'<p class="hint">请先退出游戏或等待当前任务结束，再打开版本详情。</p>':'')
  $('#installMod').onclick=async e=>{
    e.currentTarget.disabled=select.disabled=true
    try{
      const done=await call('modInstall',{id:entry.id,token})
      update(done.updated)
      if(done.review){
        notify(done.reason+'。请核对调整后的清单。')
        if(plan.isConnected){
          select.disabled=false
          drawPlan(plan,entry,project,done.review,select)
        }
        return
      }
      if(page==='mods'&&plan.isConnected&&entry.id===state.selected){modTab='local';go('mods')}
      notify('已安装 '+project.title+' · 写入 '+done.written+' 个文件'+(done.adjusted.length?'，已匹配 '+done.adjusted.join('、'):''))
    }catch(err){
      fail(err)
      if(plan.isConnected){select.disabled=false;select.onchange()}
    }
  }
}
document.addEventListener('error',e=>{
  if(e.target instanceof HTMLImageElement&&e.target.closest('#modBody'))e.target.hidden=true
},true)
