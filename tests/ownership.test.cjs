const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {Accounts,consumeLaunch}=require('../core/auth.cjs')
const {Library}=require('../core/library.cjs')

const signal=()=>new AbortController().signal
const profile={id:'a'.repeat(32),name:'NorthStar'}
const ms={access_token:'mock-access',refresh_token:'mock-refresh'}
const token={access_token:'mock-game',expires_in:1800}
const owned={items:[{name:'game_minecraft'}]}
function fixture(t){
  const dir=path.resolve('.scratch/tests',randomUUID())
  const requests=[]
  const replies={license:()=>Response.json(owned),profile:()=>Response.json(profile)}
  t.mock.method(global,'fetch',async(url,init)=>{
    requests.push({url,init})
    if(url==='https://api.minecraftservices.com/entitlements/mcstore')return replies.license()
    if(url==='https://api.minecraftservices.com/minecraft/profile')return replies.profile()
    throw new Error('Unexpected network destination')
  })
  const accounts=new Accounts(dir,{
    encryptString:text=>Buffer.from('protected-'+text),
    decryptString:data=>data.toString().slice(10)
  },{
    post:async()=>ms,
    auth:{
      acquireXBoxToken:async()=>({minecraftXstsResponse:{Token:'xsts',DisplayClaims:{xui:[{uhs:'user'}]}}}),
      loginMinecraftWithXBox:async()=>token
    }
  })
  const signIn=()=>accounts.exchange(accounts.clientId,ms,signal())
  return {accounts,requests,replies,signIn,dir}
}

test('only an explicit Java entitlement unlocks the profile request, using the same token over HTTPS',async t=>{
  const {accounts,replies,requests,signIn}=fixture(t)
  for(const invalid of [[],[{name:'game_minecraft_bedrock'}],[{name:'product_game_pass_pc'}],
    [{name:'product_minecraft_bedrock'},{name:'game_dungeons'}],[{name:'game_minecraft_trial'}]]){
    replies.license=()=>Response.json({items:invalid})
    await assert.rejects(signIn(),/未返回 Minecraft Java 版许可/)
  }
  assert.ok(requests.every(r=>r.url.endsWith('/entitlements/mcstore')))
  assert.equal(accounts.publicInfo,null)
  await assert.rejects(fs.stat(accounts.file),{code:'ENOENT'})
  for(const name of ['game_minecraft','product_minecraft']){
    replies.license=()=>Response.json({items:[{name}]},{headers:{'content-type':'application/json; charset=utf-8'}})
    const session=await signIn()
    assert.equal(session.id,profile.id)
    assert.ok(accounts.profile.verified)
    assert.deepEqual(requests.slice(-2).map(r=>new URL(r.url).pathname),['/entitlements/mcstore','/minecraft/profile'])
  }
  for(const {init} of requests){
    assert.equal(init.headers.Authorization,'Bearer '+token.access_token)
    assert.equal(init.cache,'no-store')
    assert.equal(init.redirect,'error')
  }
})

test('license outages, malformed responses and denial all stop before reading the profile',async t=>{
  const {accounts,replies,requests,signIn}=fixture(t)
  for(const status of [401,403,429,503]){
    replies.license=()=>Response.json({message:'never-display-this'},{status})
    await assert.rejects(signIn(),err=>err.message.includes('许可')&&err.message.includes(String(status))&&!err.message.includes('never-display-this'))
  }
  for(const invalid of [null,{}, {items:'game_minecraft'}, {items:[null]}, {items:[{}]}]){
    replies.license=()=>Response.json(invalid)
    await assert.rejects(signIn(),/无法确认/)
  }
  for(const invalid of [()=>new Response('not-json',{headers:{'content-type':'application/json'}}),
    ()=>new Response(JSON.stringify(owned)),()=>new Response(null,{status:204}),
    ()=>{throw new Error('fetch failed')}]){
    replies.license=invalid
    await assert.rejects(signIn(),/无法确认|无法连接/)
  }
  assert.equal(accounts.session,null)
  assert.ok(requests.every(r=>r.url.endsWith('/entitlements/mcstore')))
})

test('a cached login cannot survive a lost license, different account or canceled launch',async t=>{
  const {accounts,signIn,replies}=fixture(t)
  const initial=await signIn()
  assert.throws(()=>consumeLaunch(initial),/请先登录/)
  const oldGrant=await accounts.authorizeLaunch(signal())
  const saved=await fs.readFile(accounts.file,'utf8')
  replies.license=()=>Response.json({items:[]})
  await assert.rejects(accounts.authorizeLaunch(signal()),/许可/)
  assert.equal(accounts.profile.verified,false)
  assert.throws(()=>consumeLaunch(oldGrant),/请先登录/)
  replies.license=()=>Response.json(owned)
  replies.profile=()=>Response.json({...profile,id:'b'.repeat(32)})
  await assert.rejects(accounts.authorizeLaunch(signal()),/不一致/)
  assert.equal(accounts.session,null)
  assert.equal(await fs.readFile(accounts.file,'utf8'),saved)
  replies.profile=()=>Response.json(profile)
  const cancel=new AbortController()
  const ticket=await accounts.authorizeLaunch(cancel.signal)
  cancel.abort()
  assert.throws(()=>consumeLaunch(ticket),/请先登录/)
  const another=await accounts.authorizeLaunch(signal())
  await accounts.select('')
  assert.throws(()=>consumeLaunch(another),/请先登录/)
  await assert.rejects(accounts.authorizeLaunch(signal()),/请先登录/)
})

test('a permit is process-local, short-lived and single-use, even when Java setup fails',async t=>{
  const {accounts,signIn,dir}=fixture(t)
  await signIn()
  const library=new Library(dir)
  for(const invalid of [null,undefined,{...profile,verified:true,token:'0'},accounts.session,accounts.profile]){
    await assert.rejects(library.start(invalid),/请先登录/)
  }
  const first=await accounts.authorizeLaunch(signal())
  assert.equal(JSON.stringify(first),'{}')
  assert.throws(()=>consumeLaunch(structuredClone(first)),/请先登录/)
  const consumed=consumeLaunch(first)
  assert.equal(consumed.session.token,token.access_token)
  assert.throws(()=>consumeLaunch(first),/请先登录/)
  const second=await accounts.authorizeLaunch(signal())
  assert.throws(consumed.check,/请先登录/)
  await assert.rejects(library.start(second),/选择.*实例/)
  await assert.rejects(library.start(second),/请先登录/)
  const expired=await accounts.authorizeLaunch(signal())
  const now=Date.now()
  t.mock.method(Date,'now',()=>now+61000)
  assert.throws(()=>consumeLaunch(expired),/请先登录/)
})

test('cancellation during Java preparation and account changes during refresh invalidate launch',async t=>{
  const {accounts,replies,signIn}=fixture(t)
  await signIn()
  const control=new AbortController()
  const {check}=consumeLaunch(await accounts.authorizeLaunch(control.signal))
  check()
  control.abort()
  assert.throws(check,/请先登录/)
  replies.profile=async()=>{
    await accounts.select('')
    return Response.json(profile)
  }
  await assert.rejects(accounts.authorizeLaunch(signal()),/所选账号已改变/)
  assert.equal(accounts.publicInfo,null)
  assert.equal(accounts.session,null)
})

test('missing or expired game credentials and broken profiles cannot grant access',async t=>{
  const {accounts,signIn,replies,requests}=fixture(t)
  for(const invalid of [{}, {...token,access_token:'0'}, {...token,expires_in:-1}, {...token,expires_in:'not-a-time'}]){
    accounts.auth.loginMinecraftWithXBox=async()=>invalid
    await assert.rejects(signIn(),/登录 Minecraft 服务失败/)
  }
  assert.equal(requests.length,0)
  accounts.auth.loginMinecraftWithXBox=async()=>token
  for(const invalid of [{}, {...profile,name:' '}, {...profile,id:'bad'}]){
    replies.profile=()=>Response.json(invalid)
    await assert.rejects(signIn(),/读取 Java 版角色失败/)
  }
  assert.equal(accounts.current,null)
  assert.equal(accounts.session,null)
  await assert.rejects(fs.stat(accounts.file),{code:'ENOENT'})
})
