const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID}=require('node:crypto')

async function writeJSON(file,value) {
  await fs.mkdir(path.dirname(file),{recursive:true})
  const part=file+'.'+randomUUID()+'.tmp'
  await fs.writeFile(part,JSON.stringify(value,null,2)+'\n')
  await fs.rename(part,file)
}
module.exports={writeJSON}
