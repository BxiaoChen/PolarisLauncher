const { request } = require('./transfer.cjs')
const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')

const forgePromos='https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
const manifest = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const generators = {
  Fabric: 'https://meta.fabricmc.net/v2/versions/loader/',
  Forge: 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml',
  NeoForge: 'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml'
}

function loaderVersions(kind, mc, text) {
  if (kind === 'Vanilla') return []
  if (kind === 'Fabric') {
    const entries = JSON.parse(text).map(entry => entry.loader)
    return entries.filter(l => l.stable).concat(entries.filter(l => !l.stable)).map(l => l.version)
  }
  const all = [...text.matchAll(/<version>([^<]+)<\/version>/g)].map(m => m[1])
  const [year, minor, patch = '0'] = mc.split('.')
  const prefix = year === '1' ? minor + '.' + patch + '.' : [year, minor, patch].join('.') + '.'
  const builds = kind === 'Forge' ? all.filter(v => v.startsWith(mc + '-')).map(v => v.slice(mc.length + 1))
    : all.filter(v => v.startsWith(prefix) && !v.includes('+') && !/-(snapshot|rc|pre)/i.test(v))
  const beta = v => Number(experimental.test(v))
  return [...new Set(builds)].sort((a, b) => beta(a) - beta(b) || b.localeCompare(a, 'en', {numeric:true}))
}

const experimental=/(?:^|[.+_-])(?:alpha|beta|rc|pre|snapshot|dev|experimental)(?:\d|[.+_-]|$)/i
// Recommendations are deliberate choices. Publishing another release must not silently move them.
const profiles=[
  {id:'1.21.1',kinds:['Vanilla','Fabric','Forge','NeoForge'],use:'生存与生电',
    note:'适合长期生存与生电。想安装投影、MiniHUD 等模组，可选 Fabric。'},
  {id:'1.20.1',kinds:['Vanilla','Fabric','Forge'],use:'经典整合包',
    note:'适合沿用 1.20.1 的整合包和旧存档。请按整合包要求选加载器。'},
  {id:'1.8.9',kinds:['Vanilla','Forge'],use:'经典 PvP',
    note:'适合指定 1.8.9 的经典 PvP 服务器，请先确认服务器版本。'}
]
function gameChannels(games,kind){
  const latest=games.find(v=>v.type==='release')?.id
  const picks=profiles.filter(v=>v.kinds.includes(kind))
  const rows=games.filter(v=>kind==='Vanilla'||v.type==='release').map(v=>{
    const id=v.id
    if(v.type!=='release')return {id,label:'测试版',note:'快照、预发布版或候选版，建议新建世界体验。'}
    const pick=picks.find(p=>p.id===id)
    if(pick)return {id,label:'推荐版',use:pick.use,note:pick.note,latest:id===latest}
    if(id===latest)return {id,label:'最新版',note:'最新正式版，适合体验新内容。已有存档和模组请先检查兼容性。'}
    return {id,label:'稳定版',note:'Minecraft 正式发布版本。'}
  })
  const rank=v=>v.label==='推荐版'?picks.findIndex(p=>p.id===v.id):picks.length
  return rows.sort((a,b)=>rank(a)-rank(b))
}
// Record the day we checked installation and the launch arguments, not today's
// date. A new build cannot become recommended just by ageing in the feed.
const maturityDays=30
const verifiedLoaders=[
  {kind:'NeoForge',mc:'1.21.1',id:'21.1.268',published:'2026-11-26',checked:'2026-12-30'},
  {kind:'Fabric',mc:'1.21.1',id:'0.20.1',published:'2026-10-19',checked:'2026-12-30'}
]
function reviewedLoader(kind,mc,releases,stable){
  return verifiedLoaders.find(v=>v.kind===kind&&v.mc===mc&&releases.includes(v.id)
    &&(kind!=='Fabric'||stable.has(v.id))
    &&Date.parse(v.checked)-Date.parse(v.published)>=maturityDays*86400000)
}

function channels(kind,mc,text,promos={}){
  const versions=loaderVersions(kind,mc,text)
  const stable=new Set(kind==='Fabric'?JSON.parse(text).filter(v=>v.loader.stable===true).map(v=>v.loader.version):[])
  const normalize=v=>kind==='Forge'&&v.endsWith('-'+mc)?v.slice(0,-mc.length-1):v
  // The Fabric API lists stable builds first. Calculate recency independently
  // of that order and never treat a test build as the latest release.
  const releases=versions.filter(v=>!experimental.test(v))
  const forgePromo=key=>kind==='Forge'?releases.find(v=>normalize(v)===promos[mc+'-'+key]):undefined
  const official=forgePromo('recommended')
  const latest=forgePromo('latest')||releases.toSorted((a,b)=>normalize(b).localeCompare(normalize(a),'en',{numeric:true}))[0]
  const checked=reviewedLoader(kind,mc,releases,stable)
  const recommended=official||checked?.id
  const rank=v=>v.recommendation?0:v.latest?1:v.label==='测试版'?3:2
  return versions.map(id=>{
    if(experimental.test(id))return {id,label:'测试版',note:'预发布构建，建议先在独立实例中测试模组兼容性。'}
    const row={id,latest:id===latest}
    if(id===recommended){
      const note=official?'Forge 官方推荐，适用于 Minecraft '+mc+'。':
        '已发布满 '+maturityDays+' 天，通过 '+mc+' 安装及启动前检查。'
      return {...row,label:'推荐版',recommendation:official?'official':'verified',note}
    }
    if(row.latest)return {...row,label:'最新版',note:'当前最新正式构建，请核对模组和整合包的版本要求。'}
    if(kind==='Fabric')return stable.has(id)?
      {...row,label:'稳定版',note:'Fabric 官方标记为稳定的加载器。'}:
      {...row,label:'其他版本',note:'Fabric 未将此版本标为当前稳定版。模组指定此版本时再选择。'}
    if(kind==='Forge')return {...row,label:'其他版本',
      note:official?'此构建未列为 Forge 官方推荐版，请核对模组要求。':'未获取到此游戏版本的官方推荐信息，请核对模组要求。'}
    return {...row,label:'正式版',note:'已正式发布，请按模组或整合包的要求选择。'}
  }).sort((a,b)=>rank(a)-rank(b))
}

class Catalog {
  constructor(root) {
    this.dir = path.join(root, 'catalog')
    this.inflight = new Map()
  }
  async load(url, validate, signal, refresh = false, timeout) {
    if (!refresh && this.inflight.has(url)) return this.inflight.get(url)
    const job = this.read(url, validate, signal, refresh,timeout)
    this.inflight.set(url, job)
    try { return await job } finally { if(this.inflight.get(url)===job)this.inflight.delete(url) }
  }
  async read(url, validate, signal, refresh,timeout) {
    await fs.mkdir(this.dir, {recursive:true})
    const file = path.join(this.dir, crypto.createHash('sha256').update(url).digest('hex'))
    const stat = await fs.stat(file).catch(() => null)
    const cached = stat && await fs.readFile(file,'utf8').catch(() => null)
    if (!refresh && cached && Date.now() - stat.mtimeMs < 3600000) return validate(cached)
    try {
      // Fabric Meta returns 400 and an empty JSON list for unsupported game versions.
      const res = await request(url,signal,timeout?1:3,timeout,
        r=>r.ok||(url.startsWith(generators.Fabric)&&r.status===400))
      const text = await res.text()
      if(!res.ok&&text.trim()!=='[]')throw new Error('HTTP '+res.status)
      const value = validate(text)
      const tmp = file + '.' + crypto.randomUUID()
      await fs.writeFile(tmp, text)
      await fs.rename(tmp, file)
      return value
    } catch(e) {
      signal?.throwIfAborted()
      if (cached) return validate(cached)
      throw new Error('无法获取 ' + new URL(url).hostname + ' 版本信息 · ' + e.message)
    }
  }
  games(refresh = false, signal) {
    return this.load(manifest, text => {
      const list = JSON.parse(text).versions.filter(v => (v.type==='release'||v.type==='snapshot') && /^[a-z0-9][a-z0-9._+-]*$/i.test(v.id))
      if(!list.length) throw new Error('版本清单为空')
      return list
    }, signal, refresh)
  }
  async requiredJava(mc){
    const game=(await this.games()).find(v=>v.id===mc)
    if(!game)throw new Error('未找到游戏版本')
    return this.load(game.url,text=>{
      if(game.sha1&&crypto.createHash('sha1').update(text).digest('hex')!==game.sha1)throw new Error('版本清单校验失败')
      return JSON.parse(text).javaVersion?.majorVersion||8
    },undefined,false,8000)
  }
  async versions(kind,mc,refresh=false,signal){
    return loaderVersions(kind,mc,await this.raw(kind,mc,refresh,signal))
  }
  async choices(kind,mc,refresh=false){
    const [text,promos]=await Promise.all([
      this.raw(kind,mc,refresh),
      kind==='Forge'?this.load(forgePromos,s=>JSON.parse(s).promos||{},undefined,refresh,5500).catch(()=>({})):{}
    ])
    return channels(kind,mc,text,promos)
  }
  async raw(kind, mc, refresh = false, signal) {
    if (kind === 'Vanilla') return []
    if (!Object.hasOwn(generators, kind) || !/^\d+\.\d+(\.\d+)?$/.test(mc)) throw new Error('不支持此组合')
    const url = generators[kind] + (kind === 'Fabric' ? mc : '')
    // Maven metadata is shared across all game versions. Filter after fetching.
    const raw = await this.load(url, text => {
      if (kind === 'Fabric') {
        const rows=JSON.parse(text)
        if(!Array.isArray(rows)||rows.some(r=>typeof r?.loader?.version!=='string'))throw new Error('Fabric 清单无效')
      } else if (!text.includes('<version>')) throw new Error('加载器清单无效')
      return text
    }, signal, refresh)
    return raw
  }
}
module.exports = { Catalog, loaderVersions,gameChannels,channels }
