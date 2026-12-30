'use strict'
const {primaryFile,apiID,compatible,target}=require('./modrinth.cjs')

function present(project,versions,files){
  const byHash=new Map()
  for(const v of versions)for(const f of v.files||[]){
    if(f.hashes?.sha512)byHash.set(f.hashes.sha512.toLowerCase(),v.id)
  }
  return files.filter(f=>f.record?.project===project||byHash.has(f.hash)).map(f=>({
    ...f,version:f.record?.version||byHash.get(f.hash)
  }))
}
function blocks(rule,project,version){
  if(rule.version_id)return rule.version_id===version
  return !!rule.project_id&&rule.project_id===project
}

// A late edge can pin a shared library which was already selected. Rebuild the graph
// with those constraints, so dependencies of the superseded version disappear too.
async function resolveGraph(api,instance,root,version,files,adjustments=new Map()){
  target(instance)
  apiID(root)
  apiID(version)
  const catalog=new Map()
  function load(id){
    apiID(id)
    if(!catalog.has(id))catalog.set(id,Promise.all([api.project(id),api.versions(instance,id)]))
    return catalog.get(id)
  }
  let previous=new Map()
  for(let pass=0;pass<8;pass++){
    const queue=[root],pins=new Map([[root,version]]),nodes=new Map()
    let optional=0
    for(let i=0;i<queue.length;i++){
      if(queue.length>64)throw new Error('必需前置超过 64 项，请检查项目依赖')
      const id=queue[i]
      const [project,versions]=await load(id)
      const title=project.title
      const pin=pins.get(id)||previous.get(id)||adjustments.get(id)
      let chosen=pin?versions.find(v=>v.id===pin):null
      if(pin&&!chosen){
        if(id===root)throw new Error(title+' 所选版本已不可用，请刷新版本列表')
        chosen=await api.version(instance,pin)
        if(chosen.id!==pin||chosen.project_id!==id)throw new Error(title+' 的前置项目与指定版本不一致')
      }
      const matches=present(id,chosen?[...versions,chosen]:versions,files)
      if(matches.length>1)throw new Error(title+' 有多个本地版本，请先在模组目录中处理重复文件')
      const existing=matches[0]
      if(existing?.disabled)throw new Error(title+' 已停用，请在「本地模组」中启用后重试')
      chosen??=versions.find(v=>v.id===existing?.version)||versions[0]
      if(!chosen||!compatible(chosen,instance)||chosen.project_id!==id)
        throw new Error(title+' 缺少适用于 '+instance.mc+' '+instance.kind+' 的版本，未安装任何文件')
      const file=primaryFile(chosen)
      const action=!existing?'install':existing.hash===file.hash?'keep':'replace'
      const node={id,title,version:apiID(chosen.id),number:chosen.version_number,type:chosen.version_type,
        file,action,existing,required:[],conflicts:[]}
      nodes.set(id,node)
      for(const dep of chosen.dependencies||[]){
        if(dep.dependency_type==='optional'){optional++;continue}
        if(dep.dependency_type==='incompatible'){
          if(dep.project_id||dep.version_id)node.conflicts.push({project_id:dep.project_id,version_id:dep.version_id})
          continue
        }
        if(dep.dependency_type!=='required')continue
        let child=dep.project_id
        if(!child&&dep.version_id)child=(await api.version(instance,apiID(dep.version_id))).project_id
        if(!child)throw new Error(title+' 未提供必需前置的下载编号，请检查项目说明')
        apiID(child)
        node.required.push({project:child,version:dep.version_id||''})
        if(dep.version_id){
          const locked=apiID(dep.version_id)
          if(pins.has(child)&&pins.get(child)!==locked)
            throw new Error('多个模组要求不同的前置版本，请选择其他模组版本再试')
          pins.set(child,locked)
        }
        if(!queue.includes(child))queue.push(child)
      }
    }
    const retry=[...nodes.values()].some(n=>(pins.has(n.id)&&n.version!==pins.get(n.id))||
      (!pins.has(n.id)&&previous.has(n.id)))
    if(retry){previous=pins;continue}
    const items=[...nodes.values()]
    const names=new Set()
    for(const n of items){
      n.locked=pins.has(n.id)
      const name=n.file.name.toLowerCase()
      if(names.has(name))throw new Error('两个项目提供了同名文件，请更换版本')
      names.add(name)
      const occupied=files.find(f=>f.name.toLowerCase().replace(/\.disabled$/,'')===name&&f.name!==n.existing?.name)
      if(occupied)throw new Error('已有同名文件，未覆盖 '+occupied.name)
      for(const conflict of n.conflicts){
        const other=items.find(r=>blocks(conflict,r.id,r.version))
        if(other)throw new Error(n.title+' 与 '+other.title+' 不兼容')
        const registered=files.find(f=>!f.disabled&&f.record&&!nodes.has(f.record.project)&&blocks(conflict,f.record.project,f.record.version))
        if(registered)throw new Error(n.title+' 与已安装的 '+registered.record.title+' 不兼容')
        if(conflict.project_id&&!nodes.has(conflict.project_id)&&files.some(f=>!f.disabled&&!f.record)){
          const v=await api.versions(instance,apiID(conflict.project_id))
          const foreign=present(conflict.project_id,v,files).find(f=>!f.disabled&&blocks(conflict,conflict.project_id,f.version))
          if(foreign)throw new Error(n.title+' 与本地文件 '+foreign.name+' 不兼容')
        }
      }
      for(const {disabled,record} of files){
        if(disabled||!record||nodes.has(record.project))continue
        if(record.required?.some(dep=>dep.project===n.id&&dep.version&&dep.version!==n.version))
          throw new Error(record.title+' 需要另一个版本的 '+n.title+'，请先检查前置版本')
        if(record.conflicts?.some(rule=>blocks(rule,n.id,n.version)))
          throw new Error(record.title+' 与 '+n.title+' 不兼容')
      }
    }
    return {items,optional}
  }
  throw new Error('无法确定相互兼容的前置版本，未安装任何文件')
}
module.exports={resolveGraph}
