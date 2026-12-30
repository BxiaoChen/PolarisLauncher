const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('polaris',{
  async call(method,payload){
    const result=await ipcRenderer.invoke('action',method,payload)
    if (result.error)throw new Error(result.error)
    return result.value
  },
  on(event,callback){
    if(['progress','state','notice'].includes(event))ipcRenderer.on(event,(_event,value)=>callback(value))
  }
})
