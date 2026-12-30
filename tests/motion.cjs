const assert=require('node:assert/strict')
module.exports=async function verifyMotion({page}){
  const check=()=>page.evaluate(()=>{
    const $=s=>document.querySelector(s),logo=$('#orbitLogo').getBoundingClientRect()
    const light=getComputedStyle($('.launch-light')),glint=getComputedStyle($('.launch-light'),'::after')
    const title=$('.brand>span').getBoundingClientRect()
    return {left:logo.left>=0&&logo.left<innerWidth*.1&&logo.right<title.left&&title.left-logo.right<logo.width*.25,
      centered:Math.abs(logo.top+logo.height/2-title.top-title.height/2)<1,
      star:getComputedStyle($('.orbit-core')).transform,orbit:getComputedStyle($('.orbit-turn')).transform,
      loops:$('#orbitLogo').getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations===Infinity).length,
      light:Number(light.opacity),path:glint.offsetPath,distance:glint.offsetDistance,play:glint.animationPlayState,beam:glint.content,
      text:$('#play').innerText}
  })
  await page.mouse.move(250,250)
  const a=await check()
  assert.ok(a.left&&a.centered,'animated logo to the left of the launcher title')
  assert.equal(a.loops,3)
  assert.equal(a.light,0)
  assert.equal(a.play,'paused')
  await page.locator('#play').hover()
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('.launch-light')).opacity)>.95)
  const b=await check()
  assert.notEqual(a.orbit,b.orbit)
  assert.notEqual(a.star,b.star)
  assert.equal(b.play,'running')
  assert.match(b.path,/inset/)
  assert.match(b.text,/登录账号/)
  await page.waitForTimeout(140)
  assert.notEqual((await check()).distance,b.distance)
  await page.mouse.move(250,250)
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.launch-light')).visibility==='hidden')
  const c=await check()
  assert.equal(c.play,'paused')
  assert.equal(c.light,0)
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.locator('#play').hover()
  const d=await check()
  assert.equal(d.loops,0)
  assert.equal(d.beam,'none')
  assert.equal(d.light,1)
  await page.mouse.move(250,250)
  await page.emulateMedia({reducedMotion:'no-preference'})
  console.log('Orbit, moving hover light, pause on leave and reduced motion passed')
}
