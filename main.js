const {app,BrowserWindow,ipcMain,dialog,shell,clipboard,nativeImage,safeStorage}=require('electron'),path=require('path');
const parse=require('./parser'),render=require('./render');
const bridge=require('./bridge'),addMusic=require('./music'),shorts=require('./shorts'),voice=require('./voice');
let win;
app.whenReady().then(()=>{win=new BrowserWindow({width:1240,height:800,minWidth:900,minHeight:620,autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.js')}});win.loadFile('index.html');win.on('page-title-updated',e=>{e.preventDefault();win.setTitle('Flowship '+app.getVersion())});checkForUpdate();bridge.listen(p=>win.webContents.send('progress',p))});
app.on('window-all-closed',()=>app.quit());
ipcMain.handle('pick',async(_,kind)=>{const r=await dialog.showOpenDialog(win,kind==='folder'?{properties:['openDirectory']}:kind==='video'?{properties:['openFile'],filters:[{name:'Video',extensions:['mp4','mov','mkv','m4v']}]}:{properties:['openFile'],filters:[{name:'Music',extensions:['mp3','wav','m4a']}]});return r.filePaths[0]||''});
ipcMain.handle('copy',(_,t)=>clipboard.writeText(t));
ipcMain.handle('show',(_,f)=>shell.showItemInFolder(f));
// Your own voice files: listen (Whisper or Gemini), match to the script, then put the cuts on the lines
const voiceOpt=()=>({data:app.getPath('userData'),key:getKey(),model:readSettings().voiceModel,log,remember:m=>{const s=readSettings();s.voiceModel=m;writeSettings(s)}});
const say=t=>win.webContents.send('voiceprogress',t);
async function useMyVoice(d,mine){
  const r=await voice.match(d,mine.files,mine.engine,voiceOpt(),say);
  if(r.report.missing.length&&!mine.allowMissing)throw new Error('MISSING:'+JSON.stringify(r.report.missing));
  voice.attach(d,r.lines);
  d.scenes.forEach(s=>s.lines.forEach(l=>{if(!l.voice)l.voice={silent:Math.max(1,l.text.split(/\s+/).length/2.5)}}));
  say('');return r.report;
}
ipcMain.handle('voicepick',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile','multiSelections'],filters:[{name:'Voice recordings',extensions:['mp3','wav','m4a','aac','ogg','flac','webm','opus']}]});return r.filePaths});
ipcMain.handle('voicematch',async(_,{script,files,engine})=>{
  const d=parse(script);if(d.errors.length)throw new Error(d.errors[0]);
  log(`--- Flowship ${app.getVersion()}: matching ${files.length} voice files with ${engine}`);
  try{const r=await voice.match(d,files,engine,voiceOpt(),say);say('');return r.report}
  catch(e){log('Voice matching failed: '+e.message);say('');throw e}
});
ipcMain.handle('make',async(_,{script,ratio,captions,images,music,voice:v,mine})=>{
  const d=parse(script);d.voice=v;if(ratio)d.ratio=ratio;if(captions)d.captions=captions;
  if(d.errors.length)throw new Error(d.errors[0]);
  if(mine)await useMyVoice(d,mine);
  const r=await dialog.showSaveDialog(win,{defaultPath:d.title.replace(/[^\w ]/g,'')+'.mp4'});
  if(!r.filePath)return '';
  await render(d,{images,music,out:r.filePath},p=>win.webContents.send('progress',p));
  return r.filePath;
});
ipcMain.handle('ad',async(_,{script,music,mine})=>{
  const ad=require('./ad'),d=ad.lines(ad.parse(script));
  await useMyVoice(d,mine);
  const cuts=d.scenes.map(s=>s.lines[0].voice.file?s.lines[0].voice:null);
  const f=await dialog.showOpenDialog(win,{title:'Choose the ad folder',properties:['openDirectory']});
  if(f.canceled)return '';
  const r=await dialog.showSaveDialog(win,{defaultPath:'Ad.mp4'});
  if(!r.filePath)return '';
  await ad.make(script,{folder:f.filePaths[0],out:r.filePath,music,cuts},p=>win.webContents.send('progress',p));
  return r.filePath;
});
ipcMain.handle('flow',(_,{script,ratio,images,portraits})=>{
  const d=parse(script);if(ratio)d.ratio=ratio;const p=parse(script).prompts.map(x=>x.replace(/(16:9|9:16) frame/,d.ratio+' frame'));
  if(d.errors.length)throw new Error(d.errors[0]);
  let folder=images,items=p.map((prompt,i)=>({n:i+1,prompt,tags:d.tags[i]}));
  if(portraits){
    folder=path.join(images,'references');require('fs').mkdirSync(folder,{recursive:true});
    items=d.portraits.map(x=>({n:x.n,prompt:x.prompt.replace(/(16:9|9:16) frame/,d.ratio+' frame')}));
  }
  items=items.map(x=>({...x,tall:d.ratio==='9:16'})).filter(x=>!render.findImage(folder,x.n));
  bridge.start(folder,items);return items.length;
});
ipcMain.handle('stop',()=>bridge.stop());
ipcMain.handle('addon',()=>shell.openPath(path.join(process.resourcesPath,'extension')));
// Downloads new GitHub releases in the background, then asks before restarting
function checkForUpdate(){
  if(!app.isPackaged)return;
  const {autoUpdater}=require('electron-updater');
  autoUpdater.on('error',e=>console.log('Update check failed:',e.message));
  autoUpdater.on('update-downloaded',async i=>{
    const r=await dialog.showMessageBox(win,{message:`Flowship ${i.version} is ready.`,detail:'Restart to update. Choose Later if a video is still being made.',buttons:['Restart now','Later'],cancelId:1});
    if(r.response===0)autoUpdater.quitAndInstall(true,true);
  });
  autoUpdater.checkForUpdates().catch(()=>{});
}
// Small previews of the pictures already in the folder (cached so reopening is quick)
const thumbCache=new Map();
ipcMain.handle('thumbs',(_,{images,count})=>{
  const out={};
  for(let n=1;n<=count;n++){
    const f=render.findImage(images,n);if(!f)continue;
    try{
      const key=f+require('fs').statSync(f).mtimeMs;
      if(!thumbCache.has(key))thumbCache.set(key,nativeImage.createFromPath(f).resize({width:420,quality:'good'}).toDataURL());
      out[n]={url:thumbCache.get(key),file:f};
    }catch(e){}
  }
  return out;
});
ipcMain.handle('openimg',(_,f)=>shell.openPath(f));
// Music under a finished video: loops the track, keeps the picture exactly as it is
ipcMain.handle('addmusic',(_,o)=>addMusic(o,p=>win.webContents.send('musicprogress',p)));
// Settings saved on this PC only (the Gemini key is encrypted with the Windows account when possible)
const settingsFile=()=>path.join(app.getPath('userData'),'settings.json');
const readSettings=()=>{try{return JSON.parse(require('fs').readFileSync(settingsFile(),'utf8'))}catch(e){return {}}};
const writeSettings=s=>require('fs').writeFileSync(settingsFile(),JSON.stringify(s));
const getKey=()=>{const s=readSettings();if(!s.key)return '';try{return s.enc?safeStorage.decryptString(Buffer.from(s.key,'base64')):s.key}catch(e){return ''}};
ipcMain.handle('settings',()=>({hasKey:!!getKey()}));
ipcMain.handle('savekey',(_,key)=>{
  const s=readSettings();key=String(key||'').trim();delete s.model;
  if(!key){delete s.key;delete s.enc}
  else if(safeStorage.isEncryptionAvailable()){s.key=safeStorage.encryptString(key).toString('base64');s.enc=true}
  else{s.key=key;s.enc=false}
  writeSettings(s);return !!key;
});
// Shorts: find the best parts, then build each one as a 9:16 video
// A plain text log of what happened when Gemini was asked, so problems can be checked
const logFile=()=>path.join(app.getPath('userData'),'shorts-log.txt');
const log=t=>{try{const f=logFile(),fs=require('fs');if(fs.existsSync(f)&&fs.statSync(f).size>200000)fs.writeFileSync(f,'');fs.appendFileSync(f,`${new Date().toISOString()}  ${t}\n`)}catch(e){}};
ipcMain.handle('findshorts',(_,{script,count})=>{
  const d=parse(script);if(d.errors.length)throw new Error(d.errors[0]);
  log(`--- Flowship ${app.getVersion()}: finding Shorts for "${d.title}"`);
  return shorts.pick(d,{count,key:getKey(),model:readSettings().model,log,remember:m=>{const s=readSettings();s.model=m;writeSettings(s)}});
});
ipcMain.handle('shortslog',()=>{const f=logFile();if(!require('fs').existsSync(f))require('fs').writeFileSync(f,'');return shell.openPath(f)});
ipcMain.handle('makeshorts',async(_,{script,parts,images,music,voice:v,captions,fit,mine})=>{
  const d=parse(script);d.voice=v;if(captions)d.captions=captions;
  if(d.errors.length)throw new Error(d.errors[0]);
  if(mine)await useMyVoice(d,{...mine,allowMissing:true});
  return shorts.make(d,parts,{images,music,fit,folder:path.join(images,'Shorts')},render,p=>win.webContents.send('shortsprogress',p));
});
