const path=require('node:path')
const fs=require('node:fs')
const {Resvg}=require('@resvg/resvg-js')
const {ZipFile}=require('yazl')
const {pipeline}=require('node:stream/promises')
const root=path.resolve(__dirname,'..')
const dist=process.argv.includes('--stage')?path.join(root,'.scratch','stage'):path.join(root,'dist')
const dest=path.join(dist,'PolarisLauncher')
const app=path.join(dest,'resources','app')

async function build(){
  const {Data,Resource,NtExecutable,NtExecutableResource}=await import('resedit')
  const mark=fs.readFileSync(path.join(root,'ui','mark.svg'),'utf8')
  const icon='<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="bg" x1="0" y1="0" x2=".83" y2="1"><stop stop-color="#7b405f"/><stop offset=".55" stop-color="#2c213e"/><stop offset="1" stop-color="#190f2a"/></linearGradient></defs><rect x="4" y="4" width="248" height="248" rx="67" fill="url(#bg)" stroke="#f2c9eb" stroke-width="3"/><g transform="translate(1,24) scale(3.02,3.6)">'+mark.substring(mark.indexOf('>')+1,mark.indexOf('</svg>'))+'</g></svg>'
  const icons=[16,24,32,48,64,128,256].map(size=>{
    const bytes=new Resvg(icon,{fitTo:{mode:'width',value:size}}).render().asPng()
    if(size===256)fs.writeFileSync(path.join(root,'ui','polaris.png'),bytes)
    return new Data.RawIconItem(bytes,size,size,32)
  })
  const electron=path.dirname(require('electron'))
  const binary=NtExecutable.from(fs.readFileSync(path.join(electron,'electron.exe')),{ignoreCert:true})
  const res=NtExecutableResource.from(binary)
  for(const group of Resource.IconGroupEntry.fromEntries(res.entries)){
    Resource.IconGroupEntry.replaceIconsForResource(res.entries,group.id,group.lang,icons)
  }
  for(const info of Resource.VersionInfo.fromEntries(res.entries)){
    for(const lang of info.getAllLanguagesForStringValues()){
      info.setStringValues(lang,{ProductName:'PolarisLauncher',FileDescription:'PolarisLauncher',OriginalFilename:'PolarisLauncher.exe',InternalName:'PolarisLauncher',CompanyName:'PolarisLauncher'})
    }
    info.outputToResourceEntries(res.entries)
  }
  res.outputResource(binary)
  fs.mkdirSync(app,{recursive:true})
  fs.writeFileSync(path.join(dest,'PolarisLauncher.exe'),Buffer.from(binary.generate()))
  fs.cpSync(electron,dest,{recursive:true,filter:file=>{
    const base=path.basename(file)
    if(['electron.exe','default_app.asar','version'].includes(base))return false
    return !base.endsWith('.pak')||path.basename(path.dirname(file))!=='locales'||['zh-CN.pak','en-US.pak'].includes(base)
  }})
  for(const name of ['main.cjs','preload.cjs','core','ui','package.json']){
    fs.cpSync(path.join(root,name),path.join(app,name),{recursive:true})
  }
  const lock=require('../package-lock.json')
  for(const [folder,pkg] of Object.entries(lock.packages)){
    if(!folder||pkg.dev||folder.startsWith('node_modules/@types/'))continue
    const from=path.join(root,folder)
    if(pkg.optional&&!fs.existsSync(from))continue
    fs.cpSync(from,path.join(app,folder),{recursive:true,filter:f=>path.basename(f)!=='node_modules'&&!f.endsWith('.map')&&!f.endsWith('.d.ts')})
  }
  console.log('Built '+path.join(dest,'PolarisLauncher.exe'))
  if(process.argv.includes('--no-zip'))return
  const zip=new ZipFile()
  const output=path.join(dist,'PolarisLauncher-Windows-x64.zip')
  const done=pipeline(zip.outputStream,fs.createWriteStream(output))
  function pack(folder){
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      if(folder===dest&&!['PolarisLauncher.exe','locales','resources',...fs.readdirSync(electron)].includes(entry.name))continue
      if(entry.name==='PolarisData'||entry.isSymbolicLink())continue
      const file=path.join(folder,entry.name)
      if(entry.isDirectory())pack(file)
      else if(entry.isFile())zip.addFile(file,path.relative(dist,file).replaceAll('\\','/'))
    }
  }
  pack(dest)
  zip.end()
  await done
  console.log('Packaged '+output)
}
build().catch(e=>{console.error(e);process.exitCode=1})
