const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {Library}=require('../core/library.cjs')
const {Modrinth,primaryFile}=require('../core/modrinth.cjs')
const {resolveGraph}=require('../core/dependencies.cjs')
const {ModStore}=require('../core/mod-store.cjs')
const {Providers}=require('../core/providers.cjs')

const temp=()=>path.resolve('.scratch','tests',randomUUID())
const instance={kind:'Fabric',mc:'1.21.1'}
const sha=data=>createHash('sha512').update(data).digest('hex')
const dep=(project_id,version_id=null,dependency_type='required')=>({project_id,version_id,dependency_type})
function version(project,id,dependencies=[],props={}){
  const filename=project+'-'+id+'.jar'
  const url='https://cdn.modrinth.com/data/'+project+'/versions/'+id+'/'+filename
  return {project_id:project,id,version_number:id,version_type:'release',game_versions:['1.21.1'],loaders:['fabric'],
    status:'listed',date_published:'2025-03-03',dependencies,files:[{url,filename,primary:true,size:id.length,hashes:{sha512:sha(id)}}],...props}
}
const source=versions=>({
  async project(id){return {title:id,id}},
  async versions(entry,id){return versions.filter(v=>v.project_id===id)},
  async version(entry,id){return versions.find(v=>v.id===id)}
})
async function setup(versions,download){
  const lib=await new Library(temp()).open()
  const entry={...instance,version:instance.mc,id:randomUUID()}
  await lib.update(data=>{data.instances.push(entry);data.selected=entry.id})
  const store=new ModStore(lib,source(versions),download|| (async url=>new Response(url.split('/').at(-2))),async()=>null)
  const {mods,meta}=store.paths(entry)
  await fs.mkdir(mods,{recursive:true})
  const plan=(project,version)=>store.preview(entry,{project,version})
  const install=async p=>store.install(entry,(await p).token,new AbortController().signal)
  return {lib,store,entry,mods,meta,plan,install}
}

test('Modrinth search limits queries to client mods for the exact game and loader, including Chinese aliases',async()=>{
  let received
  const api=new Modrinth(async (url,opts)=>{
    received=new URL(url)
    assert.match(opts.headers['User-Agent'],/PolarisLauncher/)
    return Response.json({total_hits:1,hits:[{project_id:'x',title:'A',icon_url:'https://unrelated.invalid/icon.png'}]})
  })
  const found=await api.search(instance,{query:'投影',page:1,category:'utility'})
  assert.equal(received.hostname,'api.modrinth.com')
  assert.equal(received.searchParams.get('query'),'litematica')
  assert.equal(received.searchParams.get('offset'),'10')
  const facets=JSON.parse(received.searchParams.get('facets'))
  for(const filter of ['project_type:mod','versions:1.21.1','categories:fabric','categories:utility'])assert.ok(facets.flat().includes(filter))
  assert.equal(found.hits[0].icon,'')
  await assert.rejects(api.search({kind:'Vanilla'}),/请先/)
  await assert.rejects(api.project('../local'))
})

test('version lists reject bad targets, prioritize stable files, and validate file metadata',async()=>{
  const v=version('root','r1')
  const data=[version('root','newbeta',[],{version_type:'beta',date_published:'2026-08-08'}),v,
    version('root','different',[],{loaders:['forge']}),version('root','old',[],{game_versions:['1.20.1']}),
    version('unknown','extra'),version('root','disabled',[],{status:'deleted'})]
  const api=new Modrinth(async()=>Response.json(data))
  assert.deepEqual((await api.versions(instance,'root')).map(v=>v.id),['r1','newbeta'])
  for(const bad of [{filename:'../x.jar'},{filename:'C:\\other.jar'},{url:'https://cdn.modrinth.com.not-real.invalid/data/root/j.jar'},
    {url:'https://cdn.modrinth.com/data/mismatch/j.jar'},{size:0},{hashes:{sha512:'bad'}}]){
    assert.throws(()=>primaryFile({...v,files:[{...v.files[0],...bad}]}))
  }
  assert.equal(primaryFile(v).name,'root-r1.jar')
})

test('recursive required edges deduplicate cycles, honor late pins and skip optional and embedded projects',async()=>{
  const rows=[
    version('root','r',[dep('lib'),dep('child'),dep('extra',null,'optional'),dep('included',null,'embedded')]),
    version('lib','l2',[dep('removed')]),version('lib','l1',[dep('root')]),
    version('child','c',[dep(null,'l1'),dep('needed')]),version('needed','n'),version('removed','old')
  ]
  const {items,optional}=await resolveGraph(source(rows),instance,'root','r',[])
  assert.deepEqual(items.map(v=>v.version),['r','l1','c','n'])
  assert.equal(optional,1)
  const bad=version('other','o',[dep('lib','l2'),dep('child')])
  await assert.rejects(resolveGraph(source([bad,...rows]),instance,'other','o',[]),/不同/)
})

test('incompatible, absent, incorrectly pinned and mismatched dependencies fail before writing',async()=>{
  const check=async (deps,others,err)=>{
    const rows=[version('root','v',deps),...others]
    await assert.rejects(resolveGraph(source(rows),instance,'root','v',[]),err)
  }
  await check([dep('lib'),dep('lib',null,'incompatible')],[version('lib','l')],/不兼容/)
  await check([dep('lib')],[],/缺少/)
  await check([dep('lib','mismatch')],[version('other','mismatch')],/不一致/)
  await check([dep('lib')],[version('lib','l',[],{game_versions:['1.20.1']})],/缺少/)
  await check([dep(null)],[],/未提供/)
})

test('install reuses an existing library, protects disabled and renamed local files, and checks for changes',async()=>{
  const rows=[version('root','r',[dep('lib')]),version('lib','l'),version('extra','e',[dep('lib')])]
  const {mods,plan,install,lib,entry,store}=await setup(rows)
  await fs.writeFile(path.join(mods,'renamed.jar'),'l')
  const first=await plan('root','r')
  assert.deepEqual(first.items.map(n=>n.action),['install','keep'])
  await assert.rejects(store.install({...entry,id:randomUUID()},first.token,new AbortController().signal),/失效/)
  await install(plan('root','r'))
  const next=await plan('extra','e')
  assert.equal(next.items.at(-1).action,'keep')
  await lib.toggle(entry.id,'renamed.jar')
  await assert.rejects(install(next),/变化/)
  await assert.rejects(plan('extra','e'),/停用/)
  await lib.toggle(entry.id,'renamed.jar.disabled')
  await install(plan('extra','e'))
  assert.deepEqual((await fs.readdir(mods)).sort(),['extra-e.jar','renamed.jar','root-r.jar'])
  assert.equal((await store.managed(entry)).length,3)
  assert.ok((await plan('root','r')).items.every(n=>n.action==='keep'))
})

test('bad hash, canceled download and existing filename leave the old mods folder unchanged',async()=>{
  const rows=[version('a','a',[dep('b')]),version('b','b')]
  const {mods,meta,plan,install,store,entry}=await setup(rows,async()=>new Response('a'))
  await fs.writeFile(path.join(mods,'personal.jar'),'local')
  await assert.rejects(install(plan('a','a')),/校验/)
  const abort=new AbortController()
  const preview=await plan('a','a')
  await assert.rejects(store.install(entry,preview.token,abort.signal,p=>{if(p.bytes)abort.abort()}),{name:'AbortError'})
  assert.deepEqual(await fs.readdir(mods),['personal.jar'])
  assert.deepEqual(await fs.readdir(meta),[])
  await fs.writeFile(path.join(mods,'a-a.jar'),'local')
  await assert.rejects(plan('a','a'),/同名/)
  assert.equal(await fs.readFile(path.join(mods,'a-a.jar'),'utf8'),'local')
})

test('updates match only newer releases, keep backups, and cannot break a pinned parent',async()=>{
  const rows=[version('root','r1'),version('parent','p',[dep('root','r2')])]
  const {mods,meta,plan,install,store,entry}=await setup(rows)
  await install(plan('root','r1'))
  rows.unshift(version('root','r2',[],{date_published:'2025-04-01'}))
  assert.equal((await store.updates(entry))[0].id,'r2')
  const update=await plan('root','r2')
  assert.equal(update.items[0].action,'replace')
  await install(update)
  assert.equal(await fs.readFile(path.join(meta,'backup-'+update.token,'root-r1.jar'),'utf8'),'r1')
  assert.deepEqual(await fs.readdir(mods),['root-r2.jar'])
  await install(plan('parent','p'))
  await assert.rejects(plan('root','r1'),/需要另一个版本/)
})

test('a failed final write rolls back only this install, restoring prior jars',async t=>{
  const {plan,install,mods}=await setup([version('a','a1'),version('a','a2',[dep('b')]),version('b','b1')])
  await install(plan('a','a1'))
  const original=fs.copyFile
  t.mock.method(fs,'copyFile',async(src,dest,flags)=>{
    if(dest.endsWith('b-b1.jar'))throw new Error('simulated write failure')
    return original(src,dest,flags)
  })
  await assert.rejects(install(plan('a','a2')),/simulated/)
  assert.deepEqual(await fs.readdir(mods),['a-a1.jar'])
  assert.equal(await fs.readFile(path.join(mods,'a-a1.jar'),'utf8'),'a1')
})

test('CurseForge stores only protected configuration and can clear it without any network activity',async()=>{
  const cfg=new Providers(temp(),{isEncryptionAvailable:()=>true,encryptString:()=>Buffer.from('opaque')})
  assert.equal(await cfg.configured(),false)
  await assert.rejects(cfg.save('  '),/填写/)
  await cfg.save('test-only-value')
  assert.ok(await cfg.configured())
  assert.doesNotMatch(await fs.readFile(cfg.file,'utf8'),/test-only-value/)
  await cfg.save(null)
  assert.equal(await cfg.configured(),false)
})

const {inspectMod,parseManifest,satisfies}=require('../core/mod-manifest.cjs')
const {ZipFile}=require('yazl')
async function tinyMod(v,manifest){
  const zip=new ZipFile()
  zip.addBuffer(Buffer.from(JSON.stringify(manifest)),'fabric.mod.json')
  zip.end()
  const chunks=[]
  for await(const chunk of zip.outputStream)chunks.push(chunk)
  const bytes=Buffer.concat(chunks)
  v.files[0].size=bytes.length
  v.files[0].hashes.sha512=sha(bytes)
  return bytes
}

test('manifest checks parse Fabric, Forge and NeoForge requirements with version bounds',async()=>{
  assert.equal(satisfies('0.8.15+mc1.21.1',['0.6.x']),false)
  assert.equal(satisfies('mc1.21.1-0.6.13-fabric',['0.6.x']),true)
  assert.equal(satisfies('0.21.10','>=0.21.10-'),true)
  assert.equal(satisfies('21.1.269','[21.1.262,)'),true)
  assert.equal(satisfies('1.0.0','[0.6.10,1.0.0)'),false)
  assert.equal(satisfies('1.0.0','(,1.0.0]'),true)
  assert.equal(satisfies('unknown','>=0.1'),null)
  const raw='[[mods]]\nmodId="parent"\nversion="1.1.0"\n[[dependencies.parent]]\nmodId="lib"\nmandatory=true\nversionRange="[2,3)"\n'
  const forge=parseManifest(raw+'[[dependencies.parent]]\nmodId="optional"\nmandatory=false\n','Forge')
  assert.deepEqual(Object.keys(forge.requires),['lib'])
  const neo=parseManifest(raw.replace('mandatory=true','type="incompatible"'),'NeoForge')
  assert.equal(neo.breaks.lib,'[2,3)')
})

test('verified mod archives narrow an unpinned dependency and hide incompatible updates',async()=>{
  const root=version('project','main',[dep('lib')])
  const newer=version('lib','new',[],{version_number:'mc1.21.1-0.8.15-fabric',date_published:'2026-01-01'})
  const older=version('lib','old',[],{version_number:'mc1.21.1-0.6.13-fabric'})
  const bytes={
    main:await tinyMod(root,{id:'shaders',version:'1.8.8',depends:{sodium:['0.6.x']}}),
    new:await tinyMod(newer,{id:'sodium',version:'0.8.15+mc1.21.1',breaks:{shaders:'<1.8.13'}}),
    old:await tinyMod(older,{id:'sodium',version:'0.6.13+mc1.21.1'})
  }
  const rows=[root,newer,older]
  const run=()=>setup(rows,async url=>new Response(bytes[url.split('/').at(-2)]))
  const first=await run()
  first.store.inspect=inspectMod
  const result=await first.install(first.plan('project','main'))
  assert.equal(result.adjusted.length,1)
  assert.deepEqual(await fs.readdir(first.mods),['lib-old.jar','project-main.jar'])
  assert.deepEqual(await first.store.updates(first.entry),[])
  await assert.rejects(first.install(first.plan('lib','new')),/0\.6\.x/)
  const second=await run()
  second.store.inspect=inspectMod
  await second.install(second.plan('lib','new'))
  const revised=await second.install(second.plan('project','main'))
  assert.equal(revised.review.items.at(-1).action,'replace')
  assert.deepEqual(await fs.readdir(second.mods),['lib-new.jar'])
  await second.install(revised.review)
  assert.deepEqual(await fs.readdir(second.mods),['lib-old.jar','project-main.jar'])
  root.dependencies=[dep('lib','new')]
  const third=await run()
  third.store.inspect=inspectMod
  await assert.rejects(third.install(third.plan('project','main')),/0\.6\.x/)
  assert.deepEqual(await fs.readdir(third.mods),[])
})

test('a filename with beta in the version number cannot outrank a stable Modrinth release',async()=>{
  const beta=version('p','b',[],{version_number:'1.8.14-beta.1+1.21.1-fabric',date_published:'2026-02-01'})
  const stable=version('p','s',[],{version_number:'1.8.8+1.21.1-fabric'})
  const api=new Modrinth(async()=>Response.json([beta,stable]))
  const choices=await api.versions(instance,'p')
  assert.deepEqual(choices.map(v=>v.version_type),['release','beta'])
})
