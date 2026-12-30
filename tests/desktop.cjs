const {_electron}=require('playwright-core')
const path=require('node:path')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const {randomUUID}=require('node:crypto')
const {Library}=require('../core/library.cjs')
const {writeJSON}=require('../core/storage.cjs')

// The staged copy is isolated from both dev data and the player's portable installation.
async function fixture(dir){
  const root=path.join(dir,'PolarisData')
  const lib=await new Library(root).open()
  const marker=path.join(root,'.desktop-test')
  if(await fs.stat(marker).catch(()=>null)===null){
    assert.equal(lib.data.instances.length,0,'expected a clean test copy')
    assert.equal(await fs.stat(path.join(root,'account.json')).catch(()=>null),null)
    await fs.writeFile(marker,'isolated test profile')
  }else await writeJSON(path.join(root,'account.json'),{accounts:[],clientId:'',selected:''})
  await lib.update(data=>{
    data.instances=[['1.21.1',21],['1.8.9',8]].map(([mc,majorVersion])=>({
      mc,id:randomUUID(),javaVersion:{majorVersion},version:mc,kind:majorVersion===21?'Fabric':'Vanilla',name:'Test '+mc,javaPath:'',loader:majorVersion===21?'0.20.1':''
    }))
    data.selected=data.instances[0].id
  })
  const cache=path.resolve('.scratch/ui/catalog')
  if(await fs.stat(cache).catch(()=>null))await fs.cp(cache,path.join(root,'catalog'),{recursive:true,force:false})
}

async function run(){
  const staged=process.argv.includes('--stage')
  const packaged=staged||process.argv.includes('--packaged')
  const dir=path.resolve(staged?'.scratch/stage':'dist','PolarisLauncher')
  if(staged)await fixture(dir)
  const args=['--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']
  const launch=()=>_electron.launch(packaged?{executablePath:path.join(dir,'PolarisLauncher.exe'),args,timeout:14000}:{args:['.','--test-ui',...args],timeout:14000})
  const app=await launch()
  let savedProfile
  const errors=[]
  try{
    const page=await app.firstWindow({timeout:10000})
    // Keep real desktop pointer events out of synthetic hover checks.
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.webContents.setBackgroundThrottling(false)
      win.setPosition(-16000,-16000)
    })
    page.on('pageerror',e=>{errors.push(e.stack||e.message);console.error(e.message)})
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text())})
    page.setDefaultTimeout(8500)
    const $=s=>page.locator(s)
    await page.waitForFunction(()=>window.polaris&&document.querySelector('#world img').naturalWidth>0)
    const state=await page.evaluate(()=>window.polaris.call('state'))
    const gpu=await app.evaluate(({app})=>app.getGPUFeatureStatus().gpu_compositing)
    console.log('desktop',await page.title(),'GPU',gpu,'instances',state.instances.length)
    assert.equal(await page.title(),'PolarisLauncher')
    if(state.settings.motion!=='off'){
      const motion=await page.evaluate(async()=>{
        const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d')
        const patch=()=>ctx.getImageData(Math.floor(canvas.width*.3),Math.floor(canvas.height*.3),144,120).data
        const a=patch()
        await new Promise(r=>setTimeout(r,200))
        return patch().some((n,i)=>n!==a[i])
      })
      assert.ok(motion,'no motion detected')
    }
    if(staged)await require('./motion.cjs')({page})
    const size=await page.evaluate(()=>[innerWidth,innerHeight])
    const hover=async()=>{
      await page.mouse.move(4,size[1]/2)
      await page.waitForFunction(()=>document.body.classList.contains('revealed'))
      await page.waitForTimeout(120)
      await page.mouse.move(53,size[1]/2)
      await page.waitForTimeout(270)
    }
    if(state.settings.autohide){
      for(const ms of [35,100,220,400]){
        await page.mouse.move(6,size[1]/2)
        await page.waitForTimeout(ms)
        await page.mouse.move(58,size[1]/2,{steps:6})
        await page.waitForTimeout(230)
        assert.ok(!await $('nav').evaluate(n=>n.inert),'early close '+ms)
        await page.mouse.move(size[0]*.65,size[1]/2)
        await page.waitForTimeout(240)
        assert.ok(await $('nav').evaluate(n=>n.inert),'did not close')
      }
    }
    await hover()
    await $('nav [data-go=download]').click()
    await page.mouse.move(size[0]/2,size[1]/2)
    const checkPinned=async()=>{
      await page.waitForTimeout(245)
      assert.deepEqual(await page.evaluate(()=>[
        document.body.classList.contains('revealed'),
        document.querySelector('nav').inert,
        document.querySelector('#edge').getAttribute('aria-expanded')
      ]),[true,false,'true'])
    }
    await checkPinned()
    await require('./installer.cjs')({app,page,staged,checkPinned})
    await page.keyboard.press('Escape')
    if(state.settings.autohide)await page.waitForFunction(()=>document.querySelector('nav').inert)
    await $('.tune').click()
    await checkPinned()
    await $('nav [data-go=instances]').click()
    await page.mouse.move(size[0]*.72,size[1]/2)
    await checkPinned()
    await $('main [data-go=home]').click()
    if(state.settings.autohide)await page.waitForFunction(()=>document.querySelector('nav').inert)
    if(state.instances.length){
      await $('#choose').click()
      await $('#picker .item').last().click()
      assert.equal(await $('#instance').innerText(),state.instances.at(-1).name)
      if(staged){
        assert.match(await $('#choose img').getAttribute('src'),/Vanilla\.svg/)
        await $('.tune').click()
        await $('nav [data-go=mods]').click()
        await $('#newModInstance').click()
        await $('#versionPicker').waitFor()
        assert.equal(await $('.loader-grid').count(),0)
        await page.keyboard.press('Escape')
      }
      await $('#choose').click()
      await $('#picker [data-select="'+state.selected+'"]').click()
      assert.equal(await $('#instance').innerText(),state.instances.find(i=>i.id===state.selected).name)
    }
    for(const panel of ['mods','instances','prefs']){
      await hover()
      await $('nav [data-go='+panel+']').click()
      await page.mouse.move(size[0]*.72,size[1]/2)
      await checkPinned()
      assert.ok(await $('main').isVisible())
      console.log(panel,await $('h1').innerText())
      if(!packaged&&panel==='prefs'){
        await $('button[data-motion=soft]').click()
        await $('button[data-accent=ice]').click()
        await $('#save').click()
        await page.waitForFunction(()=>document.querySelector('main').hidden)
        await page.reload()
        await page.waitForFunction(()=>document.documentElement.dataset.accent==='ice')
        await page.evaluate(s=>window.polaris.call('prefs',s),state.settings)
      }
      await page.keyboard.press('Escape')
    }
    await $('.account').click()
    await checkPinned()
    if(staged){
      assert.equal(await app.evaluate(({safeStorage})=>safeStorage.isEncryptionAvailable()&&
        safeStorage.decryptString(safeStorage.encryptString('test-value'))==='test-value'),true)
      assert.equal(state.clientId,'88a37513-2f8b-41b8-9434-bfcd41a2229e')
      assert.ok(await $('#login').isEnabled())
      assert.ok(await $('#configBox').isHidden())
      await $('#configToggle').click()
      assert.equal(await $('#client').inputValue(),state.clientId)
      await $('#client').fill('invalid')
      await $('#saveClient').click()
      await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('应用客户端 ID'))
      assert.ok(await $('#login').isDisabled())
      const client=randomUUID()
      await $('#client').fill(client)
      await $('#saveClient').click()
      await page.waitForFunction(()=>!document.querySelector('#login').disabled)
      assert.equal(await $('#configBox').isVisible(),false)
      await page.reload()
      await $('.account').click()
      await $('#configToggle').click()
      assert.equal(await $('#client').inputValue(),client)
      await $('#resetClient').click()
      await $('#configBox').waitFor({state:'hidden'})
      assert.equal((await page.evaluate(()=>window.polaris.call('state'))).clientId,state.clientId)
      savedProfile=await require('./login.cjs')({app,page,dir,clientId:state.clientId})
      await $('.tune').click()
      const java=await page.evaluate(()=>window.polaris.call('scanJava',true))
      console.log('Detected Java',java.map(j=>j.major+'/'+j.bits))
      await $('#rescan').click()
      await page.waitForFunction(()=>!document.querySelector('#javaList').disabled)
      assert.equal(await $('#javaList option').count(),java.length+1)
      for(const j of java){
        const option=$('#javaList option').nth(java.indexOf(j)+1)
        assert.equal(await option.isDisabled(),j.major!==21||j.bits!==64)
      }
      const best=java.find(j=>j.major===21&&j.bits===64)
      if(best){
        await $('#javaList').selectOption(best.path)
        assert.equal(await $('#javaInfo').textContent(),best.path)
        await $('#javaList').selectOption('')
        // Respond to the native picker in this staged process only.
        await app.evaluate(({dialog},file)=>{
          const original=dialog.showOpenDialog
          dialog.showOpenDialog=async()=>{
            dialog.showOpenDialog=original
            return {canceled:false,filePaths:[file]}
          }
        },best.path)
        await $('#browse').click()
        await page.waitForFunction(file=>document.querySelector('#javaList').value===file,best.path)
        await $('#save').click()
        await page.waitForFunction(()=>document.querySelector('main').hidden)
        await page.reload()
        await $('.tune').click()
        await page.waitForFunction(()=>!document.querySelector('#javaList').disabled)
        assert.equal(await $('#javaList').inputValue(),best.path)
        const data=await page.evaluate(()=>window.polaris.call('state'))
        assert.deepEqual(data.instances.map(i=>i.javaPath),[best.path,''])
        const reopened=await new Library(path.join(dir,'PolarisData')).open()
        assert.deepEqual(reopened.data.instances.map(i=>i.javaPath),[best.path,''])
        await $('#javaList').selectOption('')
        await $('#save').click()
        await page.waitForFunction(()=>document.querySelector('main').hidden)
      }
    }
    await page.keyboard.press('Escape')
    for(const [w,h] of [[830,510],[1232,693],[1540,870]]){
      await app.evaluate(({BrowserWindow},[w,h])=>BrowserWindow.getAllWindows()[0].setSize(w,h),[w,h])
      await page.waitForTimeout(150)
      const overlap=await page.evaluate(()=>{
        const r=document.querySelector('footer').getBoundingClientRect()
        const a=document.querySelector('#world').getBoundingClientRect()
        return r.right>innerWidth||r.bottom>innerHeight||r.x<innerWidth*.4||a.left>0||a.right<innerWidth||a.top>0||a.bottom<innerHeight
      })
      assert.equal(overlap,false,'layout '+w)
      if(state.instances.length){
        await $('#choose').click()
        await $('#picker').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
        const delta=await page.evaluate(()=>{
          const box=s=>document.querySelector(s).getBoundingClientRect()
          const menu=box('#picker'),bar=box('footer'),divider=box('.tune')
          return [menu.left-bar.left,menu.right-divider.left,bar.top-menu.bottom,menu.top-box('header').bottom]
        })
        console.log('picker alignment',w,delta)
        assert.ok(Math.abs(delta[0])<1&&Math.abs(delta[1])<1&&delta[2]>0&&delta[2]<18&&delta[3]>=0)
        assert.ok(await $('#picker .item-list').evaluate(el=>el.scrollWidth===el.clientWidth))
        await page.keyboard.press('Escape')
      }
      await $('.tune').click()
      await page.waitForTimeout(340)
      assert.equal(await $('#content').evaluate(x=>x.scrollWidth>x.clientWidth+3),false,'clipped settings '+w)
      await page.keyboard.press('Escape')
      if(staged){
        await $('.account').click()
        await $('#configToggle').click()
        assert.equal(await $('#content').evaluate(x=>x.scrollWidth>x.clientWidth+3),false,'clipped account '+w)
        await $('nav [data-go=download]').click()
        await $('#mc [data-mc="1.21.1"]').waitFor()
        assert.equal(await $('#content').evaluate(x=>x.scrollWidth>x.clientWidth+3),false,'clipped versions '+w)
        await $('#mc [data-mc="1.21.1"]').click()
        await $('[data-kind=NeoForge]').click()
        await page.waitForFunction(()=>!document.querySelector('#install').disabled)
        await page.waitForTimeout(240)
        assert.equal(await $('#content').evaluate(x=>x.scrollWidth>x.clientWidth+3),false,'clipped downloads '+w)
        assert.ok(await $('#install').evaluate(el=>el.getBoundingClientRect().bottom<=document.querySelector('#content').getBoundingClientRect().bottom+1),'clipped install button '+w)
        assert.ok(await $('.loader-grid button').evaluateAll(nodes=>nodes.every(x=>x.scrollWidth<=x.clientWidth+1)),'clipped loader '+w)
        assert.ok(await $('#latestBuild').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'clipped latest marker '+w)
        assert.ok(await $('#buildSelect').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'clipped build selector '+w)
        await page.keyboard.press('Escape')
        await $('#versionPicker').waitFor()
        await page.keyboard.press('Escape')
      }
    }
    if(staged&&process.argv.includes('--market')){
      await require('./market.cjs')({app,page,dir,state,assert})
    }
    assert.deepEqual(errors,[])
  }catch(e){
    if(staged){
      const page=app.windows()[0]
      if(page)console.error(await page.evaluate(()=>['h1','#info','#javaInfo','#notice','#modBody .error','#hitCount'].map(s=>document.querySelector(s)?.textContent||'')).catch(()=>[]))
    }
    throw e
  }finally{await app.close()}
  if(staged)await require('./login.cjs').reopen({dir,launch,savedProfile})
  console.log('UI checks passed')
}
run().catch(e=>{console.error(e);process.exitCode=1})
