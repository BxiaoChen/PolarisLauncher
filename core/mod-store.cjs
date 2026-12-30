'use strict'
const fs=require('node:fs/promises')
const {createReadStream,createWriteStream,constants}=require('node:fs')
const {pipeline}=require('node:stream/promises')
const {createHash,randomUUID}=require('node:crypto')
const path=require('node:path')
const {writeJSON}=require('./storage.cjs')
const {Modrinth,target,agent,fetchMod}=require('./modrinth.cjs')
const {resolveGraph}=require('./dependencies.cjs')
const {inspectMod,correction,allowed}=require('./mod-manifest.cjs')

async function hashFile(file){
  const sha=createHash('sha512')
  for await(const block of createReadStream(file))sha.update(block)
  return sha.digest('hex')
}
async function checkDirectory(dir){
  const info=await fs.lstat(dir).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(info&&(!info.isDirectory()||info.isSymbolicLink()))throw new Error('模组目录是链接或不可用，请先检查实例目录')
}
async function recordsAt(file){
  try{
    const data=JSON.parse(await fs.readFile(file,'utf8'))
    if(!Array.isArray(data))throw new Error()
    return data
  }catch(e){
    if(e.code==='ENOENT')return []
    throw new Error('无法读取模组安装记录，未覆盖原文件')
  }
}
function summarize(n){
  return {project:n.id,title:n.title,version:n.version,number:n.number,type:n.type,action:n.action,
    file:n.existing&&n.action==='keep'?n.existing.name:n.file.name,size:n.file.size,old:n.action==='replace'?n.existing.name:''}
}
function recordFor(n){
  const {project,title,version,number,type,file}=summarize(n)
  return {project,title,version,number,type,file,hash:n.file.hash,required:n.required,conflicts:n.conflicts,manifest:n.manifest}
}
async function download(fetcher,file,destination,signal,emit){
  const stop=AbortSignal.any([signal,AbortSignal.timeout(180000)])
  const response=await fetcher(file.url,{signal:stop,redirect:'error',headers:{'User-Agent':agent}})
  if(response.status!==200||!response.body){
    await response.body?.cancel()
    throw new Error(file.name+' 下载失败 · HTTP '+response.status)
  }
  const sha=createHash('sha512')
  let size=0
  await pipeline(response.body,async function*(source){
    for await(const chunk of source){
      size+=chunk.length
      if(size>file.size)throw new Error('文件超过声明大小 · '+file.name)
      sha.update(chunk)
      emit(size)
      yield chunk
    }
  },createWriteStream(destination,{flags:'wx'}),{signal:stop})
  if(size!==file.size||sha.digest('hex')!==file.hash)throw new Error('文件校验失败 · '+file.name)
}

class ModStore{
  constructor(library,api=new Modrinth(),fetcher=fetchMod,inspect=inspectMod){
    this.library=library
    this.inspect=inspect
    this.api=api
    this.fetch=fetcher
    this.plans=new Map()
    this.hashes=new Map()
  }
  paths(entry){
    target(entry)
    const dir=this.library.dir(entry.id)
    const meta=path.join(dir,'polaris-mods')
    return {dir,mods:path.join(dir,'mods'),meta,file:path.join(meta,'installed.json')}
  }
  async inventory(entry){
    const {dir,mods,meta,file}=this.paths(entry)
    await Promise.all([dir,mods,meta].map(checkDirectory))
    const records=await recordsAt(file)
    const names=await fs.readdir(mods,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e})
    const files=[]
    for(const item of names.sort((a,b)=>a.name.localeCompare(b.name))){
      const name=item.name
      if(!/\.jar(\.disabled)?$/i.test(name))continue
      if(!item.isFile())throw new Error('发现非常规模组文件，请先检查 '+name)
      const src=path.join(mods,name)
      const stat=await fs.stat(src,{bigint:true})
      const stamp=[stat.ino,stat.ctimeNs,stat.mtimeNs,stat.size].join('/')
      let cached=this.hashes.get(src)
      if(cached?.stamp!==stamp){
        cached={stamp,hash:await hashFile(src)}
        if(this.hashes.size>2000)this.hashes.clear()
        this.hashes.set(src,cached)
      }
      const hash=cached.hash
      const record=records.find(r=>r.hash===hash)
      files.push({name,hash,disabled:/\.disabled$/i.test(name),record})
    }
    return files
  }
  async managed(entry){
    const files=await this.inventory(entry)
    return files.filter(f=>f.record).map(({name,disabled,record})=>({
      file:name,project:record.project,version:record.version,title:record.title,number:record.number,disabled
    }))
  }
  async updates(entry){
    const mods=await this.managed(entry)
    const installed=(await this.inventory(entry)).filter(f=>!f.disabled&&f.record).map(f=>f.record)
    let index=0
    const results=[]
    const check=async()=>{
      while(index<mods.length){
        const mod=mods[index++]
        if(mod.disabled)continue
        try{
          const versions=await this.api.versions(entry,mod.project,true)
          const id=installed.find(r=>r.project===mod.project)?.manifest?.id
          const others=installed.filter(r=>r.project!==mod.project)
          const latest=versions.find(v=>v.version_type==='release'&&v.status!=='archived'&&
            !others.some(r=>r.required?.some(d=>d.project===mod.project&&d.version&&d.version!==v.id))&&
            (!id||allowed(id,v.version_number,others.map(r=>r.manifest))))
          const current=versions.find(v=>v.id===mod.version)
          if(latest&&current&&latest.date_published>current.date_published)
            results.push({...mod,latest:latest.version_number,id:latest.id})
          if(!current)results.push({...mod,error:'当前版本已不在列表中'})
        }catch(e){results.push({...mod,error:e.message})}
      }
    }
    await Promise.all([check(),check(),check()])
    return results
  }
  async preview(entry,{project,version}){
    const files=await this.inventory(entry)
    const graph=await resolveGraph(this.api,entry,project,version,files)
    return this.remember(entry,files,graph)
  }
  remember(entry,files,{items,optional}){
    const token=randomUUID()
    if(this.plans.size>=8)this.plans.delete(this.plans.keys().next().value)
    this.plans.set(token,{id:entry.id,mc:entry.mc,kind:entry.kind,files,items,expires:Date.now()+600000})
    return {token,items:items.map(summarize),optional}
  }
  async install(entry,token,signal,progress=()=>{}){
    const plan=this.plans.get(token)
    this.plans.delete(token)
    if(!plan||plan.id!==entry.id||plan.mc!==entry.mc||plan.kind!==entry.kind||plan.expires<Date.now())
      throw new Error('安装清单已失效，请重新查看模组版本')
    const {files}=plan
    let {items}=plan
    let changes=items.filter(n=>n.action!=='keep')
    if(!changes.length)return {written:0,adjusted:[]}
    const {mods,meta,file}=this.paths(entry)
    const unchanged=async()=>{
      if(JSON.stringify(await this.inventory(entry))!==JSON.stringify(files))throw new Error('本地模组发生变化，请重新查看安装清单')
    }
    signal.throwIfAborted()
    await unchanged()
    await fs.mkdir(mods,{recursive:true})
    await fs.mkdir(meta,{recursive:true})
    const stage=await fs.mkdtemp(path.join(meta,'download-'))
    const prepared=new Map(),added=[],moved=[]
    const adjustments=new Map(),rejected=new Set()
    const localInfo=new Map()
    const localManifest=async f=>{
      if(f.record?.manifest)return f.record.manifest
      if(!localInfo.has(f.hash))localInfo.set(f.hash,await this.inspect(path.join(mods,f.name),entry.kind).catch(()=>null))
      return localInfo.get(f.hash)
    }
    let total=changes.reduce((sum,n)=>sum+n.file.size,0),bytes=0
    try{
      for(let pass=0;;pass++){
        signal.throwIfAborted()
        for(const n of items){
          if(n.action==='keep'){
            n.manifest=await localManifest(n.existing)
            continue
          }
          if(!prepared.has(n.file.hash)){
            signal.throwIfAborted()
            const tmp=path.join(stage,prepared.size+'.jar')
            prepared.set(n.file.hash,tmp)
            const report=count=>progress({title:'下载 '+n.title,done:Math.floor((bytes+count)*100/total),total:100,bytes:bytes+count})
            report(0)
            await download(this.fetch,n.file,tmp,signal,report)
            bytes+=n.file.size
          }
          try{n.manifest=await this.inspect(prepared.get(n.file.hash),entry.kind)}
          catch{throw new Error('无法读取 '+n.title+' 的模组清单，未更改本地文件')}
        }
        progress({title:'核对模组内部的兼容要求'})
        const local=[]
        for(const f of files){
          signal.throwIfAborted()
          if(f.disabled||items.some(n=>n.existing?.name===f.name))continue
          const manifest=await localManifest(f)
          if(manifest)local.push({local:true,title:f.record?.title||f.name,manifest})
        }
        const fix=await correction(this.api,entry,items,local,rejected)
        if(!fix)break
        if(pass>=5)throw new Error(fix.reason+'，未能匹配前置版本，请手动选择其他版本')
        rejected.add(items.find(n=>n.id===fix.project).version)
        adjustments.set(fix.project,fix.version)
        progress({title:'重新匹配前置版本'})
        const graph=await resolveGraph(this.api,entry,items[0].id,items[0].version,files,adjustments)
        // A changed replacement, extra project or new prerelease needs an updated preview.
        if(graph.items.some(n=>!plan.items.some(p=>p.id===n.id&&
          (n.action!=='replace'||p.action==='replace'&&p.version===n.version)&&
          (n.type==='release'||p.version===n.version)))){
          return {review:this.remember(entry,files,graph),reason:fix.reason}
        }
        items=graph.items
        changes=items.filter(n=>n.action!=='keep')
        total=bytes+changes.filter(n=>!prepared.has(n.file.hash)).reduce((sum,n)=>sum+n.file.size,0)
      }
      await unchanged()
      signal.throwIfAborted()
      progress({title:'写入模组并保存记录'})
      const backup=path.join(meta,'backup-'+token)
      if(changes.some(n=>n.existing))await fs.mkdir(backup)
      for(const n of changes){
        if(!n.existing)continue
        const from=path.join(mods,n.existing.name)
        const to=path.join(backup,n.existing.name)
        if(await hashFile(from)!==n.existing.hash)throw new Error('本地版本已改变，请刷新后重试')
        await fs.rename(from,to)
        moved.push({from,to})
      }
      for(const n of changes){
        signal.throwIfAborted()
        const dest=path.join(mods,n.file.name)
        await fs.copyFile(prepared.get(n.file.hash),dest,constants.COPYFILE_EXCL)
        added.push({dest,hash:n.file.hash})
      }
      const records=files.map(f=>f.record).filter(r=>r&&!items.some(n=>n.id===r.project))
      signal.throwIfAborted()
      await writeJSON(file,[...records,...items.map(recordFor)])
      return {written:changes.length,adjusted:items.filter(n=>adjustments.has(n.id)).map(n=>n.title+' '+n.number)}
    }catch(e){
      // Only remove files that this transaction created and that still match its hashes.
      let failed=false
      for(const {dest,hash} of added.reverse()){
        try{if(await hashFile(dest)===hash)await fs.unlink(dest);else failed=true}catch{failed=true}
      }
      for(const {from,to} of moved.reverse()){
        try{await fs.copyFile(to,from,constants.COPYFILE_EXCL)}catch{failed=true}
      }
      if(failed)throw new Error('未能完整恢复模组，请查看实例下的 polaris-mods 备份并检查 mods 目录')
      signal.throwIfAborted()
      throw e
    }finally{
      for(const tmp of prepared.values())await fs.unlink(tmp).catch(()=>{})
      await fs.rmdir(stage).catch(()=>{})
    }
  }
}
module.exports={ModStore}
