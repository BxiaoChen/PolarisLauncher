const path = require('node:path')
const fs = require('node:fs/promises')
const {randomUUID} = require('node:crypto')
const { spawn } = require('node:child_process')
const { launch } = require('@xmcl/core')
const {consumeLaunch}=require('./auth.cjs')
const {writeJSON}=require('./storage.cjs')
const {install} = require('./install.cjs')
const {inventory}=require('./java.cjs')
const {Catalog} = require('./catalog.cjs')
const {within}=require('./transfer.cjs')
const idPattern=/^[a-f0-9-]{36}$/i

function cleanName(raw) {
  const name=String(raw||'').trim()
  if (!name || name.length>40 || /[\x00-\x1f]/.test(name)) throw new Error('实例名称应为 1 到 40 个字符')
  return name
}
function settings(raw) {
  const memory=Number(raw.memory)
  if (!Number.isInteger(memory) || memory<1024 || memory>65536) throw new Error('请设置 1024 到 65536 MB 内存')
  return {memory,java:raw.java || '',motion:['full','soft','off'].includes(raw.motion)?raw.motion:'full',
    sensitivity:Math.max(0,Math.min(100,Number(raw.sensitivity)||0)),autohide:raw.autohide!==false,
    accent:['rose','iris','ice'].includes(raw.accent)?raw.accent:'rose',minimize:!!raw.minimize}
}
class Library {
  constructor(root) {
    this.root=root
    this.file=path.join(root,'library.json')
    this.catalog=new Catalog(root)
    this.java=inventory(root)
    this.data={settings:settings({memory:4096,sensitivity:55}),instances:[],selected:''}
    this.writes=Promise.resolve()
  }
  async open() {
    await fs.mkdir(this.root,{recursive:true})
    try {
      const raw=JSON.parse(await fs.readFile(this.file,'utf8'))
      if(!Array.isArray(raw.instances)||!raw.instances.every(i=>idPattern.test(i.id)&&/^[a-z0-9._+-]+$/i.test(i.version))) throw Error('实例记录无效')
      this.data={...raw,settings:settings(raw.settings)}
      for(const entry of this.data.instances)entry.javaPath??=this.data.settings.java
      this.java.remember([this.data.settings.java,...this.data.instances.map(i=>i.javaPath)])
    } catch(e) {
      if(e.code!=='ENOENT') throw new Error('无法读取 '+this.file+'，未覆盖原记录。\n'+e.message)
    }
    return this
  }
  async update(fn) {
    const change=this.writes.then(async()=>{
      const next=structuredClone(this.data)
      fn(next)
      await writeJSON(this.file,next)
      this.data=next
    })
    this.writes=change.catch(()=>{})
    await change
  }
  get(id=this.data.selected) {
    const found=this.data.instances.find(i=>i.id===id)
    if(!found) throw new Error('请先选择一个已安装的实例')
    return found
  }
  dir(id) {
    if(!idPattern.test(id)) throw new Error('实例路径无效')
    return within(this.root,path.join(this.root,'instances',id))
  }
  async add(input,signal,progress,repairId) {
    const current=repairId?this.get(repairId):null
    const name=cleanName(current?.name || input.name)
    const id=current?.id||randomUUID()
    if(!current && this.data.instances.some(i=>i.name===name)) throw new Error('实例名称已存在，请换一个名字')
    const javaPath=current?.javaPath??await this.java.allow(input.javaPath)
    const info=await install(this.root,current||input,{catalog:this.catalog,signal,progress,repair:!!current,override:javaPath})
    signal.throwIfAborted()
    await fs.mkdir(path.join(this.dir(id),'mods'),{recursive:true})
    await this.update(data=>{
      if(current) Object.assign(data.instances.find(i=>i.id===id),info)
      else data.instances.unshift({...info,id,name,javaPath,created:Date.now()})
      data.selected=id
    })
  }
  async mods(id) {
    const dir=path.join(this.dir(this.get(id).id),'mods')
    await fs.mkdir(dir,{recursive:true})
    return (await fs.readdir(dir,{withFileTypes:true})).filter(d=>d.isFile()&&/\.jar(\.disabled)?$/i.test(d.name)).map(d=>d.name)
  }
  async toggle(id,file) {
    if(!(await this.mods(id)).includes(file)) throw new Error('找不到此模组')
    const dir=path.join(this.dir(id),'mods')
    const next=file.endsWith('.disabled')?file.slice(0,-9):file+'.disabled'
    const dest=path.join(dir,next)
    if(await fs.stat(dest).catch(()=>null)) throw new Error('存在同名模组，请先检查文件夹')
    await fs.rename(path.join(dir,file),dest)
  }
  async start(grant,run=spawn) {
    const {session,check}=consumeLaunch(grant)
    const instance=this.get(), prefs=this.data.settings
    const {component,majorVersion}=instance.javaVersion||{component:'jre-legacy',majorVersion:8}
    const javaPath=await this.java.choose(component,majorVersion,instance.javaPath??prefs.java)
    if(!javaPath) throw new Error('找不到 Java '+majorVersion+'，请从实例页执行修复')
    const gamePath=this.dir(instance.id)
    await fs.mkdir(gamePath,{recursive:true})
    return launch({
      gameProfile:{name:session.name,id:session.id},accessToken:session.token,userType:'msa',
      version:instance.version,javaPath,gamePath,resourcePath:path.join(this.root,'shared'),
      launcherName:'PolarisLauncher',launcherBrand:'PolarisLauncher',maxMemory:prefs.memory,
      nativeRoot:path.join(gamePath,'natives'),useHashAssetsIndex:true,
      extraExecOption:{windowsHide:true,detached:false,stdio:'ignore'},
      spawn:async(exe,args,opts)=>{
        const substitutions={'${clientid}':session.clientId||'0','${auth_xuid}':session.xuid||'0'}
        args=args.map(a=>substitutions[a]??a)
        if(majorVersion>=9 && args.join(' ').length>29000) {
          const idx=args.indexOf('--username')
          if(idx<0) throw new Error('启动参数过长，请将启动器放到较短的目录中')
          // Leave account details on the command line. The JVM file contains only classpaths and options.
          const file=path.join(gamePath,'polaris-jvm.args')
          const jvm=args.slice(0,idx)
          if(jvm.some(arg=>arg.includes(session.token))) throw new Error('请缩短安装路径')
          await fs.writeFile(file,jvm.map(a=>'"'+a.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"').join('\n'))
          args=['@'+file,...args.slice(idx)]
        }
        // Java discovery and native extraction can outlive a canceled permit.
        check()
        return run(exe,args,opts)
      }
    })
  }
}
module.exports={Library,settings,cleanName}
