const {app, BrowserWindow, ipcMain, shell, dialog, safeStorage, session, clipboard} = require('electron')
const path=require('node:path')
const fs=require('node:fs')
const fsp=fs.promises
const {once}=require('node:events')
const {Library,settings,cleanName}=require('./core/library.cjs')
const {Accounts}=require('./core/auth.cjs')
const {gameChannels}=require('./core/catalog.cjs')
const {ModStore}=require('./core/mod-store.cjs')
const {apiID}=require('./core/modrinth.cjs')
const {Providers}=require('./core/providers.cjs')

const root=app.isPackaged ? path.join(path.dirname(process.execPath),'PolarisData') :
  path.join(__dirname,process.argv.includes('--test-ui')?'.scratch/ui':'.local')
const profile=path.join(root,'desktop')
fs.mkdirSync(profile,{recursive:true})
app.setPath('userData',profile)
app.setAppUserModelId('PolarisLauncher.Desktop')
const library=new Library(root)
const accounts=new Accounts(root,safeStorage)
const modStore=new ModStore(library)
const providers=new Providers(root,safeStorage)
let win,job,game,quitting=false,profileIssue=null
const send=(event,value)=>{if(win && !win.isDestroyed())win.webContents.send(event,value)}
function state() {
  return {...library.data,account:accounts.publicInfo,accounts:accounts.choices,clientId:accounts.clientId,customClient:accounts.customClient,
    profile:accounts.profile,profileIssue,canRetryLogin:accounts.canRetry,
    running:!!game,job:job?.type||'',progress:job?.last}
}
function clearIssue(){
  accounts.clearPending()
  profileIssue=null
}
async function authenticate(mode,signal,notify){
  const saved=mode==='refresh'||mode==='launch'
  if(mode!=='launch')profileIssue=null
  let stage=saved?'刷新 Microsoft 授权':'正在获取设备码'
  const report=value=>{stage=value.stage;notify(mode==='launch'?{title:stage}:value)}
  try{
    if(saved){
      const result=mode==='launch'?await accounts.authorizeLaunch(signal,report):await accounts.resolve(signal,{notify:report})
      if(profileIssue?.saved)profileIssue=null
      return result
    }
    if(mode==='retry')return await accounts.retry(signal,report)
    return await accounts.login(signal,report,async device=>{
      let copied=false,opened=false
      try{clipboard.writeText(device.code);copied=true}catch{}
      try{await shell.openExternal(device.url);opened=true}catch{}
      return {copied,opened}
    })
  }catch(e){
    if(!signal.aborted)profileIssue={stage,saved,message:e.message}
    throw e
  }
}
async function busy(type,fn){
  if(job) throw new Error('请等待当前任务完成')
  if(game && type!=='login') throw new Error('请先退出正在运行的游戏')
  const control=new AbortController()
  job={type,control}
  let last=0
  const progress=data=>{
    if(job?.control!==control) return
    job.last=data
    if(Date.now()-last>90 || !data.done || data.total===data.done){
      last=Date.now()
      send('progress',data)
    }
  }
  send('state',state())
  try {await fn(control.signal,progress)}
  catch(e) { if(control.signal.aborted) throw new Error(type==='install'?'已取消，下载完成的文件可在下次安装时复用':'已取消');throw e }
  finally {
    job=null
    send('state',state())
    if(quitting)app.quit()
  }
  return state()
}
async function openFolder(p){
  await fsp.mkdir(p,{recursive:true})
  const err=await shell.openPath(p)
  if(err) throw new Error(err)
}
async function launchGame(signal,progress) {
  const instance=library.get()
  if(!accounts.current)throw new Error('请先登录拥有 Minecraft Java 版的 Microsoft 账号')
  progress({title:'准备玩家档案'})
  const grant=await authenticate('launch',signal,progress)
  signal.throwIfAborted()
  progress({title:'检查运行环境'})
  const child=await library.start(grant)
  await once(child,'spawn')
  game=child
  if(library.data.settings.minimize)win.minimize()
  child.once('exit',code=>{
    game=null
    if(win.isDestroyed())return
    if(win.isMinimized()&&library.data.settings.minimize)win.restore()
    send('state',state())
    send('notice',code===0?'游戏已退出':'游戏异常退出 ('+code+')，请检查「实例 → 日志」')
  })
  child.unref()
  await library.update(data=>{data.instances.find(i=>i.id===instance.id).played=Date.now()})
}
const handlers={
  state,
  games:async({kind,refresh})=>gameChannels(await library.catalog.games(!!refresh),kind),
  loaders:({kind,mc,refresh})=>library.catalog.choices(kind,mc,!!refresh),
  requiredJava:mc=>library.catalog.requiredJava(mc),
  install:input=>busy('install',(signal,progress)=>library.add(input,signal,progress)),
  repair:id=>busy('install',(signal,progress)=>library.add({},signal,progress,id)),
  cancel:()=>{if(job?.type!=='launch')job?.control.abort()},
  launch:()=>busy('launch',launchGame),
  select:async id=>{
    if(job)throw new Error('请等待当前任务完成后再切换实例')
    library.get(id)
    await library.update(data=>data.selected=id)
    return state()
  },
  rename:async({id,name})=>{
    name=cleanName(name)
    await library.update(data=>{
      if(data.instances.some(i=>i.id!==id&&i.name===name))throw new Error('名称已使用')
      data.instances.find(i=>i.id===id).name=name
    })
    return state()
  },
  folder:({id,sub})=>{
    if(sub==='root') return openFolder(root)
    if(!['mods','saves','logs',''].includes(sub)) throw new Error('目录不可用')
    return openFolder(path.join(library.dir(library.get(id).id),sub))
  },
  mods:id=>library.mods(id),
  modSearch:input=>modStore.api.search(library.get(input.id),input),
  modInfo:({id,project})=>modStore.api.details(library.get(id),project),
  modPreview:input=>modStore.preview(library.get(input.id),input),
  modInstall:async({id,token})=>{
    let result
    const updated=await busy('mods',async(signal,progress)=>{
      if(id!==library.data.selected)throw new Error('当前实例已更改，请重新选择模组')
      result=await modStore.install(library.get(id),token,signal,progress)
    })
    return {updated,...result}
  },
  modManaged:id=>modStore.managed(library.get(id)),
  modUpdates:id=>modStore.updates(library.get(id)),
  modSite:id=>shell.openExternal('https://modrinth.com/mod/'+apiID(id)),
  curseConfigured:()=>providers.configured(),
  curseSave:key=>providers.save(key),
  toggle:async({id,file})=>{
    if(game||job)throw new Error('运行期间无法调整模组')
    await library.toggle(id,file)
    return library.mods(id)
  },
  importMods:async id=>{
    if(game||job)throw new Error('运行期间无法调整模组')
    const target=library.get(id)
    const result=await dialog.showOpenDialog(win,{title:'添加可信来源的模组',properties:['openFile','multiSelections'],filters:[{name:'Java 模组',extensions:['jar']}]})
    if(job||game)throw new Error('运行期间无法调整模组')
    if(!result.canceled)for(const file of result.filePaths){
      if(!file.toLowerCase().endsWith('.jar')) throw new Error('仅支持 .jar 文件')
      const dest=path.join(library.dir(target.id),'mods',path.basename(file))
      try{await fsp.copyFile(file,dest,fs.constants.COPYFILE_EXCL)}
      catch(e){if(e.code==='EEXIST')throw new Error('同名文件已存在，未覆盖 '+path.basename(file));throw e}
    }
    return library.mods(id)
  },
  prefs:async raw=>{
    const instance=raw.javaTarget?library.get(raw.javaTarget):null
    const choice=raw.javaChoice
    const previous=instance?.javaPath??library.data.settings.java
    const java=choice===undefined||choice===previous?previous:await library.java.allow(choice,instance?.javaVersion?.majorVersion)
    await library.update(data=>{
      data.settings=settings({...raw,java:instance?data.settings.java:java})
      if(instance)data.instances.find(i=>i.id===instance.id).javaPath=java
    })
    return state()
  },
  scanJava:refresh=>library.java.scan(!!refresh),
  browseJava:async()=>{
    const result=await dialog.showOpenDialog(win,{title:'选择 java.exe',properties:['openFile'],filters:[{name:'Java',extensions:['exe']}]})
    if(result.canceled)return null
    const java=result.filePaths[0]
    if(path.basename(java).toLowerCase()!=='java.exe')throw new Error('请选择 bin 文件夹中的 java.exe')
    return library.java.add(java)
  },
  authConfig:async value=>{
    if(job)throw new Error('请先结束当前任务')
    await accounts.configure(value)
    profileIssue=null
    return state()
  },
  login:mode=>busy('login',(signal,notify)=>authenticate(['refresh','retry'].includes(mode)?mode:'new',signal,notify)),
  clearLoginIssue:()=>{
    if(job)throw new Error('请先结束当前任务')
    clearIssue()
    return state()
  },
  copyCode:()=>{
    if(!accounts.device)throw new Error('请重新获取设备码')
    clipboard.writeText(accounts.device.code)
  },
  verify:()=>{
    if(!accounts.device)throw new Error('请重新获取设备码')
    return shell.openExternal(accounts.device.url)
  },
  switchAccount:async name=>{
    if(job)throw new Error('请先结束当前任务')
    await accounts.select(name)
    profileIssue=null
    return state()
  },
  logout:async name=>{
    if(job)throw new Error('请先结束当前任务')
    await accounts.logout(name)
    profileIssue=null
    return state()
  },
  window:op=>{
    if(op==='close')win.close()
    if(op==='min')win.minimize()
    if(op==='max')win.isMaximized()?win.unmaximize():win.maximize()
  }
}
async function boot(){
  await library.open()
  await accounts.open()
  library.java.scan().catch(()=>{})
  session.defaultSession.setPermissionRequestHandler((_wc,_perm,callback)=>callback(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  win=new BrowserWindow({width:1232,height:693,minWidth:830,minHeight:510,frame:false,show:false,
    backgroundColor:'#171326',title:'PolarisLauncher',icon:path.join(__dirname,'ui','polaris.png'),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  ipcMain.handle('action',async(e,method,payload)=>{
    if(e.sender!==win.webContents || e.senderFrame!==win.webContents.mainFrame || !Object.hasOwn(handlers,method))return {error:'无法执行操作'}
    try{return {value:await handlers[method](payload)}}
    catch(err){
      const cause=err.cause?.message||err.cause?.code||''
      const detail=String(err.message||err.error||'启动失败，请尝试修复实例')
      return {error:(detail+(cause?' · '+cause:'')).slice(0,480)}
    }
  })
  let confirming=false
  win.on('close',async e=>{
    if(job){
      e.preventDefault()
      if(quitting||confirming)return
      confirming=true
      const pending=job
      const answer=await dialog.showMessageBox(win,{type:'question',buttons:['继续任务','取消任务并退出'],message:'当前任务还没有完成',defaultId:0,cancelId:0})
      confirming=false
      if(answer.response===1){
        if(!job)app.quit()
        else if(job===pending){quitting=true;job.control.abort()}
      }
    }
  })
  win.once('ready-to-show',()=>win.show())
  await win.loadFile(path.join(__dirname,'ui','index.html'))
}
if(!app.requestSingleInstanceLock())app.quit()
else{
  app.on('second-instance',()=>{if(win){win.restore();win.focus()}})
  app.on('window-all-closed',()=>app.quit())
  app.whenReady().then(boot).catch(e=>{dialog.showErrorBox('PolarisLauncher',e.message);app.quit()})
}
