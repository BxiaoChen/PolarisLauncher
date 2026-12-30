'use strict'
// Geometry is expressed in the original illustration's coordinates.
const scenery=(()=>{
  const world=document.querySelector('#world'),canvas=world.querySelector('canvas')
  const ctx=canvas.getContext('2d')
  const w=1672,h=941, tau=2*Math.PI
  let tx=0,ty=0,x=0,y=0,frame=0,last=0,t=0,mode='full',amount=.55
  const rand=(a,b)=>a+(b-a)*Math.random()
  const range=(n,f)=>Array.from({length:n},f)
  const stars=range(108,()=>[rand(342,895),rand(0,341),rand(.4,1.6),rand(0,6),rand(.5,2)])
  const petals=range(23,()=>[rand(0,w),rand(0,h),rand(.4,1),rand(0,tau)])
  const motes=range(49,()=>[rand(0,tau),rand(1,4),rand(0,1),rand(.035,.105)])
  const water=range(28,()=>[rand(694,716),rand(0,1),rand(.45,1.8)])
  const lake=range(35,()=>[rand(410,563),rand(728,859),rand(2,14),rand(0,tau)])
  function resize(){
    const scale=Math.max(innerWidth/w,innerHeight/h)*1.022
    const d=Math.min(scale*devicePixelRatio,1.22)
    world.style.width=w*scale+'px'
    world.style.height=h*scale+'px'
    canvas.width=Math.round(w*d)
    canvas.height=Math.round(h*d)
    ctx.setTransform(d,0,0,d,0,0)
  }
  function glow(u,v,r,color,alpha){
    const g=ctx.createRadialGradient(u,v,0,u,v,r)
    g.addColorStop(0,color)
    g.addColorStop(1,'transparent')
    ctx.globalAlpha=alpha
    ctx.fillStyle=g
    ctx.fillRect(u-r,v-r,r*2,r*2)
  }
  function sparkle(u,v,size,light){
    ctx.fillStyle='#fff3fa'
    ctx.globalAlpha=light
    ctx.beginPath()
    ctx.moveTo(u,v-size*3)
    ctx.lineTo(u+.55*size,v-.46*size)
    ctx.lineTo(u+size*2.5,v)
    ctx.lineTo(u+.55*size,v+.46*size)
    ctx.lineTo(u,v+size*3)
    ctx.lineTo(u-.55*size,v+.46*size)
    ctx.lineTo(u-size*2.5,v)
    ctx.lineTo(u-.55*size,v-.46*size)
    ctx.closePath()
    ctx.fill()
  }
  function draw(){
    ctx.clearRect(0,0,w,h)
    ctx.globalCompositeOperation='lighter'
    for(const [u,v,s,p,f] of stars){
      if(u>511&&u<788&&v>202)continue
      const light=Math.pow(.5+.5*Math.sin(t*f+p),4)
      sparkle(u,v,s,light*.8)
    }
    const pulse=.5+.5*Math.sin(t*1.45)
    glow(634,266,147,'#ff529b',.06+pulse*.1)
    glow(737,343,48,'#ff993e',.12+.14*pulse)
    glow(662,515,91,'#ff5f8d',.14*pulse)
    glow(1121,277,16,'#ff3574',.18*pulse)
    // The near half of the orbit passes in front of the island.
    for(let j=0;j<2;j++){
      for(let k=14;k>=0;k--){
        const a=t*.79+j*Math.PI-k*.018
        const u=660+220*Math.cos(a),v=377-45*Math.cos(a)+40*Math.sin(a)
        if(Math.sin(a)<0 && u>537 && u<792)continue
        if(!k){glow(u,v,18,'#ff6f99',.68);sparkle(u,v,3,.94)}
        else {ctx.globalAlpha=(15-k)*.036;ctx.fillStyle='#ffb1c5';ctx.fillRect(u,v,2,1.5)}
      }
    }
    for(const [a,s,offset,speed] of motes){
      const f=(offset+t*speed)%1, r=146+95*f
      const u=665+Math.cos(a+.125*t)*r, v=362+Math.sin(a+.125*t)*r*.65-34*f
      ctx.globalAlpha=Math.sin(Math.PI*f)*.72
      ctx.fillStyle='#ffbadc';ctx.fillRect(u,v,s,s)
    }
    for (const [u,p,s] of water){
      const f=(t*(1+s*.54)+p)%1
      ctx.globalAlpha=Math.sin(f*Math.PI)*.53
      ctx.fillStyle='#d5edff'
      ctx.fillRect(u,391+f*f*100,s,3+f*6)
    }
    for(const [u,v,l,p] of lake){
      ctx.globalAlpha=.32*Math.pow(.5+.5*Math.sin(t*2.35+p),3)
      ctx.fillStyle='#ffafcf';ctx.fillRect(u+Math.sin(p+t)*5,v,l,1.4)
    }
    if(mode==='soft')return
    const f=t%13
    if(f<1.5){
      const u=832-f*252,v=30+f*115
      const grad=ctx.createLinearGradient(u,v,u+115,v-51)
      grad.addColorStop(0,'#fff2fa');grad.addColorStop(1,'transparent')
      ctx.globalAlpha=Math.sin(Math.PI*f/1.5)*.76
      ctx.strokeStyle=grad;ctx.lineWidth=1.6
      ctx.beginPath();ctx.moveTo(u,v);ctx.lineTo(u+115,v-51);ctx.stroke()
    }
    ctx.globalCompositeOperation='source-over'
    for(const [a,b,s,p] of petals){
      const u=(a+t*(10+s*12)+Math.sin(t*.84+p)*25)%(w+60)-30
      const v=(b+t*(14+s*17)+Math.cos(t+p)*13)%(h+60)-30
      if(u>963&&u<1280&&v<440)continue
      ctx.save()
      ctx.translate(u,v);ctx.rotate(p+t*.8)
      ctx.scale(s*(.24+.76*Math.abs(Math.sin(p+t*1.36))),s)
      ctx.beginPath();ctx.moveTo(-5,0);ctx.bezierCurveTo(0,-6,6,-3,7,0);ctx.quadraticCurveTo(0,4,-5,0)
      ctx.fillStyle='#ffb3d1';ctx.globalAlpha=.66*s;ctx.fill();ctx.restore()
    }
  }
  function tick(now){
    const dt=Math.min((now-last)/1000,.06)
    frame=requestAnimationFrame(tick)
    if(mode==='soft'&&dt<.032)return
    last=now;t+=dt*(mode==='soft'?.65:1)
    const damp=1-Math.exp(-dt*4)
    x+=(tx*amount-x)*damp;y+=(ty*amount-y)*damp
    world.style.transform='translate3d('+x+'px,'+y+'px,0)'
    draw()
  }
  function sync(){
    cancelAnimationFrame(frame)
    if(mode==='off'||document.hidden){
      ctx.clearRect(0,0,w,h);world.style.transform='none'
    }else{last=performance.now();frame=requestAnimationFrame(tick)}
  }
  addEventListener('resize',resize)
  document.addEventListener('visibilitychange',sync)
  addEventListener('pointermove',e=>{
    tx=(.5-e.clientX/innerWidth)*innerWidth*.017
    ty=(.5-e.clientY/innerHeight)*innerHeight*.017
  })
  document.addEventListener('pointerleave',()=>{tx=ty=0})
  resize()
  return (motion,sensitivity)=>{mode=motion;amount=sensitivity/100;sync()}
})()
