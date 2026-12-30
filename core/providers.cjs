'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {writeJSON}=require('./storage.cjs')

// Configuration only. Never send this key to the renderer or to Modrinth.
class Providers{
  constructor(root,storage){
    this.file=path.join(root,'providers.json')
    this.storage=storage
  }
  async configured(){
    try{return !!JSON.parse(await fs.readFile(this.file,'utf8')).curseForge}
    catch(e){if(e.code==='ENOENT')return false;throw new Error('无法读取下载源配置')}
  }
  async save(value){
    if(value===null){await writeJSON(this.file,{});return false}
    const key=String(value||'').trim()
    if(!key||key.length>512||/\s/.test(key))throw new Error('请填写有效的 CurseForge API Key')
    if(!this.storage.isEncryptionAvailable())throw new Error('无法使用本机加密存储，未保存密钥')
    await writeJSON(this.file,{curseForge:this.storage.encryptString(key).toString('base64')})
    return true
  }
}
module.exports={Providers}
