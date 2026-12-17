const {contextBridge,ipcRenderer:i}=require('electron');
contextBridge.exposeInMainWorld('api',{pick:k=>i.invoke('pick',k),copy:t=>i.invoke('copy',t),show:f=>i.invoke('show',f),flow:o=>i.invoke('flow',o),stop:()=>i.invoke('stop'),addon:()=>i.invoke('addon'),thumbs:o=>i.invoke('thumbs',o),openimg:f=>i.invoke('openimg',f),make:o=>i.invoke('make',o),onProgress:f=>i.on('progress',(_,p)=>f(p))});
