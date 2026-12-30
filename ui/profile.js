'use strict'
let codeTimer
const microsoftGlyph='<span class="microsoft" aria-hidden="true"></span>'
const authPhases=['微软授权','Xbox 账号','游戏服务','游戏许可','Java 角色']
function phaseOf(stage){
  return {'验证 Xbox 账号':1,'登录 Minecraft 服务':2,'验证 Java 版许可':3,'读取 Java 版角色':4}[stage]||0
}
function phases(stage,failed=false){
  const at=phaseOf(stage)
  return '<ol class="auth-phases">'+authPhases.map((label,i)=>
    '<li class="'+(i<at?'complete':i===at?failed?'blocked':'checking':'')+'"'+(i===at?' aria-current="step"':'')+'>'+
    (i<at?icon('check'):'')+label+'</li>').join('')+'</ol>'
}

// Skin coordinates are in the 64px Java layout. Draw both the face and hat,
// keeping the same fallback if the profile has no skin or the CDN is offline.
function avatar(el){
  const ms=state.account,texture=state.profile?.texture
  const tag=ms?ms.name+'-'+(texture||''):'guest'
  if(el.dataset.player===tag)return
  el.dataset.player=tag
  el.classList.toggle('official',!!ms)
  el.textContent=ms?ms.name.slice(0,1).toUpperCase():''
  if(!ms){el.innerHTML=icon('person');return}
  if(!/^[0-9a-f]{32,64}$/i.test(texture))return
  const skin=new Image()
  skin.referrerPolicy='no-referrer'
  skin.onload=()=>{
    if(!el.isConnected||el.dataset.player!==tag||skin.naturalWidth!==64||![32,64].includes(skin.naturalHeight))return
    const face=document.createElement('canvas')
    face.width=face.height=8
    const ctx=face.getContext('2d')
    ctx.imageSmoothingEnabled=false
    for(const x of [8,40])ctx.drawImage(skin,x,8,8,8,0,0,8,8)
    el.replaceChildren(face)
  }
  skin.src='https://textures.minecraft.net/texture/'+texture
}
function renderIdentity(){
  const ms=state.account,header=$('.account'),quick=$('#quickLogin'),issue=state.profileIssue
  const name=ms?.name||'未登录'
  $('#player').textContent=name
  const status=state.job==='login'?'正在登录…':issue?.saved?'账号需验证':
    ms?(state.profile?.verified?'Microsoft 正版':'启动时验证'):issue?'登录未完成':state.accounts.length?'选择账号':'玩家档案'
  $('#identity').textContent=status
  header.dataset.source=state.job==='login'?'pending':issue?.saved||(!ms&&issue)?'issue':state.profile?.verified?'online':'guest'
  header.title=name+' · '+status+' · 查看玩家档案'
  avatar(header.querySelector('.avatar'))
  quick.hidden=!!state.job||(state.accounts.length>0&&!issue)
  quick.innerHTML=microsoftGlyph+(issue?'查看登录':'微软登录')
  quick.title=issue?'查看未完成的登录':'在浏览器中登录 Microsoft 账号'
}

function showAuthorization(data){
  clearInterval(codeTimer)
  $('#loginStage').textContent=data.stage
  $('#loginProgress').innerHTML=phases(data.stage)
  $('#verification').hidden=!data.code
  $('.code').textContent=data.code||''
  if(!data.code)return
  $('#verifyUrl').textContent=data.url
  $('#verifyNote').textContent=(data.copied?'设备码已复制。':'请复制设备码。')+(data.opened?'在微软网页粘贴并授权，随后回到这里等待角色验证。':'请打开微软验证页并输入此码。')
  const expiry=$('#expiry')
  function tick(){
    const left=Math.max(0,Math.ceil((data.expiresAt-Date.now())/1000))
    expiry.textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0')
    if(!left||!expiry.isConnected)clearInterval(codeTimer)
  }
  tick()
  codeTimer=setInterval(tick,1000)
}
async function startLogin(mode='new'){
  const quick=$('#quickLogin')
  if(state.job||quick.disabled)return
  quick.disabled=true
  if(page!=='account')go('account')
  $('#login').disabled=true
  try{
    update(await call('login',mode))
    if(page==='account')go(mode==='refresh'?'account':'home')
    if(state.account)notify((mode==='refresh'?'已更新角色 ':'已登录 Microsoft 正版 · ')+state.account.name)
  }catch(e){
    // The main process keeps the failed stage so it survives closing the panel.
    if(state.profileIssue){
      if(page==='account')go('account')
      else notify('登录未完成，点击右上角「查看登录」了解原因。')
    }else fail(e)
  }finally{
    quick.disabled=false
    if(page==='account'&&$('#login')&&!state.job)$('#login').disabled=false
  }
}
function loginWait(){
  content.innerHTML='<div id="loginProgress"></div><div class="row"><span class="pulse"></span><strong id="loginStage">正在连接 Microsoft…</strong></div>'+
    '<div id="verification" class="surface stack" hidden><div class="row spread"><span class="code"></span><small id="expiry"></small></div>'+
    '<p class="hint" id="verifyNote"></p><small id="verifyUrl"></small><div class="row"><button class="subtle" data-action="copyCode">复制设备码</button><button class="primary" data-action="verify">打开微软验证页</button></div></div>'+
    '<button class="text" id="stopLogin">取消登录</button>'
  $('#stopLogin').onclick=()=>call('cancel')
  showAuthorization(state.progress?.stage?state.progress:{stage:'正在连接 Microsoft…'})
}
function problemCard(){
  const issue=state.profileIssue
  if(!issue)return ''
  const retryable=issue.saved||state.canRetryLogin
  const title=issue.saved?'已保存的档案需要验证':phaseOf(issue.stage)>0?'微软已授权，游戏登录未完成':'微软登录未完成'
  return '<section id="loginIssue" class="surface stack" role="alert">'+
    '<div class="row spread"><h2>'+title+'</h2><button id="closeIssue" class="round" aria-label="清除本次登录状态">'+icon('x')+'</button></div>'+
    phases(issue.stage,true)+'<p class="hint">'+esc(issue.message)+'</p>'+
    (retryable?'<div class="row spread"><small>'+(issue.saved?'已保留原有角色资料。':'本次授权最多保留 10 分钟，退出后需重新登录。')+'</small><button class="subtle" id="retryLogin">重试验证</button></div>':'')+
    '</section>'
}
function profileCard(){
  const ms=state.account,profile=state.profile||{}
  if(!ms&&!state.accounts.length)return ''
  const verified=ms&&profile.verified&&!state.profileIssue?.saved
  const title=verified?'Microsoft 正版':'Microsoft 账号'
  const current='<select id="profile" aria-label="切换玩家档案">'+
    (ms?'':'<option value="" selected disabled>选择已保存的角色</option>')+
    state.accounts.map(n=>'<option value="'+esc(n)+'" '+(n===ms?.name?'selected':'')+'>'+esc(n)+'</option>').join('')+'</select>'
  const status=ms?(state.profileIssue?.saved?'需要重新验证':verified?'已验证':'已保存，启动时验证'):'尚未选择'
  let details=''
  if(ms){
    const id=String(profile.id||'').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')
    const model=profile.model==='SLIM'?'纤细手臂':profile.model==='CLASSIC'?'经典手臂':''
    const date=Number.isFinite(profile.verifiedAt)?new Date(profile.verifiedAt).toLocaleString('zh-CN',{hour12:false}):''
    details='<div class="profile-meta"><div class="row"><small>UUID</small><code id="profileUuid">'+esc(id||'刷新角色后显示')+'</code></div>'+
      '<small>'+esc(['Java 版',model,profile.cape&&'披风 · '+profile.cape].filter(Boolean).join(' · '))+'</small>'+
      (date?'<small>上次验证 '+esc(date)+'</small>':'')+'</div>'
  }
  return '<section id="profileCard" class="surface stack"><div class="row"><span class="avatar" aria-hidden="true"></span>'+
    '<div class="col flex"><div class="row"><span class="profile-type '+(verified?'online':'')+'">'+title+'</span><small id="profileStatus">'+status+'</small></div>'+current+'</div></div>'+details+'</section>'
}
function account(){
  if(state.job==='login')return loginWait()
  const ms=state.account,stored=state.accounts.length>0
  content.innerHTML=problemCard()+profileCard()+
    (ms?'<div class="row spread profile-actions"><button class="subtle" id="syncProfile">'+icon('refresh')+'刷新角色</button><button class="subtle" id="deselect" title="保留已保存的账号，停止使用当前角色">取消选择</button><button class="text" id="forget">移除此账号</button></div>':'')+
    (stored||state.profileIssue?'<hr>':'')+
    '<div class="row spread"><h2>'+(stored?'管理 Microsoft 账号':'Microsoft 正版登录')+'</h2><button class="text compact" id="configToggle" aria-controls="configBox" aria-expanded="false">登录设置</button></div>'+
    '<div id="configBox" class="stack surface" hidden><label class="col">应用客户端 ID<input id="client" autocomplete="off" spellcheck="false" value="'+esc(state.clientId)+'"></label>'+
    '<small>默认使用 PolarisLauncher 的内置 ID。更改只影响新授权，已有账号仍使用原配置。</small>'+
    '<div class="row spread"><button class="text" id="resetClient">恢复内置 ID</button><button class="subtle" id="saveClient">保存配置</button></div></div>'+
    '<button class="'+(stored?'subtle':'primary')+'" id="login">'+microsoftGlyph+(state.profileIssue?'重新登录 Microsoft 账号':stored?'添加 Microsoft 账号':'登录 Microsoft 账号')+'</button>'+
    (!stored&&!state.profileIssue?'<p class="hint">首次登录会复制设备码并打开微软验证页。请使用拥有 Java 版的账号授权。每次启动游戏前都会联网验证游戏许可和角色。</p>':'')+
    (state.customClient?'<small>新授权使用自定义应用 ID。</small>':'')+
    '<small>PolarisLauncher 是独立开发的第三方启动器，与 Mojang 和 Microsoft 无关联，也未获其官方背书。</small>'
  if(stored)avatar($('#profileCard .avatar'))
  const switchTo=async name=>{
    try{update(await call('switchAccount',name));if(page==='account')go('account')}
    catch(e){if(page==='account')go('account');fail(e)}
  }
  if(stored)$('#profile').onchange=e=>switchTo(e.target.value)
  if(ms){
    $('#deselect').onclick=()=>switchTo('')
    $('#syncProfile').onclick=()=>startLogin('refresh')
    $('#forget').onclick=async e=>{
      const button=e.currentTarget
      if(!button.dataset.confirm){
        button.dataset.confirm='yes';button.textContent='确认移除'
        return
      }
      try{update(await call('logout',ms.name));if(page==='account')go('account');notify('已移除本机授权记录')}
      catch(err){fail(err)}
    }
  }
  if($('#retryLogin'))$('#retryLogin').onclick=()=>startLogin(state.profileIssue.saved?'refresh':'retry')
  if($('#closeIssue'))$('#closeIssue').onclick=async()=>{
    try{update(await call('clearLoginIssue'));if(page==='account')go('account')}catch(e){fail(e)}
  }
  $('#configToggle').onclick=()=>{
    $('#configBox').hidden=!$('#configBox').hidden
    $('#configToggle').setAttribute('aria-expanded',String(!$('#configBox').hidden))
    if($('#configBox').hidden){
      $('#client').value=state.clientId
      $('#login').disabled=!!state.job
    }else $('#client').focus()
  }
  const configure=async value=>{
    try{
      update(await call('authConfig',value))
      if(page==='account')go('account')
      notify(state.customClient?'已保存自定义应用 ID':'已恢复内置 ID')
    }catch(e){fail(e)}
  }
  $('#saveClient').onclick=()=>configure($('#client').value)
  $('#resetClient').onclick=()=>configure(null)
  $('#client').oninput=()=>$('#login').disabled=!!state.job||$('#client').value.trim()!==state.clientId
  $('#login').onclick=()=>startLogin()
  if(state.job)for(const control of content.querySelectorAll('button,select,input'))control.disabled=true
}
