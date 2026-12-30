const fs=require('node:fs/promises')
const path=require('node:path')
const {execFile}=require('node:child_process')
const run=require('node:util').promisify(execFile)
const key=file=>path.normalize(file).toLowerCase()
const javaFile=file=>typeof file==='string'&&path.isAbsolute(file)&&path.basename(file).toLowerCase()==='java.exe'
const majorOf=version=>Number(String(version).match(/^(?:1\.)?(\d+)/)?.[1]||0)

async function probe(exe){
  try{
    const {stdout,stderr}=await run(exe,['-version'],{windowsHide:true,timeout:6500})
    return majorOf((stderr+stdout).match(/version "([^"]+)"/)?.[1])
  }catch{return 0}
}
async function binaryBits(exe){
  let f
  try{
    f=await fs.open(exe,'r')
    const buf=Buffer.alloc(64)
    await f.read(buf,0,64,0)
    if(buf.toString('ascii',0,2)!=='MZ')return 0
    await f.read(buf,0,6,buf.readUInt32LE(60))
    if(buf.readUInt32LE(0)!==0x4550)return 0
    return ({332:32,34404:64,43620:64})[buf.readUInt16LE(4)]||0
  }finally{await f?.close()}
}
async function describe(exe,source,manual=false){
  const file=await fs.realpath(exe)
  if(path.basename(file).toLowerCase()!=='java.exe')return null
  const home=path.dirname(path.dirname(file))
  const meta=await fs.readFile(path.join(home,'release'),'utf8').catch(()=>'')
  const field=name=>meta.match(new RegExp('^'+name+'="([^"]+)"','m'))?.[1]
  const bits=await binaryBits(file)
  if(!bits)return null
  let version=field('JAVA_VERSION')
  if(!version&&manual)version=String(await probe(file))
  const major=majorOf(version)
  if(!major)return null
  return {path:file,source,version,major,bits,vendor:field('IMPLEMENTOR')||''}
}
async function children(dir){
  if(!dir||!path.isAbsolute(dir))return []
  const entries=await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])
  return entries.filter(d=>d.isDirectory()&&!d.isSymbolicLink()).map(d=>path.join(dir,d.name))
}
async function registryHomes(){
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','reg.exe')
  const groups=await Promise.all(['JavaSoft','Eclipse Adoptium','Microsoft\\JDK','Azul Systems\\Zulu'].map(async group=>{
    try{
      const {stdout}=await run(exe,['query','HKLM\\SOFTWARE\\'+group,'/s'],{windowsHide:true,timeout:2500})
      return [...stdout.matchAll(/^\s*(?:JavaHome|InstallationPath|Path)\s+REG_SZ\s+(.+)\r?$/gmi)].map(m=>m[1].trim())
    }catch{return []}
  }))
  return groups.flat()
}
class JavaInventory{
  constructor(root){
    this.root=root
    this.list=null
    this.pending=null
    this.manual=new Map()
    this.saved=new Set()
  }
  remember(files){
    for(const file of files)if(javaFile(file))this.saved.add(file)
    this.list=null
  }
  async scan(refresh=false){
    if(this.pending)return this.pending
    if(this.list&&!refresh)return this.list
    this.pending=this.discover().then(list=>this.list=list).finally(()=>{this.pending=null})
    return this.pending
  }
  async discover(){
    const {APPDATA,LOCALAPPDATA,USERPROFILE,ProgramFiles,JAVA_HOME,PATH}=process.env
    const candidates=new Map()
    const add=(file,source)=>{
      if(!file||!path.isAbsolute(file)||file.startsWith('\\\\'))return
      if(!candidates.has(key(file)))candidates.set(key(file),{file,source})
    }
    const home=(dir,source)=>dir&&add(path.join(dir,'bin','java.exe'),source)
    for(const dir of await children(path.join(this.root,'runtime'))){
      if(await fs.stat(path.join(dir,'.complete')).catch(()=>null))home(dir,'启动器')
    }
    home(JAVA_HOME,'JAVA_HOME')
    for(const dir of (PATH||'').split(path.delimiter))if(dir) add(path.join(dir.replace(/^"|"$/g,''),'java.exe'),'PATH')
    const nested=async(dir,label,depth)=>{
      home(dir,label)
      if(depth>0)await Promise.all((await children(dir)).slice(0,80).map(sub=>nested(sub,label,depth-1)))
    }
    const locations=[
      [APPDATA,'.minecraft/runtime','Minecraft',3],
      [LOCALAPPDATA,'Packages/Microsoft.4297127D64EC6_8wekyb3d8bbwe/LocalCache/Local/runtime','Minecraft',3],
      [ProgramFiles,'Minecraft Launcher/runtime','Minecraft',3],
      [process.env['ProgramFiles(x86)'],'Minecraft Launcher/runtime','Minecraft',3],
      [USERPROFILE,'.jdks','用户 JDK',1],[USERPROFILE,'.gradle/jdks','Gradle',2],
      [APPDATA,'PrismLauncher/java','Prism',2],[LOCALAPPDATA,'Programs/Eclipse Adoptium','Adoptium',1],
      [ProgramFiles,'Android/Android Studio/jbr','Android Studio',0]
    ]
    for(const root of [ProgramFiles,process.env['ProgramFiles(x86)']]){
      for(const dir of ['Java','Eclipse Adoptium','BellSoft','Zulu','Amazon Corretto','Semeru','Microsoft','RedHat','AdoptOpenJDK']){
        locations.push([root,dir,dir,1])
      }
    }
    await Promise.all(locations.filter(([base])=>base).map(([base,dir,source,depth])=>nested(path.join(base,dir),source,depth)))
    for(const dir of await registryHomes())home(dir,'注册表')
    for(const file of this.saved)add(file,'已指定')
    const results=new Map()
    const queue=[...candidates.values()]
    let i=0
    await Promise.all(Array.from({length:8},async()=>{
      while(i<queue.length){
        const {file,source}=queue[i++]
        const info=await describe(file,source).catch(()=>null)
        if(!info)continue
        const previous=results.get(key(info.path))
        if(!previous||previous.source==='PATH'&&info.source!=='已指定')results.set(key(info.path),info)
      }
    }))
    for(const info of this.manual.values()){
      const latest=await describe(info.path,'手动添加',true).catch(()=>null)
      if(latest&&!results.has(key(latest.path)))results.set(key(latest.path),latest)
    }
    return [...results.values()].sort((a,b)=>b.bits-a.bits||b.major-a.major||b.version.localeCompare(a.version,'en',{numeric:true})||a.path.localeCompare(b.path))
  }
  async add(file){
    const info=await describe(file,'手动添加',true).catch(()=>null)
    if(!info||await probe(info.path)!==info.major)throw new Error('无法读取 Java 版本，请选择有效的 bin\\java.exe')
    this.manual.set(key(info.path),info)
    this.list=null
    return info
  }
  async allow(file,major){
    if(!file)return ''
    const info=(await this.scan()).find(j=>key(j.path)===key(file))
    if(!info)throw new Error('找不到所选 Java，请重新检测或手动添加')
    if(major&&info.major!==major)throw new Error('此实例需要 Java '+major)
    if(info.bits!==64)throw new Error('此启动器需要 64 位 Java')
    return info.path
  }
  async choose(component,major,override){
    if(override){
      if(!javaFile(override)||await binaryBits(override).catch(()=>0)!==64)throw new Error('指定的 Java 已失效，请重新选择 64 位 java.exe')
      const version=await probe(override)
      if(!version)throw new Error('指定的 Java 无法运行，请在设置中重新选择')
      if(version!==major)throw new Error('所选 Java '+version+' 不匹配，请改选 Java '+major+' 或自动匹配')
      return override
    }
    const preferred=path.join(this.root,'runtime',component,'bin','java.exe')
    for(const refresh of [false,true]){
      const options=(await this.scan(refresh)).filter(j=>j.bits===64&&j.major===major)
      options.sort((a,b)=>Number(key(b.path)===key(preferred))-Number(key(a.path)===key(preferred)))
      for(const candidate of options)if(await probe(candidate.path)===major)return candidate.path
      if(!options.length)break
    }
  }
}
const inventories=new Map()
function inventory(root){
  if(!inventories.has(root))inventories.set(root,new JavaInventory(root))
  return inventories.get(root)
}
module.exports={inventory,JavaInventory,majorOf,probe}
