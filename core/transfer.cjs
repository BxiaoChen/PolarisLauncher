const fs = require('node:fs/promises')
const { createWriteStream } = require('node:fs')
const { pipeline } = require('node:stream/promises')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { checksum } = require('@xmcl/core')
const { createNodeInstallRuntime } = require('@xmcl/installer')
const { spawn } = require('node:child_process')

async function request(url, signal, tries = 3, timeout = 20000, accept = response => response.ok) {
  for (let i=0; i<tries; i++) {
    signal?.throwIfAborted()
    const deadline = AbortSignal.timeout(timeout)
    try {
      const r = await fetch(url, {signal: signal ? AbortSignal.any([deadline, signal]) : deadline})
      if (accept(r)) return r
      await r.body?.cancel()
      if ([400,403,404].includes(r.status)) i=tries
      throw new Error('HTTP ' + r.status)
    } catch(e) {
      signal?.throwIfAborted()
      if (i+1>=tries) throw new Error(new URL(url).hostname + ' · ' + (e.cause?.code || e.message))
      await delay(350*(i+1),null,{signal})
    }
  }
}
function within(root, file) {
  const relative = path.relative(root,file)
  if (!relative || path.isAbsolute(relative) || relative.split(path.sep).includes('..')) throw new Error('非法文件路径')
  return file
}
const validator = createNodeInstallRuntime()
async function valid(file, location=file.path, known) {
  const stat = await validator.stat(location)
  if (!stat || (!stat.size && !file.checksum?.value) || (file.size>=0 && file.size!==stat.size)) return false
  if (file.checksum?.value) {
    const expected=file.checksum.value.toLowerCase()
    if(known?.[expected]===stat.mtimeMs && file.size===stat.size) return true
    const ok=await checksum(location,file.checksum.algorithm)===expected
    if(ok && known)known[expected]=stat.mtimeMs
    return ok
  }
  return file.validator ? validator.validate(location,file.validator) : true
}
async function transfer(file,signal,bytes) {
  const tmp = file.path + '.polaris-part'
  const urls = [...new Set(file.urls.filter(Boolean).map(u=>u.replace(/^http:/,'https:')).filter(u=>u.startsWith('https://')))]
  if (!urls.length) throw new Error('缺少下载地址 · ' + path.basename(file.path))
  await fs.mkdir(path.dirname(file.path),{recursive:true})
  let last
  for (let i=0; i<3; i++) {
    for (const url of urls) {
      signal.throwIfAborted()
      try {
        const r = await request(url, signal, 1, file.size>1e6 || file.validator==='zip' ? 120000 : 30000)
        if (r.status!==200) { await r.body?.cancel(); throw new Error('HTTP ' + r.status) }
        const dest = createWriteStream(tmp)
        await pipeline(r.body, dest, {signal})
        bytes(dest.bytesWritten)
        if (!await valid(file,tmp)) throw new Error('文件校验失败')
        await fs.rename(tmp,file.path)
        return
      } catch (e) {
        await fs.unlink(tmp).catch(()=>{})
        signal.throwIfAborted()
        last=e
        if (!/HTTP 40[34]/.test(e.message)) break
      }
    }
    if(i<2) await delay(450*(i+1),null,{signal})
  }
  throw new Error(path.basename(file.path) + ' · ' + last.message)
}
async function runProcessor(command,signal,cwd) {
  const proc = spawn(command.executable, command.args, {
    cwd: command.cwd || cwd, env: {...process.env,...command.env}, windowsHide:true, signal,
    stdio:['ignore','pipe','pipe']
  })
  let log=''
  for (const stream of [proc.stdout,proc.stderr]) stream.on('data',chunk=>log=(log+chunk.toString()).slice(-1600))
  return new Promise((resolve,reject)=>{
    proc.on('error',reject)
    proc.on('close',code=>code===0 ? resolve() : reject(new Error('加载器处理失败 ('+code+') '+log)))
  })
}
function downloads(root, signal, progress) {
  let transferred=0
  async function batch(files, title, check=true, known) {
    signal.throwIfAborted()
    const queue=[...new Map(files.filter(Boolean).map(f=>[within(root,f.path),f])).values()]
    let next=0,done=0,failed
    const abort = new AbortController()
    const stop = AbortSignal.any([signal,abort.signal])
    const emit=()=>progress({title,done,total:queue.length,bytes:transferred})
    emit()
    async function worker() {
      while(next<queue.length && !failed) {
        const file=queue[next++]
        try {
          stop.throwIfAborted()
          if (!check || file.replace || !await valid(file,file.path,known)) {
            await transfer(file,stop,n=>transferred+=n)
            if(known && file.checksum?.value) known[file.checksum.value]=(await fs.stat(file.path)).mtimeMs
          }
          done++
          emit()
        } catch(e) { if(!failed) { failed=e; abort.abort() } }
      }
    }
    await Promise.all(Array.from({length:Math.min(queue.length,20)},worker))
    if (failed) throw failed
  }
  const runtime=createNodeInstallRuntime({
    signal,
    download:files=>batch(files,'下载组件',false),
    runJava:cmd=>{
      progress({title:'运行加载器安装步骤',bytes:transferred})
      return runProcessor(cmd,signal,root)
    }
  })
  const materialize=runtime.materialize
  runtime.materialize=ops=>{
    for(const op of ops) within(root,op.path)
    return materialize(ops)
  }
  return {batch,runtime}
}
module.exports={downloads,request,within,valid}
