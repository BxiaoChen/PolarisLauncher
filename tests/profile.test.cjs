const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {Accounts}=require('../core/auth.cjs')
const root=()=>path.resolve('.scratch','tests',randomUUID())
const storage={isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from('encrypted:'+v),decryptString:v=>v.toString().slice(10)}
const signal=()=>new AbortController().signal
const profile={name:'PolarStar',id:'8'.repeat(32),skins:[
  {state:'INACTIVE',url:'https://textures.minecraft.net/texture/'+'a'.repeat(64),variant:'CLASSIC'},
  {state:'ACTIVE',url:'http://textures.minecraft.net/texture/'+'b'.repeat(64),variant:'SLIM'}
],capes:[{state:'ACTIVE',alias:'Test Cape'}]}
const grant={access_token:'hidden-ms',refresh_token:'hidden-grant'}
const device={user_code:'CODE',device_code:'hidden-md',expires_in:900,verification_uri:'https://www.microsoft.com/link'}
const services={
  post:async method=>method==='devicecode'?device:grant,
  wait:async()=>{},
  api:{getEntitlements:async()=>({items:[{name:'game_minecraft'}]})},
  auth:{
    acquireXBoxToken:async()=>({minecraftXstsResponse:{Token:'hidden-xbox',DisplayClaims:{xui:[{uhs:'u'}]}}}),
    loginMinecraftWithXBox:async()=>({access_token:'hidden-mc',expires_in:500})
  }
}

test('Java role accepts a JSON charset, exposes only public fields, keeps the overlay and restores selection',async t=>{
  const dir=root(),account=new Accounts(dir,storage,services)
  t.mock.method(global,'fetch',async(url,options)=>{
    assert.equal(url,'https://api.minecraftservices.com/minecraft/profile')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers.Authorization,'Bearer hidden-mc')
    return Response.json({...profile,internal:'hidden-private'},{headers:{'content-type':'application/json; charset=utf-8'}})
  })
  await account.login(signal(),()=>{})
  assert.ok(account.profile.verified)
  assert.equal(account.profile.texture,'b'.repeat(64))
  assert.equal(account.profile.model,'SLIM')
  assert.equal(account.profile.cape,'Test Cape')
  assert.equal(account.profile.id,profile.id)
  assert.equal(account.canRetry,false)
  assert.doesNotMatch(JSON.stringify([account.profile,account.publicInfo,account.choices]),/secret|hidden-/)
  const restored=new Accounts(dir,storage,services)
  await restored.open()
  assert.equal(restored.publicInfo.name,'PolarStar')
  assert.equal(restored.profile.verified,false)
  assert.equal(restored.profile.texture,'b'.repeat(64))
  await restored.resolve(signal())
  assert.equal(restored.profile.verified,true)
  await restored.select('')
  assert.equal(restored.profile,null)
  const local=new Accounts(dir,storage,services)
  await local.open()
  assert.equal(local.publicInfo,null)
  assert.deepEqual(local.choices,['PolarStar'])
})

test('recover a legacy profile but never select another user for an unknown saved name',async()=>{
  const dir=root(),account=new Accounts(dir,storage,services)
  await fs.mkdir(dir,{recursive:true})
  const accounts=[{name:'OldProfile',secret:'test'}]
  for(const [selected,expected] of [[undefined,'OldProfile'],['',undefined],['OtherPlayer',undefined]]){
    await fs.writeFile(account.file,JSON.stringify({accounts,selected}))
    await account.open()
    assert.equal(account.publicInfo?.name,expected)
    assert.deepEqual(account.choices,['OldProfile'])
  }
})
test('failed service login can resume after Microsoft consent, without saving incomplete credentials',async t=>{
  let requests=0
  const dir=root(),stages=[]
  const account=new Accounts(dir,storage,{...services,post:async method=>{requests++;return services.post(method)}})
  let status=403
  t.mock.method(global,'fetch',async()=>status===200?Response.json(profile):Response.json({raw:'hidden-response'},{status}))
  await assert.rejects(account.login(signal(),e=>stages.push(e.stage)),/拒绝.*403/)
  assert.equal(stages.at(-1),'读取 Java 版角色')
  assert.equal(account.canRetry,true)
  assert.equal(account.publicInfo,null)
  await assert.rejects(fs.stat(account.file),{code:'ENOENT'})
  for(const [s,re] of [[401,/401/],[404,/404/],[429,/429/],[503,/503/]]){
    status=s
    await assert.rejects(account.retry(signal()),e=>re.test(e.message)&&!e.message.includes('hidden-'))
    assert.equal(account.canRetry,true)
  }
  status=200
  await account.retry(signal())
  assert.equal(requests,2)
  assert.equal(account.canRetry,false)
  assert.equal(account.publicInfo.name,profile.name)
  await assert.rejects(account.retry(signal()),/已过期/)
})
test('reject unsafe texture paths, preserve the saved account on failed refresh and clear pending grants on cancel',async()=>{
  for(const url of ['https://evil.test/texture/'+'a'.repeat(64),'https://textures.minecraft.net/texture/../token','javascript:alert(1)']){
    const api={...services.api,getProfile:async()=>({...profile,skins:[{state:'ACTIVE',url}]})}
    const account=new Accounts(root(),storage,{...services,api})
    await account.login(signal(),()=>{})
    assert.equal(account.profile.texture,undefined)
    const before=await fs.readFile(account.file,'utf8')
    account.api.getProfile=async()=>{throw new Error('hidden')}
    await assert.rejects(account.resolve(signal()),/读取 Java 版角色失败/)
    assert.equal(await fs.readFile(account.file,'utf8'),before)
    await assert.rejects(account.login(signal(),()=>{}),/读取 Java 版角色失败/)
    assert.equal(account.canRetry,true)
    const control=new AbortController()
    control.abort()
    await assert.rejects(account.retry(control.signal),{name:'AbortError'})
    assert.equal(account.canRetry,false)
    assert.equal(account.publicInfo.name,profile.name)
  }
})
