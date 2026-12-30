const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {Library}=require('../core/library.cjs')
const {Accounts}=require('../core/auth.cjs')
const {randomUUID}=require('node:crypto')
const {Version}=require('@xmcl/core')
const {diagnoseInstallation}=require('@xmcl/installer')

async function run(){
  const root=path.resolve(process.argv[2]||'dist/PolarisLauncher/PolarisData')
  const lib=await new Library(root).open()
  assert.ok(lib.data.instances.length,'Please install at least one instance')
  // Keep generated natives and JVM argument files out of real game folders.
  const scratch=new Library(path.resolve('.scratch/tests',randomUUID()))
  lib.dir=id=>scratch.dir(id)
  const paths=new Set()
  // Test the full permit path in a separate fixture. Never read the player's
  // account file, contact account services, or let the JVM actually start.
  const fake={name:'ProfileTest',id:'f'.repeat(32),token:'test-access-token',clientId:'00000000-0000-4000-8000-000000000001',xuid:'12345678'}
  const accounts=new Accounts(scratch.root,{
    encryptString:()=>Buffer.from('test'),decryptString:()=>'test'
  },{
    post:async()=>({access_token:'mock-ms',refresh_token:'mock-refresh'}),
    auth:{
      acquireXBoxToken:async()=>({minecraftXstsResponse:{Token:'mock-xbox',DisplayClaims:{xui:[{uhs:'user',xid:fake.xuid}]}}}),
      loginMinecraftWithXBox:async()=>({access_token:fake.token,expires_in:1800})
    },
    api:{
      getEntitlements:async()=>({items:[{name:'game_minecraft'}]}),
      getProfile:async()=>({name:fake.name,id:fake.id})
    }
  })
  accounts.current={name:fake.name,id:fake.id,secret:'dGVzdA==',clientId:fake.clientId}
  const grant=()=>accounts.authorizeLaunch(new AbortController().signal)
  await assert.rejects(lib.start(null,()=>assert.fail('unsigned launch')),/请先登录/)
  for(const entry of lib.data.instances){
    lib.data.selected=entry.id
    const version=await Version.parse(path.join(root,'shared'),entry.version)
    const issues=await diagnoseInstallation(version,{strict:true})
    if(issues)console.dir(issues,{depth:1,maxArrayLength:3})
    let checked=false
    await lib.start(await grant(),(exe,args,opts)=>{
      assert.ok(fs.existsSync(exe))
      if(args[0].startsWith('@')){
        const jvm=fs.readFileSync(args[0].slice(1),'utf8')
        assert.ok(!jvm.includes(fake.token))
        args=[...jvm.split('\n').map(line=>JSON.parse(line)),...args.slice(1)]
      }
      const cp=args[args.indexOf('-cp')+1]
      assert.ok(cp.includes('.jar'))
      for(const item of cp.split(path.delimiter))assert.ok(fs.existsSync(item),item)
      assert.equal(path.resolve(args[args.indexOf('--gameDir')+1]),opts.cwd)
      assert.ok(!paths.has(opts.cwd))
      paths.add(opts.cwd)
      assert.ok(!args.some(a=>a.includes('$'+'{')))
      assert.ok(args.includes(version.mainClass))
      console.log(entry.kind,entry.version,version.mainClass,cp.split(path.delimiter).length,'classpath files')
      const expected={'--username':fake.name,'--uuid':fake.id,'--accessToken':fake.token,'--userType':'msa','--clientId':fake.clientId,'--xuid':fake.xuid}
      for(const [key,value] of Object.entries(expected)){
        if(args.includes(key))assert.equal(args[args.indexOf(key)+1],value,key)
      }
      assert.ok(args.includes(fake.name))
      assert.ok(args.includes(fake.token))
      checked=true
      return {}
    })
    assert.ok(checked)
    assert.equal(issues,undefined)
  }
  console.log('Unsigned launch blocked and verified-session launch arguments checked without starting Minecraft')
}
run().catch(e=>{console.error(e);process.exitCode=1})
