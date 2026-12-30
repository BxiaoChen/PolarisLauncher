// Staged Electron only. Exercise the real login buttons and IPC, without issuing a
// device grant, replacing the user's clipboard or launching a real browser.
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {Resvg}=require('@resvg/resvg-js')

module.exports=async function verifyLogin({app,page,dir,clientId}){
  assert.equal(dir,path.resolve('.scratch/stage/PolarisLauncher'))
  const $=selector=>page.locator(selector)
  const getState=()=>page.evaluate(()=>window.polaris.call('state'))
  const attempts=()=>app.evaluate(()=>globalThis.polarisTest.calls)
  const texture='https://textures.minecraft.net/texture/'+'a'.repeat(64)
  const skin=new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect x="8" y="8" width="8" height="8" fill="red"/><rect x="40" y="8" width="3" height="3" fill="blue"/></svg>').render().asPng()
  await page.route(texture,route=>route.fulfill({status:200,contentType:'image/png',body:skin}))
  await app.evaluate(({clipboard,shell})=>{
    const calls={ids:[],copied:[],opened:[]}
    const old={fetch,copy:clipboard.writeText,open:shell.openExternal}
    const copy=code=>calls.copied.push(code)
    const open=async url=>calls.opened.push(url)
    let rejectOnce=true,profileReads=0,checks=0
    const request=async(url,options)=>{
      const u=new URL(url)
      if(u.hostname==='login.microsoftonline.com'){
        calls.ids.push(options.body.get('client_id'))
        if(u.pathname.endsWith('/devicecode'))return Response.json({
          user_code:'XYZ123',device_code:'test-ticket',verification_uri:'https://www.microsoft.com/link',expires_in:900,interval:5
        })
        return Response.json({access_token:'test-ms',refresh_token:'test-refresh'})
      }
      if(rejectOnce&&u.pathname==='/authentication/login_with_xbox'){
        rejectOnce=false
        return Response.json({message:'untrusted-service-payload'},{status:403})
      }
      if(u.pathname==='/entitlements/mcstore'){
        ++checks
        return Response.json({items:checks===1||checks===5?[]:[{name:'game_minecraft'}]})
      }
      if(u.pathname==='/minecraft/profile'&&++profileReads===2)return Response.json({},{status:503})
      const responses={
        'user.auth.xboxlive.com':{Token:'test-xbl'},
        'device.auth.xboxlive.com':{Token:'test-device'},
        'xsts.auth.xboxlive.com':{Token:'test-xsts',DisplayClaims:{xui:[{uhs:'user',xid:'123'}]}},
        '/authentication/login_with_xbox':{access_token:'test-mc',expires_in:3600},
        '/minecraft/profile':{name:'PolarisTest',id:'1'.repeat(32),
          skins:[{state:'ACTIVE',variant:'SLIM',url:'http://textures.minecraft.net/texture/'+'a'.repeat(64)}],
          capes:[{state:'ACTIVE',alias:'Test cape'}]}
      }
      const body=responses[u.hostname]||responses[u.pathname]
      if(!body)throw new Error('Unexpected test URL')
      return Response.json(body,{headers:{'Content-Type':'application/json; charset=utf-8'}})
    }
    globalThis.polarisTest={calls,restore(){
      globalThis.fetch=old.fetch
      clipboard.writeText=old.copy
      shell.openExternal=old.open
      delete globalThis.polarisTest
    }}
    globalThis.fetch=request
    clipboard.writeText=copy
    shell.openExternal=open
    if(fetch!==request||clipboard.writeText!==copy||shell.openExternal!==open)throw new Error('Mock setup failed')
  })
  try{
    assert.equal(await $('#local').count(),0)
    assert.equal(await $('#player').innerText(),'未登录')
    assert.match(await $('#play').innerText(),/登录账号/)
    const launchProbe=()=>page.evaluate(async()=>{
      try{await window.polaris.call('launch',{name:'Ignored',verified:true});return 'unexpected launch'}
      catch(err){return err.message}
    })
    assert.match(await launchProbe(),/请先登录/)
    await page.keyboard.press('Escape')
    await $('#play').click()
    await $('#login').waitFor()
    assert.deepEqual((await attempts()).ids,[])
    await $('#login').click()
    await $('#verification').waitFor()
    assert.equal(await $('.code').innerText(),'XYZ123')
    assert.match(await $('#expiry').innerText(),/^\d+:\d\d$/)
    await page.keyboard.press('Escape')
    assert.ok(await $('#quickLogin').isHidden())
    await $('#resume').click()
    assert.equal(await $('.code').innerText(),'XYZ123')
    await $('#stopLogin').click()
    await $('#login').waitFor()
    assert.equal((await getState()).account,null)
    assert.deepEqual(await attempts(),{ids:[clientId],copied:['XYZ123'],opened:['https://www.microsoft.com/link']})
    await page.keyboard.press('Escape')
    await $('#quickLogin').click()
    await $('#verification').waitFor()
    assert.equal(await $('#client').count(),0)
    assert.equal(await $('.auth-phases li').count(),5)
    await $('#loginIssue').waitFor({timeout:14000})
    assert.match(await $('#loginIssue').innerText(),/微软已授权/)
    assert.match(await $('#loginIssue').innerText(),/403/)
    assert.doesNotMatch(await $('#loginIssue').innerText(),/untrusted-service-payload/)
    assert.equal(await $('.auth-phases .blocked').innerText(),'游戏服务')
    assert.equal((await getState()).account,null)
    assert.equal((await getState()).canRetryLogin,true)
    assert.equal(await $('#identity').innerText(),'登录未完成')
    await page.keyboard.press('Escape')
    await page.reload()
    await $('#quickLogin').waitFor()
    assert.match(await $('#quickLogin').innerText(),/查看登录/)
    await $('#quickLogin').click()
    await $('#retryLogin').click()
    await page.waitForFunction(()=>document.querySelector('.auth-phases .blocked')?.innerText==='游戏许可')
    assert.match(await $('#loginIssue').innerText(),/未返回 Minecraft Java 版许可/)
    assert.equal((await getState()).account,null)
    assert.equal((await getState()).profile,null)
    await $('#retryLogin').click()
    await page.waitForFunction(()=>document.querySelector('#player').textContent==='PolarisTest'&&document.querySelector('main').hidden)
    assert.deepEqual((await attempts()).ids,[clientId,clientId,clientId])
    assert.ok(await $('#quickLogin').isHidden())
    assert.equal(await $('#identity').innerText(),'Microsoft 正版')
    assert.match(await $('#play').innerText(),/启动游戏/)
    await $('.account .avatar canvas').waitFor()
    assert.equal((await getState()).profileIssue,null)
    assert.equal((await getState()).canRetryLogin,false)
    assert.deepEqual((await getState()).account,{name:'PolarisTest',clientId})
    assert.doesNotMatch(JSON.stringify(await getState()),/test-refresh|test-ms|test-mc|test-ticket/)
    const saved=await fs.readFile(path.join(dir,'PolarisData','account.json'),'utf8')
    assert.doesNotMatch(saved,/test-refresh|test-ms|test-mc|test-ticket/)
    await page.reload()
    await $('.account').click()
    assert.equal(await $('#profile').inputValue(),'PolarisTest')
    assert.equal(await $('#profileStatus').innerText(),'已验证')
    assert.equal(await $('#profileUuid').textContent(),'11111111-1111-1111-1111-111111111111')
    assert.match(await $('#profileCard').innerText(),/纤细手臂.*Test cape/)
    assert.equal(await $('#local').count(),0)
    await $('#profileCard .avatar canvas').waitFor()
    const size=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getSize())
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(830,510))
    await page.waitForTimeout(330)
    assert.equal(await $('#content').evaluate(x=>x.scrollWidth>x.clientWidth+2),false,'clipped Microsoft profile')
    assert.equal(await $('#profileUuid').evaluate(x=>x.scrollWidth>x.clientWidth+1),false,'clipped UUID')
    assert.ok(await $('#syncProfile').evaluate(el=>el.getBoundingClientRect().bottom<=document.querySelector('#content').getBoundingClientRect().bottom+1),'clipped refresh button')
    await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(...size),size)
    await $('#syncProfile').click()
    await $('#loginIssue').waitFor()
    assert.match(await $('#loginIssue').innerText(),/503/)
    assert.match(await $('#profileStatus').innerText(),/重新验证/)
    assert.equal(await $('#profile').inputValue(),'PolarisTest')
    assert.equal(await fs.readFile(path.join(dir,'PolarisData','account.json'),'utf8'),saved)
    await $('#retryLogin').click()
    await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('已更新角色'))
    assert.equal(await $('#profileStatus').innerText(),'已验证')
    assert.deepEqual((await attempts()).copied,['XYZ123','XYZ123'])
    // The fifth entitlement check simulates loss of access after a successful login.
    await page.keyboard.press('Escape')
    await $('#play').click()
    await $('#loginIssue').waitFor()
    assert.equal(await $('.auth-phases .blocked').innerText(),'游戏许可')
    assert.equal((await getState()).running,false)
    assert.equal((await getState()).profile.verified,false)
    await $('#deselect').click()
    await page.waitForFunction(()=>document.querySelector('#player').textContent==='未登录')
    assert.equal(await $('#identity').innerText(),'选择账号')
    assert.match(await launchProbe(),/请先登录/)
    await $('#profile').selectOption('PolarisTest')
    await $('#deselect').waitFor()
    assert.match(await $('#profileStatus').innerText(),/已保存/)
    await $('#forget').click()
    await $('#forget').click()
    await $('#profile').waitFor({state:'detached'})
    await page.keyboard.press('Escape')
    await $('#quickLogin').waitFor()
    assert.deepEqual((await getState()).accounts,[])
    console.log('Sign-in, 403, missing/revoked license, IPC guard, retry, avatar, refresh and account removal passed')
    return JSON.parse(saved)
  }finally{
    if((await getState()).job==='login')await page.evaluate(()=>window.polaris.call('cancel'))
    await app.evaluate(()=>globalThis.polarisTest.restore())
    await page.unroute(texture)
  }
}

// Relaunch the packaged application, including its main process. Use the
// encrypted fixture from the previous run, without a CDN request on boot.
module.exports.reopen=async function reopen({dir,launch,savedProfile}){
  assert.equal(dir,path.resolve('.scratch/stage/PolarisLauncher'))
  const root=path.join(dir,'PolarisData'),file=path.join(root,'account.json')
  await fs.access(path.join(root,'.desktop-test'))
  assert.equal(savedProfile.selected,'PolarisTest')
  assert.equal(savedProfile.accounts.length,1)
  delete savedProfile.accounts[0].texture
  const before=await fs.readFile(file)
  assert.equal(JSON.parse(before).accounts.length,0)
  await fs.writeFile(file,JSON.stringify(savedProfile))
  let app
  try{
    app=await launch()
    const page=await app.firstWindow({timeout:10000})
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setPosition(-16000,-16000))
    page.setDefaultTimeout(8000)
    await page.waitForFunction(()=>document.querySelector('#player')?.textContent==='PolarisTest')
    assert.equal(await page.locator('#identity').innerText(),'启动时验证')
    assert.ok(await page.locator('#quickLogin').isHidden())
    await page.locator('.account').click()
    assert.equal(await page.locator('#profile').inputValue(),'PolarisTest')
    assert.match(await page.locator('#profileStatus').innerText(),/已保存/)
    assert.equal(await page.locator('#profileUuid').innerText(),'11111111-1111-1111-1111-111111111111')
    assert.equal(await page.locator('#profileCard .avatar').innerText(),'P')
    const state=await page.evaluate(()=>window.polaris.call('state'))
    assert.equal(state.profile.verified,false)
    assert.equal(state.profile.model,'SLIM')
    assert.equal(state.profile.cape,'Test cape')
    assert.doesNotMatch(JSON.stringify(state),/secret|test-refresh|test-ms|test-mc|test-ticket/)
    console.log('Cold restart restored the selected Microsoft profile without a fresh grant')
  }finally{
    if(app)await app.close()
    await fs.writeFile(file,before)
  }
}
