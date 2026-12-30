'use strict'
const {setTimeout:delay}=require('node:timers/promises')
const {EnvHttpProxyAgent}=require('undici')
let dispatcher
async function fetchMod(url,init){
  dispatcher??=new EnvHttpProxyAgent()
  for(let attempt=0;attempt<3;attempt++){
    init.signal.throwIfAborted()
    try{
      const response=await fetch(url,{...init,dispatcher})
      if(attempt===2||![408,500,502,503,504].includes(response.status))return response
      await response.body?.cancel()
    }catch(e){
      init.signal.throwIfAborted()
      if(attempt===2)throw new Error('无法连接 '+new URL(url).hostname+'，请检查网络后重试')
    }
    await delay(500*(attempt+1),null,{signal:init.signal})
  }
}
const base='https://api.modrinth.com/v2/'
const agent='PolarisLauncher/Windows (Minecraft Java mod browser)'
const pageSize=10
const collections={
  redstone:['bEpr0Arc','GcWjdA9I','UMxybHE8','t5wuYk45','TQTTVgYE','JygyCSA4','3llatzyE','jE0SjGuf'],
  building:['1u6JkXh5','NSLJJooQ','N6n5dqoA','EF68hjiy','bEpr0Arc']
}
const suggestions=new Map([['生电','redstone'],['建筑','building'],['优化','optimization'],['性能优化','optimization'],['辅助','utility']])
const categories=['optimization','utility','technology','decoration','adventure','worldgen','storage','library','equipment','transportation']
const aliases=new Map(Object.entries({
  '投影':'litematica','蓝图':'litematica','投影打印机':'litematica printer','前置库':'malilib','投影前置':'malilib',
  '迷你hud':'minihud','迷你信息':'minihud','小地图':'minimap','世界地图':'world map','地图':'map',
  '灵活放置':'tweakeroo','物品滚轮':'item scroller','钠':'sodium','钠扩展':'sodium extra','锂':'lithium','铟':'indium',
  '光影':'iris','光影加载器':'iris','模组菜单':'mod menu','地毯':'carpet','地毯端':'carpet','地毯附加':'carpet tis addition','投影辅助':'litematica','模组列表':'mod menu','树叶快速腐烂':'fast leaf decay',
  '机械动力':'create','暮色森林':'twilight forest','玉':'jade','连锁挖矿':'vein miner','物品管理器':'jei',
  '苹果皮':'appleskin','小木斧':'worldedit','创世神':'worldedit','远景':'distant horizons','动态光源':'dynamic lights',
  '动态帧率':'dynamic fps','实体渲染优化':'entity culling','懒人厨房':'cooking for blockheads','农夫乐事':'farmer\'s delight'
}))
function apiID(value){
  if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(value))throw new Error('Modrinth 项目或版本编号无效')
  return value
}
function target(instance){
  if(!['Fabric','Forge','NeoForge'].includes(instance.kind))throw new Error('请先选择 Fabric、Forge 或 NeoForge 实例')
  return {mc:instance.mc,loader:instance.kind.toLowerCase()}
}
function imageURL(value){
  if(!value)return ''
  try{
    const url=new URL(value)
    return ['https://cdn.modrinth.com','https://cdn-raw.modrinth.com'].includes(url.origin)&&!url.username&&!url.password?url.href:''
  }catch{return ''}
}
// Some authors publish beta files in the release channel. Don't present those as stable updates.
function classify(v){
  if(v.version_type!=='release')return v
  const hint=String(v.version_number).match(/(?:^|[.+_ -])(alpha|beta|rc|pre|snapshot|experimental)(?:\d|[.+_ -]|$)/i)
  return hint?{...v,version_type:hint[1].toLowerCase()==='alpha'?'alpha':'beta'}:v
}
function compatible(v,instance){
  const {mc,loader}=target(instance)
  return v.game_versions?.includes(mc)&&v.loaders?.includes(loader)&&['release','beta','alpha'].includes(v.version_type)
    &&(!v.status||v.status==='listed'||v.status==='archived'||v.status==='unlisted')
}
function primaryFile(v){
  const files=(v.files||[]).filter(f=>/\.jar$/i.test(f.filename))
  const file=files.find(f=>f.primary)||(files.length===1?files[0]:null)
  if(!file)throw new Error('此版本没有可明确识别的主 JAR 文件')
  const name=file.filename
  if(name.length>230||/[\x00-\x1f<>:"/\\|?*]/.test(name)||/^(?:\.|con\.|prn\.|aux\.|nul\.|com\d\.|lpt\d\.)/i.test(name))
    throw new Error('Modrinth 返回了不可用的文件名')
  const url=new URL(file.url)
  if(url.origin!=='https://cdn.modrinth.com'||url.username||url.password||!url.pathname.startsWith('/data/'+apiID(v.project_id)+'/'))
    throw new Error('模组文件不在预期的 Modrinth 下载地址')
  if(!Number.isSafeInteger(file.size)||file.size<=0||!/^[a-f0-9]{128}$/i.test(file.hashes?.sha512||''))
    throw new Error('模组文件缺少大小或 SHA-512 校验信息')
  return {name,url:url.href,size:file.size,hash:file.hashes.sha512.toLowerCase()}
}
function describe(v){
  return {id:v.id,number:v.version_number,type:v.version_type,date:v.date_published?.slice(0,10),
    name:v.name,downloads:v.downloads,changes:(v.changelog||'').slice(0,2200)}
}
function display(project){
  return {id:project.project_id||project.id,title:project.title,icon:imageURL(project.icon_url),author:project.author,
    summary:project.description,side:project.client_side,downloads:project.downloads,updated:(project.date_modified||project.updated)?.slice(0,10)}
}
const channel=v=>({release:0,beta:1,alpha:2})[v.version_type]
function newestFirst(a,b){
  return channel(a)-channel(b)||String(b.date_published).localeCompare(String(a.date_published))
}

class Modrinth{
  constructor(fetcher=fetchMod){
    this.fetch=fetcher
    this.cache=new Map()
  }
  async get(endpoint,params={},fresh=false){
    const url=new URL(endpoint,base)
    url.search=new URLSearchParams(params)
    const key=url.href
    const cached=this.cache.get(key)
    if(!fresh&&cached&&cached.until>Date.now())return cached.request
    const request=this.read(key)
    if(this.cache.size>=100)this.cache.delete(this.cache.keys().next().value)
    this.cache.set(key,{until:Date.now()+180000,request})
    try{return await request}catch(e){
      if(this.cache.get(key)?.request===request)this.cache.delete(key)
      throw e
    }
  }
  async read(url){
    let response
    try{
      response=await this.fetch(url,{headers:{'User-Agent':agent,Accept:'application/json'},signal:AbortSignal.timeout(15000),redirect:'error'})
    }catch{throw new Error('无法连接 Modrinth，请检查网络后重试')}
    if(!response.ok){
      await response.body?.cancel()
      if(response.status===429)throw new Error('Modrinth 请求过于频繁，请稍后再试')
      if(response.status===404)throw new Error('Modrinth 上找不到这个项目或版本')
      throw new Error('Modrinth 暂时不可用 · HTTP '+response.status)
    }
    return response.json()
  }
  async search(instance,{query='',category='',page=0,sort='',fresh=false}={}){
    const {mc,loader}=target(instance)
    const typed=String(query).trim().slice(0,90)
    const preset=!category&&suggestions.get(typed)
    if(preset)category=preset
    const keyword=preset?'':aliases.get(typed.toLowerCase())||typed
    const facets=[['project_type:mod'],['categories:'+loader],['versions:'+mc],['client_side:required','client_side:optional','client_side:unknown']]
    if(categories.includes(category))facets.push(['categories:'+category])
    if(Object.hasOwn(collections,category))facets.push(collections[category].map(id=>'project_id:'+id))
    const index=['updated','downloads','newest'].includes(sort)?sort:keyword?'relevance':'downloads'
    const n=Number.isSafeInteger(page)?Math.min(999,Math.max(0,page)):0
    const data=await this.get('search',{query:keyword,facets:JSON.stringify(facets),index,limit:pageSize,offset:n*pageSize},fresh)
    return {page:n,total:data.total_hits,limit:pageSize,keyword:keyword||typed,hits:data.hits.map(display)}
  }
  async project(id){
    const p=await this.get('project/'+apiID(id))
    if(p.id!==id||p.project_type!=='mod'||p.client_side==='unsupported')
      throw new Error((p.title||id)+' 不是可用于本客户端的模组')
    return p
  }
  async versions(instance,id,fresh=false){
    const {mc,loader}=target(instance)
    const data=await this.get('project/'+apiID(id)+'/version',{game_versions:JSON.stringify([mc]),loaders:JSON.stringify([loader]),include_changelog:true},fresh)
    return data.filter(v=>v.project_id===id&&compatible(v,instance)&&v.files?.some(f=>/\.jar$/i.test(f.filename))).map(classify).sort(newestFirst)
  }
  async version(instance,id){
    const v=await this.get('version/'+apiID(id))
    if(v.id!==id||!compatible(v,instance))throw new Error('指定的前置版本不兼容 '+instance.mc+' '+instance.kind)
    return classify(v)
  }
  async details(instance,id){
    const [p,versions]=await Promise.all([this.project(id),this.versions(instance,id)])
    return {...display(p),license:p.license?.id,versions:versions.map(describe),
      gallery:(p.gallery||[]).slice(0,5).map(g=>imageURL(g.url)).filter(Boolean)}
  }
}
module.exports={Modrinth,primaryFile,compatible,apiID,agent,target,fetchMod}
