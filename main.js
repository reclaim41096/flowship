const {app,BrowserWindow,ipcMain,dialog,shell,clipboard}=require('electron'),path=require('path');
const parse=require('./parser'),render=require('./render');
let win;
app.whenReady().then(()=>{win=new BrowserWindow({width:1240,height:800,minWidth:900,minHeight:620,autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.js')}});win.loadFile('index.html')});
app.on('window-all-closed',()=>app.quit());
ipcMain.handle('pick',async(_,kind)=>{const r=await dialog.showOpenDialog(win,kind==='folder'?{properties:['openDirectory']}:{properties:['openFile'],filters:[{name:'Music',extensions:['mp3','wav','m4a']}]});return r.filePaths[0]||''});
ipcMain.handle('copy',(_,t)=>clipboard.writeText(t));
ipcMain.handle('show',(_,f)=>shell.showItemInFolder(f));
ipcMain.handle('make',async(_,{script,ratio,captions,images,music})=>{
  const d=parse(script);if(ratio)d.ratio=ratio;if(captions)d.captions=captions;
  if(d.errors.length)throw new Error(d.errors[0]);
  const r=await dialog.showSaveDialog(win,{defaultPath:d.title.replace(/[^\w ]/g,'')+'.mp4'});
  if(!r.filePath)return '';
  await render(d,{images,music,out:r.filePath},p=>win.webContents.send('progress',p));
  return r.filePath;
});
