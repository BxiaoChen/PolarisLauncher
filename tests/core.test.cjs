const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs/promises')
const {randomUUID,createHash}=require('node:crypto')
const {Catalog,loaderVersions}=require('../core/catalog.cjs')
const {Library,cleanName,settings}=require('../core/library.cjs')
const {valid,downloads,within}=require('../core/transfer.cjs')
const {Accounts}=require('../core/auth.cjs')
const tmp=async()=>{
  const dir=path.resolve('.scratch','tests',randomUUID())
  await fs.mkdir(dir,{recursive:true})
  return dir
}
test('Forge keeps the full Maven build including old MC suffix',()=>{
  const versions='<version>1.8.9-11.15.1.2318-1.8.9</version><version>1.8-11.1.1</version>'
  assert.deepEqual(loaderVersions('Forge','1.8.9',versions),['11.15.1.2318-1.8.9'])
})
test('NeoForge matches exact game versions and sorts stable releases first',()=>{
  const xml=['21.1.9','21.1.101','21.11.10','21.1.102-beta','26.4.1.7-beta','26.4.1.9+snapshot-1','26.4.0.13'].map(s=>'<version>'+s+'</version>').join('')
  assert.deepEqual(loaderVersions('NeoForge','1.21.1',xml),['21.1.101','21.1.9','21.1.102-beta'])
  assert.deepEqual(loaderVersions('NeoForge','26.4.1',xml),['26.4.1.7-beta'])
  assert.deepEqual(loaderVersions('NeoForge','26.4',xml),['26.4.0.13'])
})
test('Fabric promotes stable builds, custom client cannot start a download',async()=>{
  const rows=[{loader:{stable:false,version:'b'}},{loader:{stable:true,version:'a'}}]
  assert.deepEqual(loaderVersions('Fabric','1.21.1',JSON.stringify(rows)),['a','b'])
  await assert.rejects(new Catalog(await tmp()).versions('Custom','1.21.1'))
})
test('Fabric Meta empty 400 means unsupported, other failures remain retryable',async t=>{
  const catalog=new Catalog(await tmp())
  const stub=t.mock.method(global,'fetch',async()=>Response.json([],{status:400}))
  assert.deepEqual(await catalog.choices('Fabric','1.8.9'),[])
  assert.deepEqual(await catalog.versions('Fabric','1.8.9'),[])
  assert.equal(stub.mock.callCount(),1)
  await assert.rejects(catalog.versions('Forge','1.8.9'),/HTTP 400/)
  stub.mock.mockImplementation(async()=>Response.json({error:'invalid'},{status:400}))
  await assert.rejects(catalog.versions('Fabric','1.21.1'),/HTTP 400/)
  stub.mock.mockImplementation(async()=>Response.json([],{status:403}))
  await assert.rejects(catalog.versions('Fabric','1.21.1'),/HTTP 403/)
})
test('download containment, size and hash including a real empty file',async()=>{
  const dir=await tmp()
  assert.throws(()=>within(dir,path.join(dir,'..','foo')))
  const file={path:path.join(dir,'zero'),size:0,checksum:{algorithm:'sha1',value:createHash('sha1').digest('hex')}}
  await fs.writeFile(file.path,'')
  assert.ok(await valid(file))
  await fs.writeFile(file.path,'wrong')
  assert.equal(await valid(file),false)
})
test('cached files are reused, duplicate downloads merged, abort leaves no partial final file',async t=>{
  const root=await tmp()
  const ctrl=new AbortController()
  const data=Buffer.from('cached')
  const file={path:path.join(root,'game.jar'),urls:['https://example.invalid/content'],size:data.length,
    checksum:{algorithm:'sha1',value:createHash('sha1').update(data).digest('hex')}}
  const stub=t.mock.method(global,'fetch',async()=>new Response(data))
  const dl=downloads(root,ctrl.signal,()=>{})
  await dl.batch([file,file],'test')
  await dl.batch([file],'test')
  assert.equal(stub.mock.callCount(),1)
  ctrl.abort()
  await assert.rejects(dl.batch([file],'test'),{name:'AbortError'})
  assert.deepEqual(await fs.readdir(root),['game.jar'])
})
test('legacy player names do not become a game identity or interfere with settings',()=>{
  assert.deepEqual(settings({name:'x',memory:4096}),settings({memory:4096}))
  assert.equal('name' in settings({name:'Player',memory:4096}),false)
  assert.throws(()=>settings({name:'Player',memory:-1}))
  assert.throws(()=>cleanName(' '))
})
test('library saves are serialized and instances have isolated mods',async()=>{
  const root=await tmp()
  const lib=await new Library(root).open()
  const ids=[randomUUID(),randomUUID()]
  await Promise.all(ids.map(id=>lib.update(data=>data.instances.push({id,name:'test',version:'1.21.1'}))))
  const restored=await new Library(root).open()
  assert.equal(restored.data.instances.length,2)
  for(const id of ids)assert.deepEqual(await restored.mods(id),[])
  const dir=path.join(restored.dir(ids[0]),'mods')
  await fs.writeFile(path.join(dir,'example.jar'),'a')
  await restored.toggle(ids[0],'example.jar')
  assert.deepEqual(await restored.mods(ids[0]),['example.jar.disabled'])
  assert.deepEqual(await restored.mods(ids[1]),[])
  await assert.rejects(restored.toggle(ids[0],'../example.jar'))
  await fs.writeFile(path.join(dir,'example.jar'),'b')
  await assert.rejects(restored.toggle(ids[0],'example.jar'))
  assert.equal(await fs.readFile(path.join(dir,'example.jar.disabled'),'utf8'),'a')
})
test('malformed app IDs are rejected locally and session data stays in main',async()=>{
  const account=new Accounts(await tmp(),{})
  await assert.rejects(account.configure('not an id'),/应用客户端 ID/)
  account.current={name:'Test',clientId:'client',secret:'hidden'}
  assert.deepEqual(account.publicInfo,{name:'Test',clientId:'client'})
})

test('resource cache handles missing and changed files; repair detects same-size damage',async()=>{
  const dir=await tmp(), bytes=Buffer.from('abc')
  const file={path:path.join(dir,'resource'),size:3,checksum:{algorithm:'sha1',value:createHash('sha1').update(bytes).digest('hex')}}
  const known=Object.create(null)
  await fs.writeFile(file.path,bytes)
  assert.ok(await valid(file,file.path,known))
  assert.ok(Object.hasOwn(known,file.checksum.value))
  await fs.writeFile(file.path,'bad')
  await fs.utimes(file.path,new Date(0),new Date(0))
  assert.equal(await valid(file,file.path,known),false)
  assert.equal(await valid(file),false)
  await fs.unlink(file.path)
  assert.equal(await valid(file,file.path,known),false)
})
