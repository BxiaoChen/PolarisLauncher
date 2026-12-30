const {MicrosoftAuthenticator}=require('@xmcl/user')
const {setTimeout:wait}=require('node:timers/promises')
const fs=require('node:fs/promises')
const path=require('node:path')
const {writeJSON}=require('./storage.cjs')
// PolarisLauncher's public Entra application ID. Desktop device grants have no client secret.
const defaultClientId='88a37513-2f8b-41b8-9434-bfcd41a2229e'
const scope='XboxLive.signin offline_access'
const endpoint='https://login.microsoftonline.com/consumers/oauth2/v2.0/'
function parseClientId(value){
  const id=typeof value==='string'?value.trim().toLowerCase():''
  return /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(id)?id:null
}
const authFetch=(url,init)=>fetch(url,{...init,redirect:'error'})
// Keep the HTTP status for actionable errors and accept application/json with
// parameters. The bundled MojangClient rejects a charset on a valid profile.
async function minecraftJSON(route,token,signal){
  const response=await authFetch('https://api.minecraftservices.com/'+route,{
    headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal,cache:'no-store'
  })
  if(response.status!==200){
    await response.body?.cancel()
    throw Object.assign(new Error('游戏服务请求失败'),{status:response.status})
  }
  if(response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()!=='application/json'){
    await response.body?.cancel()
    throw new Error('游戏服务响应格式错误')
  }
  return response.json()
}
const getProfile=(token,signal)=>minecraftJSON('minecraft/profile',token,signal)
const getEntitlements=(token,signal)=>minecraftJSON('entitlements/mcstore',token,signal)
// A Java profile, a Bedrock purchase or a subscription name alone cannot
// establish current Java access. Only accept an explicit Java entitlement.
const javaItems=new Set(['game_minecraft','product_minecraft'])

// Only the main process holds these one-use permits. Neither saved account
// metadata nor a renderer-supplied object can authorize a game process.
const grants=new WeakMap()
function consumeLaunch(grant){
  const entry=grants.get(grant)
  grants.delete(grant)
  function check(){
    if(!entry||entry.owner.session!==entry.session||entry.owner.current?.id!==entry.session.id||
        Date.now()>=entry.until||entry.signal.aborted)throw new Error('请先登录并验证 Minecraft Java 版游戏许可')
  }
  check()
  return {session:entry.session,check}
}
function cosmetics(profile){
  const active=list=>Array.isArray(list)?list.find(v=>v?.state==='ACTIVE'):undefined
  const skin=active(profile.skins),cape=active(profile.capes)
  // Only a texture id, not a network address supplied by an account file.
  const texture=/^https?:\/\/textures\.minecraft\.net\/texture\/([0-9a-f]{32,64})$/i.exec(skin?.url)?.[1]
  const model=['CLASSIC','SLIM'].includes(skin?.variant)?skin.variant:undefined
  return {texture,model,cape:typeof cape?.alias==='string'?cape.alias.slice(0,60):undefined}
}
function verificationPage(uri){
  const url=new URL(uri)
  if(url.protocol!=='https:'||!['microsoft.com','www.microsoft.com','login.microsoftonline.com','login.live.com'].includes(url.hostname)
    ||url.port||url.username||url.password)throw new Error('微软验证地址异常，未打开网页')
  return url.href
}
async function post(method,params,signal) {
  let response,data
  try{
    response=await authFetch(endpoint+method,{method:'POST',body:new URLSearchParams(params),
      signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])})
    data=await response.json()
  }catch{
    signal.throwIfAborted()
    throw new Error('无法连接 Microsoft 登录服务，请检查网络并重试')
  }
  const errors={
    authorization_declined:'已拒绝此次授权',access_denied:'已取消微软授权',
    expired_token:'设备码已过期，请重新登录',invalid_grant:'登录已过期，请重新授权',
    invalid_client:'应用 ID 无效，或应用未允许公共客户端授权',
    unauthorized_client:'请确认应用支持个人 Microsoft 账号和公共客户端设备授权'
  }
  if(data.error&&!['authorization_pending','slow_down'].includes(data.error))throw new Error(errors[data.error]||'Microsoft 授权失败，请重新登录')
  if(!response.ok&&!data.error)throw new Error('Microsoft 登录服务暂时不可用')
  return data
}
class Accounts {
  constructor(root,storage,services={}) {
    this.storage=storage
    this.file=path.join(root,'account.json')
    this.current=null
    this.records=[]
    this.clientId=defaultClientId
    this.session=null
    this.device=null
    this.post=services.post||post
    this.sleep=services.wait||wait
    this.auth=services.auth||new MicrosoftAuthenticator({fetch:authFetch})
    this.api={getProfile,getEntitlements,...services.api}
    this.pending=null
  }
  async open(){
    let stored
    try{stored=JSON.parse(await fs.readFile(this.file,'utf8'))}
    catch(e){if(e.code==='ENOENT')return;throw e}
    // Accept the original single-account file without rewriting it on startup.
    this.clientId=parseClientId(stored.clientId)||defaultClientId
    this.records=stored.accounts||(stored.name&&stored.secret?[stored]:[])
    // An old local selection or a missing saved name means signed out.
    // Never silently switch to a different account.
    this.current=stored.selected==null?this.records[0]||null:
      this.records.find(a=>a.name===stored.selected)||null
  }
  async persist(records,selected,clientId=this.clientId){
    // Only pin an explicit override. Each saved grant retains the ID that issued it.
    await writeJSON(this.file,{clientId:clientId===defaultClientId?'':clientId,selected:selected?.name||'',accounts:records})
    this.clientId=clientId
    this.records=records
    if(selected!==this.current)this.session=null
    this.current=selected
  }
  get publicInfo(){return this.current?{name:this.current.name,clientId:this.current.clientId}:null}
  get profile(){
    if(!this.current)return null
    const {id,texture,model,cape,verifiedAt}=this.current
    return {id,model,cape,verifiedAt,texture:/^[a-f0-9]{32,64}$/i.test(texture)?texture:undefined,
      verified:!!this.session&&this.session.id===id&&this.session.expires>Date.now()}
  }
  // A partially completed sign-in may be retried in the same process. Never
  // persist or forward this grant to the renderer until a Java profile exists.
  get canRetry(){return !!this.pending&&this.pending.until>Date.now()&&this.pending.clientId===this.clientId}
  clearPending(){
    clearTimeout(this.pendingTimer)
    this.pending=null
  }
  get choices(){return this.records.map(a=>a.name)}
  get customClient(){return this.clientId!==defaultClientId}
  async configure(value){
    const id=value===null?defaultClientId:parseClientId(value)
    if(!id)throw new Error('应用客户端 ID 格式不正确，请填写有效的 ID 或恢复内置配置')
    await this.persist(this.records,this.current,id)
    this.clearPending()
  }
  async select(name){
    const selected=name?this.records.find(a=>a.name===name):null
    if(name&&!selected)throw new Error('账号已移除，请重新添加')
    await this.persist(this.records,selected)
    this.clearPending()
  }
  async logout(name=this.current?.name){
    if(!name||!this.choices.includes(name))throw new Error('请先选择要移除的账号')
    await this.persist(this.records.filter(a=>a.name!==name),this.current?.name===name?null:this.current)
    this.clearPending()
  }
  async login(signal,notify,open=async()=>({})) {
    this.clearPending()
    const clientId=this.clientId
    if(!this.storage.isEncryptionAvailable())throw new Error('无法使用 Windows 加密存储，已停止登录')
    notify({stage:'正在获取设备码'})
    const data=await this.post('devicecode',{client_id:clientId,scope},signal)
    const end=Date.now()+data.expires_in*1000
    if(!data.user_code||!data.device_code||!data.verification_uri||!Number.isFinite(end))throw new Error('微软登录响应不完整')
    signal.throwIfAborted()
    if(end<=Date.now())throw new Error('设备码已过期，请重新登录')
    this.device={code:data.user_code,url:verificationPage(data.verification_uri),expiresAt:end}
    try{
      const status=await open(this.device)
      signal.throwIfAborted()
      notify({...this.device,...status,stage:'等待微软网页授权'})
      let interval=Math.max(5,Number(data.interval)||5)
      while(Date.now()<end){
        await this.sleep(Math.min(interval*1000,end-Date.now()),null,{signal})
        signal.throwIfAborted()
        if(Date.now()>=end)break
        const result=await this.post('token',{client_id:clientId,grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:data.device_code},signal)
        if(result.error==='slow_down')interval+=5
        if(!result.error){
          this.device=null
          const ttl=Math.min(600,Number(result.expires_in)||600)*1000
          if(!result.access_token||!result.refresh_token||ttl<=0)throw new Error('Microsoft 未返回完整授权，请重新登录')
          this.pending={clientId,access_token:result.access_token,refresh_token:result.refresh_token,until:Date.now()+ttl}
          this.pendingTimer=setTimeout(()=>this.clearPending(),ttl).unref()
          return await this.retry(signal,notify)
        }
      }
      throw new Error('设备码已过期，请重新登录')
    }finally{this.device=null}
  }
  async retry(signal,notify){
    if(!this.canRetry){this.clearPending();throw new Error('本次授权已过期，请重新登录 Microsoft 账号')}
    try{
      signal.throwIfAborted()
      const session=await this.exchange(this.clientId,this.pending,signal,notify)
      this.clearPending()
      return session
    }finally{
      if(signal.aborted)this.clearPending()
    }
  }
  async exchange(clientId,ms,signal,notify=()=>{},previous=null) {
    signal.throwIfAborted()
    if(!ms.access_token||!ms.refresh_token)throw new Error('Microsoft 未返回完整授权，请重新登录')
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(60000)])
    let token,profile,xuid,step,expires
    try {
      notify({stage:step='验证 Xbox 账号'})
      const xbox=await this.auth.acquireXBoxToken(ms.access_token,deadline)
      const {Token,DisplayClaims}=xbox.minecraftXstsResponse
      notify({stage:step='登录 Minecraft 服务'})
      token=await this.auth.loginMinecraftWithXBox(DisplayClaims.xui[0].uhs,Token,deadline)
      if(typeof token?.access_token!=='string'||!token.access_token.trim()||token.access_token==='0'||
          !Number.isSafeInteger(token.expires_in)||token.expires_in<=90)throw new Error('登录响应不完整')
      expires=Date.now()+(token.expires_in-90)*1000
      if(!Number.isSafeInteger(expires))throw new Error('游戏授权有效期异常')
      notify({stage:step='验证 Java 版许可'})
      const entitlements=await this.api.getEntitlements(token.access_token,deadline)
      deadline.throwIfAborted()
      if(!Array.isArray(entitlements?.items)||entitlements.items.some(item=>typeof item?.name!=='string'))
        throw new Error('游戏许可响应不完整')
      if(!entitlements.items.some(item=>javaItems.has(item.name)))
        throw Object.assign(new Error(),{code:'NO_JAVA_LICENSE'})
      notify({stage:step='读取 Java 版角色'})
      profile=await this.api.getProfile(token.access_token,deadline)
      deadline.throwIfAborted()
      if(typeof profile?.id!=='string'||!/^[a-f0-9]{32}$/i.test(profile.id)||
          typeof profile.name!=='string'||!/^[a-zA-Z0-9_]{1,16}$/.test(profile.name))throw new Error('角色信息不完整')
      if(previous?.id&&previous.id.toLowerCase()!==profile.id.toLowerCase())
        throw Object.assign(new Error(),{code:'PROFILE_MISMATCH'})
      xuid=DisplayClaims.xui[0].xid||xbox.liveXstsResponse?.DisplayClaims.xui[0].xid
    } catch(e) {
      signal.throwIfAborted()
      if(deadline.aborted)throw new Error(step+'超时，请检查网络后重试')
      const status=Number(e.status),network=['ECONNRESET','ECONNREFUSED','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT'].includes(e.cause?.code)
      if(network||e.message==='fetch failed')throw new Error(step+'时无法连接服务，请检查网络后重试。')
      if(status===429||status>=500)throw new Error(step+'暂时不可用（'+status+'），请稍后重试。')
      if(step==='登录 Minecraft 服务'&&status===403)throw new Error('Minecraft 服务拒绝了登录（403）。请确认当前应用已获准访问 Minecraft Java 版服务。')
      if(step==='验证 Java 版许可'){
        if(e.code==='NO_JAVA_LICENSE')throw new Error('此账号未返回 Minecraft Java 版许可。请检查购买记录或订阅状态，或切换到拥有 Java 版的账号。')
        if(status===401)throw new Error('验证游戏许可时授权已失效（401），请重新登录。')
        if(status===403)throw new Error('Minecraft 拒绝查询游戏许可（403），请检查账号和应用权限。')
        throw new Error('无法确认 Minecraft Java 版许可，请稍后重试。')
      }
      if(step==='读取 Java 版角色'&&e.code==='PROFILE_MISMATCH')throw new Error('返回的 Java 角色与所选账号不一致，请重新登录。')
      if(step==='读取 Java 版角色'&&status===404)throw new Error('找不到 Java 版角色（404）。请确认账号拥有 Java 版并已在官网创建角色。')
      if(step==='读取 Java 版角色'&&status===401)throw new Error('Minecraft 授权已失效（401），请重新登录。')
      if(step==='读取 Java 版角色'&&status===403)throw new Error('Minecraft 拒绝读取 Java 版角色（403）。请核对游戏账号和应用权限。')
      const hint={
        '验证 Xbox 账号':'请确认已创建 Xbox 档案，并检查账号的家庭设置。',
        '登录 Minecraft 服务':'请检查网络和当前应用的 Minecraft 服务权限。',
        '读取 Java 版角色':'请确认已购买 Java 版并创建角色。'
      }
      throw new Error(step+'失败。'+hint[step])
    }
    signal.throwIfAborted()
    if(expires<=Date.now())throw new Error('游戏授权已过期，请重新登录')
    if(previous&&this.current!==previous)throw new Error('所选账号已改变，请重新验证')
    const next={id:profile.id,clientId,name:profile.name,verifiedAt:Date.now(),...cosmetics(profile)}
    try{
      next.secret=this.storage.encryptString(ms.refresh_token).toString('base64')
      const rest=this.records.filter(a=>a!==previous&&a.id!==profile.id&&a.name!==profile.name)
      await this.persist([next,...rest],next,previous?this.clientId:clientId)
    }catch{throw new Error('已读取 Java 版角色，保存档案失败。请检查 Windows 加密存储和数据目录写入权限。')}
    this.session=Object.freeze({clientId,id:profile.id,name:profile.name,xuid,token:token.access_token,expires})
    return this.session
  }
  async resolve(signal,{notify}={}) {
    // Refresh online on every launch and manual recheck, even within the
    // previous token's lifetime. A failed refresh invalidates the old session.
    this.session=null
    signal.throwIfAborted()
    if(!this.current)throw new Error('请先登录拥有 Minecraft Java 版的 Microsoft 账号')
    notify?.({stage:'刷新 Microsoft 授权'})
    const selected=this.current
    const {clientId=this.clientId,secret}=selected
    let refresh
    try{refresh=this.storage.decryptString(Buffer.from(secret,'base64'))}
    catch{throw new Error('无法解密本机档案，请重新添加 Microsoft 账号')}
    const data=await this.post('token',{client_id:clientId,scope,grant_type:'refresh_token',refresh_token:refresh},signal)
    if(this.current!==selected)throw new Error('所选账号已改变，请重新验证')
    return this.exchange(clientId,{...data,refresh_token:data.refresh_token||refresh},signal,notify,selected)
  }
  async authorizeLaunch(signal,notify){
    const session=await this.resolve(signal,{notify})
    signal.throwIfAborted()
    const grant=Object.freeze({})
    grants.set(grant,{owner:this,session,signal,until:Math.min(session.expires,Date.now()+60000)})
    return grant
  }
}
module.exports={Accounts,verificationPage,consumeLaunch}
