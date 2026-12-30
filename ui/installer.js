'use strict'
const loaderImage=kind=>kind==='Custom'?'mark.svg':'loaders/'+(Object.hasOwn(kinds,kind)?kind:'Vanilla')+'.svg'
const loaderIcon=kind=>'<img class="loader-icon" alt="" src="'+loaderImage(kind)+'">'
const versionBadge=row=>{
  const style={'推荐版':'best','测试版':'test','最新版':'latest'}[row.label]||'normal'
  return '<span class="badge '+style+'">'+esc(row.label)+'</span>'
}

function installerSlide(element,direction){
  if(state.settings.motion==='off'||matchMedia('(prefers-reduced-motion:reduce)').matches)return
  element.animate([{opacity:.25,transform:'translateX('+direction*14+'px)'},{opacity:1,transform:'none'}],
    {duration:210,easing:getComputedStyle(document.documentElement).getPropertyValue('--ease').trim()})
}

// A fresh visit always opens the Minecraft catalogue. Stepping back reuses the
// list, filter and scroll position, without carrying a loader to a different game.
function downloads(){
  content.innerHTML='<div id="installer"></div>'
  const host=$('#installer')
  let games=[],query='',test=false,limit=40,scroll=0,customName=null,previous=''
  const alive=()=>host.isConnected&&page==='download'
  function versions(back=false){
    host.innerHTML='<section id="versionPicker" class="stack">'+
      '<div class="row spread"><h2>选择游戏版本</h2><button class="text compact" id="refresh">'+icon('refresh')+'刷新版本</button></div>'+
      '<div class="row catalog-filter"><label class="search-field flex">'+icon('search')+'<input type="search" id="gameQuery" autocomplete="off" placeholder="搜索版本号或玩法" aria-label="搜索版本号或玩法"></label>'+
      '<div class="tabs" role="group" aria-label="版本类型"><button id="releases">正式版</button><button id="previews">测试版</button></div></div>'+
      '<div id="mc" aria-label="Minecraft 版本"></div></section>'
    const pane=$('#versionPicker'),list=$('#mc'),search=$('#gameQuery'),refresh=$('#refresh')
    const releases=$('#releases'),previews=$('#previews')
    const row=g=>'<button class="game-option" data-mc="'+esc(g.id)+'" title="'+esc(g.note)+'">'+
      loaderIcon('Vanilla')+'<span class="game-number">'+esc(g.id)+'</span>'+versionBadge(g)+
      '<span class="game-use">'+esc(g.use||'')+'</span>'+icon('next')+'</button>'
    function display(){
      const needle=query.trim().toLowerCase()
      const matches=games.filter(g=>(g.label==='测试版')===test&&[g.id,g.use,g.label,g.latest?'最新版':''].some(x=>x?.toLowerCase().includes(needle)))
      const shown=matches.slice(0,limit)
      const picks=shown.filter(g=>g.label==='推荐版'),rest=shown.filter(g=>g.label!=='推荐版')
      const group=(title,entries)=>entries.length?'<section class="catalog-group"><h3>'+title+'</h3>'+entries.map(row).join('')+'</section>':''
      list.innerHTML=group('推荐版本',picks)+group(test?'快照与预发布版':'正式发布',rest)+
        (matches.length>shown.length?'<button class="text more-games" id="moreGames">显示更多版本</button>':'')+
        (!matches.length?'<p class="hint catalog-message">没有匹配的'+(test?'测试版':'正式版')+'，请更换关键词或切换版本类型。</p>':'')
      if(test)list.insertAdjacentHTML('afterbegin','<small class="preview-note">测试版仅安装原版，建议新建世界体验。</small>')
      for(const button of [releases,previews]){
        const selected=(button===previews)===test
        button.setAttribute('aria-pressed',String(selected))
        button.classList.toggle('active',selected)
      }
    }
    const refilter=()=>{limit=40;display();content.scrollTop=0}
    search.value=query
    search.oninput=()=>{query=search.value;refilter()}
    releases.onclick=()=>{test=false;refilter()}
    previews.onclick=()=>{test=true;refilter()}
    list.onclick=e=>{
      const button=e.target.closest('button')
      if(!button)return
      if(button.id==='moreGames'){
        const top=content.scrollTop
        limit+=50;display();content.scrollTop=top
        return
      }
      const game=games.find(g=>g.id===button.dataset.mc)
      if(!game)return
      scroll=content.scrollTop;previous=game.id
      build(game)
    }
    async function load(force){
      search.disabled=refresh.disabled=previews.disabled=releases.disabled=true
      list.innerHTML='<p class="row catalog-message"><span class="pulse"></span>正在读取 Minecraft 版本…</p>'
      try{
        const rows=await call('games',{kind:'Vanilla',refresh:force})
        if(!alive()||!pane.isConnected)return
        games=rows
        display()
        search.disabled=previews.disabled=releases.disabled=false
      }catch(e){
        if(!alive()||!pane.isConnected)return
        list.innerHTML='<p class="error catalog-message">'+esc(e.message)+'。请点击刷新版本重试。</p>'
      }finally{refresh.disabled=false}
    }
    refresh.onclick=()=>load(true)
    if(games.length)display()
    else load(false)
    if(back){
      content.scrollTop=scroll
      Array.from(list.querySelectorAll('[data-mc]')).find(el=>el.dataset.mc===previous)?.focus({preventScroll:true})
      installerSlide(pane,-1)
    }
  }

  function build(game){
    const mc=game.id,snapshot=game.label==='测试版'
    const loaderNames=['Fabric','Forge','NeoForge']
    host.innerHTML='<section id="buildPicker" class="stack">'+
      '<div class="row selected-game">'+loaderIcon('Vanilla')+'<div class="flex"><div class="row"><strong>'+esc(mc)+'</strong>'+versionBadge(game)+'</div>'+
      '<small>'+esc(game.use||(snapshot?'快照与预发布版':'Minecraft Java 版'))+'</small></div>'+
      '<button id="changeVersion" class="subtle">'+icon('back')+'更换版本</button></div>'+
      '<div class="row spread"><h2>选择模组加载器</h2><button class="text compact" id="reloadBuilds">'+icon('refresh')+'刷新列表</button></div>'+
      '<div class="loader-grid" role="group" aria-label="模组加载器">'+Object.entries(kinds).map(([key,label])=>
        '<button data-kind="'+key+'" aria-pressed="false">'+loaderIcon(key)+'<span>'+label+'</span><small></small></button>').join('')+'</div>'+
      '<div id="buildInfo" class="stack"><div class="row" id="buildSelect"><label for="loader">加载器版本</label>'+
      '<select id="loader" aria-describedby="info"></select><small id="latestBuild" class="badge latest" hidden></small></div>'+
      '<div id="info" class="hint" role="status"></div></div>'+
      '<div class="stack" id="installForm"><label class="col">实例名称<input id="name" autocomplete="off" maxlength="40" placeholder="为这个实例命名"></label>'+
      '<div id="javaBox" class="col"></div>'+
      '<div class="row spread install-footer"><small id="installSummary" class="truncate"></small><button class="primary" id="install" disabled>'+icon('download')+'下载并安装</button></div></div></section>'
    const pane=$('#buildPicker'),name=$('#name'),loader=$('#loader'),install=$('#install')
    const check=()=>alive()&&pane.isConnected
    const label=$('#info'),selectLabel=$('#buildSelect'),latestBuild=$('#latestBuild'),form=$('#installForm'),summary=$('#installSummary')
    const reload=$('#reloadBuilds'),choices=$$('.loader-grid [data-kind]')
    const results=new Map(),picked=new Map()
    let kind='Vanilla',javaPath=state.settings.java||'',javaOK=false
    $('#changeVersion').onclick=()=>versions(true)
    name.oninput=()=>{customName=name.value;updateInstall()}
    function suggestName(){
      if(customName!==null){name.value=customName;return}
      const base=mc+' '+kinds[kind]
      let candidate=base,n=2
      while(state.instances.some(i=>i.name===candidate))candidate=base+' ('+(n++)+')'
      name.value=candidate
    }
    function selection(){
      return results.get(kind)?.builds?.find(b=>b.id===loader.value)
    }
    function updateInstall(){
      const title=name.value.trim(),duplicate=state.instances.some(i=>i.name===title)
      const valid=kind==='Vanilla'||!!selection()
      install.disabled=!!(state.job||state.running||!valid||!javaOK||!title||duplicate)
      const reason=state.job?'请等待当前任务结束':state.running?'请先退出游戏':!title?'请填写实例名称':duplicate?'已有同名实例，请换个名称':''
      summary.textContent=reason||mc+' · '+kinds[kind]
      summary.title=summary.textContent
      summary.classList.toggle('error',!!reason)
    }
    function describe(){
      label.className='hint'
      const current=results.get(kind),selected=selection()
      if(kind==='Custom')label.innerHTML='<div class="client-preview">'+loaderIcon('Custom')+
        '<h2>自制客户端</h2><small>客户端待接入，暂时不能安装。</small></div>'
      else if(kind==='Vanilla')label.innerHTML='<div class="surface">仅安装 Minecraft 原版，不含模组加载器。<small>'+esc(game.note)+'</small></div>'
      else if(!current||current.loading)label.textContent='正在查找 '+mc+' 的 '+kind+' 版本…'
      else if(current.error){
        label.className='error'
        label.innerHTML=esc(current.error)+' <button class="text compact">重试</button>'
        label.querySelector('button').onclick=()=>readBuilds(kind,true)
      }else if(!current.builds.length)label.textContent=kind+' 暂无适配 '+mc+' 的构建，请选择其他加载器。'
      else if(!selected)label.textContent=picked.has(kind)?'之前选择的构建已不可用，请重新选择。':
        current.builds.every(b=>b.label==='测试版')?'仅有测试构建，请确认模组兼容性后手动选择。':
        '暂无符合条件的推荐版本，请按模组或整合包的要求手动选择。'
      else label.innerHTML=versionBadge(selected)+esc(selected.note)+(kind==='Fabric'?' 模组需要 Fabric API 时可在模组页安装。':'')
      updateInstall()
    }
    function showKind(next){
      kind=next
      for(const btn of choices)btn.setAttribute('aria-pressed',String(btn.dataset.kind===next))
      form.inert=next==='Custom'
      const builds=results.get(kind)?.builds||[]
      selectLabel.hidden=!builds.length
      const newest=builds.find(b=>b.latest)
      latestBuild.hidden=!newest
      latestBuild.textContent=newest?'最新版 '+newest.id:''
      latestBuild.title=latestBuild.textContent
      // An empty select otherwise picks the first (often newest) option.
      // Keep user choices on refresh, including a prompt if a build vanished.
      const chosen=picked.has(kind)?picked.get(kind):builds.find(b=>b.recommendation)?.id
      const matched=builds.some(b=>b.id===chosen)
      loader.innerHTML=(!matched&&builds.length?'<option value="" disabled>请选择加载器版本</option>':'')+
        builds.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.id)+' · '+esc(b.label)+'</option>').join('')
      loader.value=matched?chosen:''
      loader.disabled=!builds.length
      if(!form.inert)suggestName()
      describe()
    }
    function showAvailability(){
      for(const btn of choices){
        const k=btn.dataset.kind,res=results.get(k)
        const staticText=k==='Vanilla'?'无加载器':k==='Custom'?'待接入':''
        const available=res?.builds?.length>0
        const status=staticText||(snapshot?'仅正式版':res?.error?'读取失败':!res||res.loading?'检测中':available?'可安装':'暂无适配')
        btn.disabled=!staticText&&(snapshot||!!res?.builds&&!available)
        btn.querySelector('small').textContent=status
        btn.title=kinds[k]+' · '+status
      }
      reload.disabled=snapshot||[...results.values()].some(r=>r.loading)
      reload.hidden=snapshot
    }
    async function readBuilds(key,refresh){
      const result={loading:true}
      results.set(key,result)
      showAvailability()
      if(key===kind)showKind(key)
      try{result.builds=await call('loaders',{mc,kind:key,refresh})}
      catch(e){result.error=e.message||'加载器列表读取失败'}
      result.loading=false
      if(!check()||results.get(key)!==result)return
      showAvailability()
      if(key===kind)showKind(key)
    }
    function scan(refresh=false){
      if(!snapshot)for(const k of loaderNames)readBuilds(k,refresh)
    }
    loader.onchange=()=>{picked.set(kind,loader.value);describe()}
    for(const btn of choices)btn.onclick=()=>showKind(btn.dataset.kind)
    reload.onclick=()=>scan(true)
    install.onclick=async()=>{
      updateInstall()
      if(install.disabled||!check())return
      install.disabled=true
      const input={mc,kind,loader:kind==='Vanilla'?'':selection().id,name:name.value.trim(),javaPath}
      go('home')
      try{update(await call('install',input));notify('已安装并选中 '+input.name)}
      catch(e){fail(e)}
    }
    const java=$('#javaBox')
    java.innerHTML='<small>正在匹配 Java…</small>'
    call('requiredJava',mc).catch(()=>null).then(major=>{
      if(!check())return
      javaControl(java,javaPath,major,(path,ok)=>{
        if(!check())return
        javaPath=path;javaOK=ok;updateInstall()
      },true)
    })
    showAvailability();showKind('Vanilla');scan()
    content.scrollTop=0
    $('#changeVersion').focus({preventScroll:true})
    installerSlide(pane,1)
  }
  versions()
}
