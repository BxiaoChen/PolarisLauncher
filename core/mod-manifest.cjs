'use strict'
const {openPromise}=require('yauzl')
const semver=require('semver')
const toml=require('smol-toml')

// Read only loader metadata from the verified jar. Never extract files or execute mod code.
async function inspectMod(file,kind){
  const names=kind==='Fabric'?['fabric.mod.json']:kind==='Forge'?['META-INF/mods.toml']:['META-INF/neoforge.mods.toml','META-INF/mods.toml']
  const zip=await openPromise(file,{autoClose:false})
  try{
    let legacy
    for await(const entry of zip.eachEntry()){
      if(!names.includes(entry.fileName))continue
      if(entry.uncompressedSize>1024*1024)throw new Error('模组清单过大')
      const stream=await zip.openReadStreamPromise(entry)
      const chunks=[]
      for await(const chunk of stream)chunks.push(chunk)
      const raw=Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,'')
      if(entry.fileName===names[0])return parseManifest(raw,kind)
      legacy=raw
    }
    return legacy?parseManifest(legacy,kind):null
  }finally{zip.close()}
}
function parseManifest(raw,kind){
  if(kind==='Fabric'){
    const v=JSON.parse(raw)
    if(!v.id)return null
    return {id:v.id,version:v.version,requires:v.depends||{},breaks:v.breaks||{}}
  }
  const data=toml.parse(raw)
  const main=data.mods?.[0]
  if(!main?.modId)return null
  const requires=Object.create(null),breaks=Object.create(null)
  for(const dep of data.dependencies?.[main.modId]||[]){
    if(dep.side==='SERVER'||!dep.modId)continue
    if(dep.type==='incompatible')breaks[dep.modId]=dep.versionRange||'*'
    else if(dep.mandatory===true||dep.type==='required')requires[dep.modId]=dep.versionRange||'*'
  }
  return {id:main.modId,version:main.version,requires,breaks}
}
function numeric(v){
  if(typeof v!=='string')return ''
  const number=v.replace(/^mc\d+\.\d+(?:\.\d+)?[-+_]/i,'').replace(/^v/i,'')
  return number.match(/^\d+(?:\.\d+){1,5}/)?.[0]||''
}
function compare(a,b){
  const aa=a.split('.').map(Number),bb=b.split('.').map(Number)
  for(let i=0;i<Math.max(aa.length,bb.length);i++){
    const diff=(aa[i]||0)-(bb[i]||0)
    if(diff)return diff
  }
  return 0
}
// Unknown formats deliberately return null. A range we cannot interpret is not proof of a conflict.
function satisfies(version,rule){
  if(Array.isArray(rule)){
    const checks=rule.map(r=>satisfies(version,r))
    return checks.includes(true)?true:checks.includes(null)?null:false
  }
  if(typeof rule!=='string'||!rule)return null
  if(rule==='*')return true
  const v=numeric(version)
  if(!v)return null
  const m=rule.match(/^([\[(])\s*([\d.]*)\s*,\s*([\d.]*)\s*([\])])$/)
  if(m){
    const [,left,lower,upper,right]=m
    return (!lower||compare(v,lower)>0||left==='['&&compare(v,lower)===0)&&
      (!upper||compare(v,upper)<0||right===']'&&compare(v,upper)===0)
  }
  if(/^\[[\d.]+\]$/.test(rule))return compare(v,rule.slice(1,-1))===0
  const range=rule.replace(/(\d)-(?=\s|$)/g,'$1-0')
  const valid=semver.valid(version)||semver.valid(v)
  if(!valid||!semver.validRange(range))return null
  return semver.satisfies(valid,range,{includePrerelease:true})
}
function allowed(id,number,descriptors){
  return descriptors.every(d=>!d||satisfies(number,d.requires?.[id])!==false&&satisfies(number,d.breaks?.[id])!==true)
}

// Explicit project and version pins always outrank a guessed compatible version.
// When a dependency isn't pinned, prefer the newest released file satisfying every parent.
async function correction(api,entry,items,local,rejected){
  const group=[...items,...local].filter(n=>n.manifest)
  const seen=new Map()
  for(const n of group){
    const id=n.manifest.id
    const previous=seen.get(id)
    if(previous&&(!previous.local||!n.local))throw new Error(n.title+' 与 '+previous.title+' 提供了相同的模组 '+id+'，请先处理重复文件')
    seen.set(id,n)
  }
  const loader=entry.kind==='Fabric'?'fabricloader':entry.kind.toLowerCase()
  for(const n of items){
    const rule=n.manifest?.requires?.[loader]
    if(rule&&satisfies(entry.loader,rule)===false)throw new Error(n.title+' 需要 '+entry.kind+' '+rule+'，当前是 '+entry.loader)
  }
  // Resolve positive requirements first: a too-new dependency may itself reject its parent.
  for(const field of ['requires','breaks']){
    for(const candidate of group){
      const {id,version}=candidate.manifest
      const owners=group.filter(n=>n!==candidate&&!(n.local&&candidate.local))
      const parent=owners.find(n=>satisfies(version,n.manifest[field]?.[id])===(field==='breaks'))
      if(!parent)continue
      const range=parent.manifest[field][id]
      const reason=field==='requires'?parent.title+' 需要 '+candidate.title+' '+range:parent.title+' 与 '+candidate.title+' '+range+' 不兼容'
      if(!candidate.local&&!candidate.locked){
        const options=await api.versions(entry,candidate.id)
        const next=options.find(v=>v.version_type==='release'&&!rejected.has(v.id)&&v.id!==candidate.version&&
          numeric(v.version_number)&&allowed(id,v.version_number,owners.map(o=>o.manifest)))
        if(next)return {project:candidate.id,version:next.id,reason}
      }
      throw new Error(reason+'。请切换版本后重试，未更改原有模组。')
    }
  }
}
module.exports={inspectMod,parseManifest,satisfies,allowed,correction}
