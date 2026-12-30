const path = require('node:path')
const fs = require('node:fs/promises')
const { inventory,probe } = require('./java.cjs')
const { MinecraftFolder,Version } = require('@xmcl/core')
const api = require('@xmcl/installer')
const { downloads,request } = require('./transfer.cjs')
const {Catalog} = require('./catalog.cjs')

async function prepareJava(root,version,override,dl,signal,progress) {
  const {component,majorVersion}=version.javaVersion || {component:'jre-legacy',majorVersion:8}
  const found=await inventory(root).choose(component,majorVersion,override)
  if(found) return found
  progress({title:'准备 Java '+majorVersion})
  const runtimes=await (await request(api.DEFAULT_RUNTIME_ALL_URL,signal)).json()
  const target=runtimes['windows-x64'][component]?.[0]
  if(!target) throw new Error('请在设置中指定 Java ' + majorVersion)
  const destination=path.join(root,'runtime',component)
  await api.executeInstallWorkflow(api.createJavaRuntimeInstallWorkflow({target,destination}),dl.runtime,{signal,attempts:1})
  const exe=path.join(destination,'bin','java.exe')
  if(await probe(exe)!==majorVersion) throw new Error('Java '+majorVersion+' 未能正常启动')
  await fs.writeFile(path.join(destination,'.complete'),String(majorVersion))
  await inventory(root).scan(true)
  return exe
}

async function install(root, input, {signal=new AbortController().signal,progress=()=>{},override='',repair=false,catalog=new Catalog(root)}={}) {
  const {mc,kind,loader}=input
  progress({title:'检查版本清单'})
  const game=(await catalog.games(false,signal)).find(g=>g.id===mc&&(g.type==='release'||kind==='Vanilla'))
  if (!game) throw new Error('未找到 Minecraft 版本')
  if (kind!=='Vanilla' && !(await catalog.versions(kind,mc,false,signal)).includes(loader)) throw new Error('未找到匹配的加载器')
  const folder = new MinecraftFolder(path.join(root,'shared'))
  const dl=downloads(root,signal,progress)
  const manifest=api.resolveMinecraftVersionJsonInstallFile(game,folder)
  if (game.sha1) Object.assign(manifest,{checksum:{algorithm:'sha1',value:game.sha1},replace:false})
  await dl.batch([manifest],'解析版本')
  const base=await Version.parse(folder,mc)
  const java=await prepareJava(root,base,override,dl,signal,progress)
  const indexOptions={useHashForAssetsIndex:true}
  const metadata=api.resolveAssetMetadataInstallFiles(base,folder,indexOptions)
  // Older game clients also use the historical name to populate assets/virtual.
  if(base.assets==='legacy'||base.assets?.startsWith('pre-')) metadata.push(...api.resolveAssetMetadataInstallFiles(base,folder))
  await dl.batch([api.resolveMinecraftJarInstallFile(base),...metadata,...api.resolveLibraryInstallFiles(base.libraries,folder)],'安装游戏和依赖库')
  let version=mc
  const run=workflow=>api.executeInstallWorkflow(workflow,dl.runtime,{signal,attempts:1})
  if(kind==='Fabric'){
    version=await run(api.createFabricInstallWorkflow({minecraftVersion:mc,version:loader,minecraft:folder}))
  } else if(kind==='NeoForge' || kind==='Forge'){
    const neo=kind==='NeoForge'
    progress({title:'准备 '+kind+' 安装包'})
    const artifactVersion=neo ? loader : mc+'-'+loader
    const installer=neo ? await api.resolveNeoForgedInstallerFile('neoforge',loader,folder,{}) : api.resolveForgeInstallerFile(artifactVersion,undefined,folder,{})
    const sha1=(await (await request(installer.source+'.sha1',signal)).text()).trim().split(/\s+/)[0]
    if(!/^[a-f0-9]{40}$/i.test(sha1)) throw new Error('安装包校验信息错误')
    installer.file.checksum={algorithm:'sha1',value:sha1}
    const result=await run(api.createModernForgeInstallWorkflow({
      id:kind.toLowerCase(),minecraft:folder,minecraftVersion:mc,
      installer:installer.file,artifactVersion,java,installOptions:{inheritsFrom:mc}
    }))
    version=result.version
  }
  signal.throwIfAborted()
  if(kind!=='Vanilla') {
    const derived=await Version.parse(folder,version)
    if(derived.minecraftVersion!==mc) throw new Error('加载器与游戏版本不一致')
    await dl.batch(api.resolveLibraryInstallFiles(derived.libraries,folder),'安装 '+kind+' 依赖库')
  }
  // Only immutable resource objects get a fast path. Repairs always rehash.
  const ledger=path.join(folder.root,'assets','checked-'+base.assetIndex.sha1+'.json')
  const prior=repair?{}:await fs.readFile(ledger,'utf8').then(JSON.parse).catch(()=>({}))
  const known=Object.assign(Object.create(null),prior)
  await dl.batch(await api.resolveAssetObjectInstallFiles(base,folder,indexOptions),'同步游戏资源',true,known)
  await fs.writeFile(ledger+'.part',JSON.stringify(known))
  await fs.rename(ledger+'.part',ledger)
  signal.throwIfAborted()
  return {mc,kind,loader:kind==='Vanilla'?'':loader,version,javaVersion:base.javaVersion}
}
module.exports={install,prepareJava}
