const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID,createHash}=require('node:crypto')
const {Accounts,verificationPage}=require('../core/auth.cjs')
const {Catalog,channels,gameChannels}=require('../core/catalog.cjs')
const {JavaInventory,majorOf}=require('../core/java.cjs')
const {Library}=require('../core/library.cjs')

const root=()=>path.resolve('.scratch','tests',randomUUID())
const storage={
  isEncryptionAvailable:()=>true,
  encryptString:text=>Buffer.from('stub:'+text),
  decryptString:secret=>secret.toString().slice(5)
}
const device={user_code:'TEST-CODE',device_code:'private-device-ticket',interval:5,expires_in:900,verification_uri:'https://www.microsoft.com/link'}
const client='00000000-0000-4000-8000-000000000001'
const bundled='88a37513-2f8b-41b8-9434-bfcd41a2229e'
const signal=()=>new AbortController().signal

test('first run and old blank settings use Polaris without writing a profile or starting login',async()=>{
  const folder=root(),file=path.join(folder,'account.json')
  const read=async()=>{
    const account=new Accounts(folder,storage)
    await account.open()
    assert.equal(account.clientId,bundled)
    assert.equal(account.customClient,false)
    assert.deepEqual(account.choices,[])
    return account
  }
  await read()
  await assert.rejects(fs.stat(file),{code:'ENOENT'})
  await fs.mkdir(folder,{recursive:true})
  for(const clientId of [undefined,'','  ','local_player']){
    const old=JSON.stringify({clientId,accounts:[],selected:''})
    await fs.writeFile(file,old)
    const account=await read()
    await assert.rejects(account.configure(' '),/应用客户端 ID/)
    assert.equal(await fs.readFile(file,'utf8'),old)
  }
})

test('one-click device flow uses Polaris and refreshes each profile with its original app after overrides',async t=>{
  const folder=root(),delays=[],steps=[],bodies=[]
  const polling=['authorization_pending','slow_down']
  let name='North'
  // Only the HTTP responses and Windows storage are simulated. Exercise XMCL and the real form bodies.
  t.mock.method(global,'fetch',async(url,opts)=>{
    const endpoint=new URL(url)
    if(endpoint.hostname==='login.microsoftonline.com'){
      assert.equal(endpoint.pathname,'/consumers/oauth2/v2.0/'+(endpoint.pathname.endsWith('/devicecode')?'devicecode':'token'))
      assert.equal(opts.redirect,'error')
      const data=Object.fromEntries(opts.body)
      bodies.push(data)
      if(endpoint.pathname.endsWith('/devicecode'))return Response.json(device)
      if(polling.length)return Response.json({error:polling.shift()},{status:400})
      return Response.json({access_token:'private-ms-token',refresh_token:'private-refresh-'+name})
    }
    const replies={
      'user.auth.xboxlive.com':{Token:'xbl'},
      'device.auth.xboxlive.com':{Token:'device'},
      'xsts.auth.xboxlive.com':{Token:'xsts',DisplayClaims:{xui:[{uhs:'user',xid:'123'}]}},
      '/authentication/login_with_xbox':{access_token:'private-game-token',expires_in:3600},
      '/entitlements/mcstore':{items:[{name:'game_minecraft'}]},
      '/minecraft/profile':{name,id:name==='North'?'1'.repeat(32):'2'.repeat(32)}
    }
    const reply=replies[endpoint.hostname]||replies[endpoint.pathname]
    assert.ok(reply,endpoint.hostname)
    return Response.json(reply)
  })
  const account=new Accounts(folder,storage,{wait:async ms=>delays.push(ms)})
  await account.open()
  const session=await account.login(signal(),s=>steps.push(s),async info=>{
    assert.equal(info.code,device.user_code)
    assert.equal(info.url,device.verification_uri)
    assert.ok(info.expiresAt>Date.now())
    return {copied:true,opened:true}
  })
  assert.deepEqual(delays,[5000,5000,10000])
  assert.equal(bodies[0].scope,'XboxLive.signin offline_access')
  assert.ok(bodies.every(b=>b.client_id===bundled&&!b.client_secret))
  assert.equal(bodies[1].device_code,device.device_code)
  assert.equal(steps[1].copied,true)
  assert.equal(steps[1].opened,true)
  assert.equal(steps.at(-2).stage,'验证 Java 版许可')
  assert.equal(steps.at(-1).stage,'读取 Java 版角色')
  assert.equal(account.device,null)
  assert.equal(session.token,'private-game-token')
  assert.equal(session.xuid,'123')
  assert.deepEqual(account.publicInfo,{name,clientId:bundled})
  assert.doesNotMatch(JSON.stringify([steps,account.publicInfo,account.choices]),/private-|secret/)
  assert.doesNotMatch(await fs.readFile(account.file,'utf8'),/private-/)
  const next=await account.resolve(signal())
  assert.notEqual(next,session)
  assert.equal(next.id,session.id)
  assert.equal(bodies.at(-1).grant_type,'refresh_token')
  name='South'
  await account.configure(' '+client+' ')
  assert.equal(account.customClient,true)
  await account.login(signal(),()=>{})
  assert.ok(bodies.slice(-2).every(b=>b.client_id===client))
  assert.deepEqual(account.choices,['South','North'])
  await account.select('')
  await assert.rejects(account.resolve(signal()),/请先登录/)
  const newer=randomUUID()
  await account.configure(newer)
  const restored=new Accounts(folder,storage)
  await restored.open()
  assert.equal(restored.clientId,newer)
  assert.equal(restored.publicInfo,null)
  name='North'
  await restored.select(name)
  assert.equal((await restored.resolve(signal())).name,name)
  assert.equal(bodies.at(-1).grant_type,'refresh_token')
  assert.equal(bodies.at(-1).client_id,bundled)
  assert.equal(bodies.at(-1).refresh_token,'private-refresh-North')
  assert.equal(restored.clientId,newer)
  await restored.configure(null)
  const reset=new Accounts(folder,storage)
  await reset.open()
  assert.equal(reset.clientId,bundled)
  assert.equal(reset.publicInfo.name,'North')
  name='South'
  await reset.select(name)
  assert.equal((await reset.resolve(signal())).name,name)
  assert.equal(bodies.at(-1).client_id,client)
  assert.equal(reset.clientId,bundled)
  await reset.select('North')
  await reset.logout('South')
  assert.deepEqual(reset.choices,['North'])
  await reset.logout()
  assert.equal(reset.publicInfo,null)
  assert.equal(reset.clientId,bundled)
  await assert.rejects(reset.select('South'))
})

test('authorization rejects other sites, missing storage, expired codes and denied grants without saving accounts',async t=>{
  for(const url of ['http://www.microsoft.com/link','https://not.microsoft.com/link','https://bad.test@microsoft.com/','file:///local']){
    assert.throws(()=>verificationPage(url))
  }
  const unsafe=new Accounts(root(),{isEncryptionAvailable:()=>false})
  await assert.rejects(unsafe.login(signal(),()=>{}),/加密/)
  const account=new Accounts(root(),storage,{wait:async()=>{}})
  const queue=[
    Response.json({...device,expires_in:0}),
    Response.json(device),Response.json({error:'authorization_declined'},{status:400}),
    Response.json(device),Response.json({error:'expired_token'},{status:400}),
    Response.json({error:'invalid_client'},{status:400})
  ]
  t.mock.method(global,'fetch',async()=>queue.shift())
  for(const reason of [/过期/,/拒绝/,/过期/,/应用 ID/]){
    await assert.rejects(account.login(signal(),()=>{}),reason)
    assert.equal(account.device,null)
    assert.equal(account.publicInfo,null)
  }
  assert.equal(queue.length,0)
  await assert.rejects(fs.stat(account.file),{code:'ENOENT'})
})

test('Minecraft service rejection is distinguished from Microsoft account errors and does not save a grant',async()=>{
  const account=new Accounts(root(),storage,{auth:{
    acquireXBoxToken:async()=>({minecraftXstsResponse:{Token:'xsts',DisplayClaims:{xui:[{uhs:'user'}]}}}),
    loginMinecraftWithXBox:async()=>{throw Object.assign(new Error('private-response'),{status:403})}
  }})
  await assert.rejects(account.exchange(bundled,{access_token:'token',refresh_token:'secret'},signal()),e=>{
    assert.match(e.message,/Minecraft.*403.*应用/)
    assert.doesNotMatch(e.message,/private-response/)
    return true
  })
  assert.equal(account.publicInfo,null)
  await assert.rejects(fs.stat(account.file),{code:'ENOENT'})
})

test('cancel while waiting clears the verification view and preserves the old account file',async()=>{
  const dir=root()
  await fs.mkdir(dir,{recursive:true})
  const old=JSON.stringify({clientId:client,secret:'stub',name:'Old'})
  const abort=new AbortController()
  const account=new Accounts(dir,storage,{post:async()=>device})
  await fs.writeFile(account.file,old)
  await account.open()
  assert.deepEqual(account.choices,['Old'])
  assert.equal(account.clientId,client)
  await assert.rejects(account.login(abort.signal,event=>{if(event.code)abort.abort()}),{name:'AbortError'})
  assert.equal(account.device,null)
  assert.deepEqual(account.publicInfo,{name:'Old',clientId:client})
  assert.equal(await fs.readFile(account.file,'utf8'),old)
  await account.select('')
  const migrated=new Accounts(dir,storage)
  await migrated.open()
  assert.deepEqual(migrated.choices,['Old'])
  assert.equal(migrated.publicInfo,null)
})

test('game and loader channels use release status, official promotions and explicit beta markers',()=>{
  const games=[{type:'snapshot',id:'26.4-rc-1'},{type:'release',id:'26.3'},{type:'release',id:'1.21.1'}]
  const tiers=list=>list.map(x=>[x.id,x.label])
  assert.deepEqual(tiers(gameChannels(games,'Vanilla')),[['1.21.1','推荐版'],['26.4-rc-1','测试版'],['26.3','最新版']])
  assert.deepEqual(tiers(gameChannels(games,'Forge')),[['1.21.1','推荐版'],['26.3','最新版']])
  const old=[...games,{id:'1.20.1',type:'release'},{id:'1.8.9',type:'release'}]
  assert.deepEqual(gameChannels(old,'Forge').filter(x=>x.label==='推荐版').map(v=>v.id),['1.21.1','1.20.1','1.8.9'])
  assert.deepEqual(gameChannels(old,'NeoForge').filter(x=>x.label==='推荐版').map(v=>v.id),['1.21.1'])
  assert.equal(gameChannels([{type:'release',id:'27.8'}],'Vanilla')[0].label,'最新版')
  const xml=(...values)=>values.map(v=>'<version>'+v+'</version>').join('')
  const forge=xml('1.8.9-11.15.1.2318-1.8.9','1.8.9-11.15.1.2319-1.8.9')
  const promos={'1.8.9-recommended':'11.15.1.2318','1.8.9-latest':'11.15.1.2319'}
  assert.deepEqual(tiers(channels('Forge','1.8.9',forge,promos)),[['11.15.1.2318-1.8.9','推荐版'],['11.15.1.2319-1.8.9','最新版']])
  assert.ok(channels('Forge','1.8.9',forge).every(x=>x.label!=='推荐版'))
  assert.deepEqual(tiers(channels('NeoForge','1.21.1',xml('21.1.270','21.1.269'))),[['21.1.270','最新版'],['21.1.269','正式版']])
  const neo=xml('21.1.4-beta','21.1.3','21.1.2','21.1.5-alpha','21.2.8')
  assert.deepEqual(tiers(channels('NeoForge','1.21.1',neo)),[['21.1.3','最新版'],['21.1.2','正式版'],['21.1.5-alpha','测试版'],['21.1.4-beta','测试版']])
  assert.deepEqual(tiers(channels('NeoForge','1.21.1',xml('21.1.1-beta'))),[['21.1.1-beta','测试版']])
  const fabric=JSON.stringify(['0.19.1','0.20.1','0.21.0-beta.1'].map(version=>({loader:{version,stable:version==='0.20.1'}})))
  assert.deepEqual(tiers(channels('Fabric','1.21.1',fabric)),[['0.20.1','推荐版'],['0.19.1','其他版本'],['0.21.0-beta.1','测试版']])
})

test('NeoForge recommends the reviewed release independently of newer builds and beta tags',()=>{
  const list=(...ids)=>channels('NeoForge','1.21.1',ids.map(id=>'<version>21.1.'+id+'</version>').join(''))
  for(const latest of [269,270,285]){
    const rows=list(267,latest,268,'300-beta.1')
    assert.equal(rows[0].id,'21.1.268')
    assert.equal(rows[0].recommendation,'verified')
    assert.equal(rows[0].latest,false)
    assert.match(rows[0].note,/30 天.*启动前检查/)
    assert.deepEqual(rows.filter(v=>v.latest).map(v=>v.id),['21.1.'+latest])
    assert.deepEqual(rows.filter(v=>v.recommendation).map(v=>v.id),['21.1.268'])
    assert.equal(rows.at(-1).label,'测试版')
  }
  assert.ok(!list(269,270,271).some(v=>v.recommendation),'no automatic runner-up on withdrawal')
  assert.ok(!list('270-beta','271-rc1').some(v=>v.latest||v.recommendation))
  assert.equal(list(268)[0].label,'推荐版')
  assert.equal(list(268)[0].latest,true)
})

test('only published non-test Forge recommendations qualify even if latest matches',()=>{
  const xml=['52.1.22','52.1.24','52.1.25-beta'].map(id=>'<version>1.21.1-'+id+'</version>').join('')
  const rows=rec=>channels('Forge','1.21.1',xml,{'1.21.1-latest':'52.1.24','1.21.1-recommended':rec})
  const latest=rows('52.1.24')[0]
  assert.equal(latest.recommendation,'official')
  assert.equal(latest.latest,true)
  assert.equal(latest.label,'推荐版')
  assert.equal(rows('52.1.22')[0].latest,false)
  for(const invalid of ['52.1.25-beta','52.1.99',undefined]){
    assert.ok(!rows(invalid).some(v=>v.recommendation))
    assert.equal(rows(invalid)[0].label,'最新版')
  }
})

test('Fabric stable flags and feed order cannot redirect a reviewed recommendation',()=>{
  const build=(version,stable)=>({loader:{version,stable}})
  const feed=JSON.stringify([build('0.20.1',true),build('0.22.0-beta.1',true),build('0.20.2',false)])
  const rows=channels('Fabric','1.21.1',feed)
  assert.deepEqual(rows.map(v=>[v.id,v.label]),[['0.20.1','推荐版'],['0.20.2','最新版'],['0.22.0-beta.1','测试版']])
  assert.equal(rows[0].latest,false)
  assert.equal(rows[1].latest,true)
  assert.ok(!channels('Fabric','1.20.1',feed).some(v=>v.recommendation))
  const changed=JSON.stringify([build('0.20.2',true),build('0.20.1',false)])
  assert.ok(!channels('Fabric','1.21.1',changed).some(v=>v.recommendation))
})

test('required Java comes from the checked version manifest, with a legacy fallback',async t=>{
  const catalog=new Catalog(root())
  const games=['1.8.9','1.21.1','26.4','bad'].map((id,n)=>{
    const body=JSON.stringify(n?{javaVersion:{majorVersion:[0,21,25,21][n]}}:{})
    return {id,body,url:'https://example.invalid/'+id,sha1:n===3?'wrong':createHash('sha1').update(body).digest('hex')}
  })
  catalog.games=async()=>games
  t.mock.method(global,'fetch',async url=>new Response(games.find(g=>g.url===url).body))
  assert.deepEqual(await Promise.all(games.slice(0,3).map(g=>catalog.requiredJava(g.id))),[8,21,25])
  await assert.rejects(catalog.requiredJava('bad'),/校验/)
})

test('Java choice refuses wrong major, non-x64 or unlisted paths, and migrates the old global preference',async()=>{
  assert.equal(majorOf('1.8.0_51'),8)
  assert.equal(majorOf('21.0.13.1'),21)
  assert.equal(majorOf('25-ea'),25)
  const dir=root(),java=new JavaInventory(dir)
  const picked=path.join(dir,'selected','java.exe'),other=path.join(dir,'other','java.exe')
  java.list=[{path:picked,bits:64,major:21},{path:other,bits:32,major:8}]
  assert.equal(await java.allow(picked,21),picked)
  assert.equal(await java.allow('',8),'')
  await assert.rejects(java.allow(picked,8),/需要 Java 8/)
  await assert.rejects(java.allow(other,8),/64 位/)
  await assert.rejects(java.allow('unknown',8),/找不到/)
  await assert.rejects(java.choose('jre-legacy',8,process.execPath),/重新选择/)
  const lib=await new Library(dir).open()
  await lib.update(data=>{
    data.settings.java=picked
    data.instances=[{id:randomUUID(),version:'1.21.1'},{id:randomUUID(),version:'1.8.9',javaPath:''}]
  })
  const restored=await new Library(dir).open()
  assert.deepEqual(restored.data.instances.map(i=>i.javaPath),[picked,''])
})
