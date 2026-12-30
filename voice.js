// Your own voiceover: listen to each recording, then match what was said to the lines of the script.
// Recordings can be in any order, split into many parts, with retakes and mistakes in between.
const fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),{execFile}=require('child_process');
const ffmpeg=(process.env.FFMPEG||require('ffmpeg-static')).replace('app.asar','app.asar.unpacked');
const run=(cmd,args,opt={})=>new Promise((ok,no)=>execFile(cmd,args,{maxBuffer:1e8,windowsHide:true,...opt},(e,o,err)=>e?no(new Error(String(err||e).slice(-600))):ok(o)));

// ---------- Downloads (once, into the app's data folder) ----------
const WHISPER_VERSION='v1.9.2';
const WHISPER_ZIP=`https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_VERSION}/whisper-bin-x64.zip`;
const WHISPER_MODEL='https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin';
async function download(url,file,say,label){
  if(fs.existsSync(file))return file;
  const res=await fetch(url);
  if(!res.ok)throw new Error(`Could not download ${label} (${res.status}). Check your internet and try again.`);
  const total=+res.headers.get('content-length')||0,part=file+'.part',out=fs.createWriteStream(part);let got=0,last=0;
  for await(const chunk of res.body){
    out.write(chunk);got+=chunk.length;
    if(Date.now()-last>500){last=Date.now();say(`Downloading ${label}${total?` (${Math.round(got/total*100)}% of ${Math.round(total/1e6)} MB)`:''}... This happens only once.`)}
  }
  await new Promise(r=>out.end(r));fs.renameSync(part,file);return file;
}
async function whisperTools(data,say){
  const dir=path.join(data,'whisper-'+WHISPER_VERSION),cli=path.join(dir,'Release','whisper-cli.exe');
  if(!fs.existsSync(cli)){
    fs.mkdirSync(dir,{recursive:true});
    const zip=await download(WHISPER_ZIP,path.join(dir,'whisper.zip'),say,'Whisper');
    say('Unpacking Whisper...');
    await run(path.join(process.env.SystemRoot||'C:\\Windows','System32','tar.exe'),['-xf',zip,'-C',dir]);
    if(!fs.existsSync(cli))throw new Error('Whisper could not be unpacked.');
  }
  fs.mkdirSync(path.join(data,'whisper-models'),{recursive:true});
  const model=await download(WHISPER_MODEL,path.join(data,'whisper-models','ggml-base.en.bin'),say,'the Whisper English model');
  return {cli,model};
}

// ---------- Listening ----------
// Each word comes back as {w, s, e}: the word and its start and end in seconds
async function whisper(file,data,say){
  const {cli,model}=await whisperTools(data,say);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'flowship-voice-'));
  try{
    const wav=path.join(tmp,'in.wav');
    await run(ffmpeg,['-y','-loglevel','error','-i',file,'-ar','16000','-ac','1','-c:a','pcm_s16le',wav]);
    say(`Whisper is listening to ${path.basename(file)}...`);
    await run(cli,['-m',model,'-f',wav,'-l','en','-ml','1','-sow','-oj','-of',path.join(tmp,'out'),'-np','-t',String(Math.max(2,Math.min(8,os.cpus().length)))],{cwd:path.dirname(cli)});
    const j=JSON.parse(fs.readFileSync(path.join(tmp,'out.json'),'utf8'));
    return (j.transcription||[]).map(x=>({w:String(x.text||'').trim(),s:(x.offsets?.from||0)/1000,e:(x.offsets?.to||0)/1000}))
      .filter(x=>x.w&&!/^\[.*\]$|^\(.*\)$/.test(x.w));
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
const API='https://generativelanguage.googleapis.com/v1beta';
async function gemini(file,{key,model,remember,log},say){
  if(!key)throw new Error('No Gemini key saved. Add it in Make Shorts, or switch to Whisper.');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'flowship-voice-'));
  try{
    const mp3=path.join(tmp,'in.mp3');
    await run(ffmpeg,['-y','-loglevel','error','-i',file,'-ar','16000','-ac','1','-b:a','32k',mp3]);
    const data=fs.readFileSync(mp3).toString('base64');
    const ask=`Transcribe this English voice recording word by word, exactly as spoken, including repeated words, retakes and mistakes.
For every word give its start and end time in seconds from the start of the recording, with 2 decimals.
Answer with JSON only: an array of [start, end, "word"], for example [[0.00,0.31,"Your"],[0.31,0.52,"dog"]].`;
    say(`Gemini is listening to ${path.basename(file)}...`);
    let last;
    for(const use of [model,'gemini-flash-latest','gemini-flash-lite-latest'].filter((x,i,a)=>x&&a.indexOf(x)===i)){
      const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),180000);
      try{
        const r=await fetch(`${API}/models/${use}:generateContent`,{method:'POST',signal:ctl.signal,headers:{'x-goog-api-key':key,'content-type':'application/json'},
          body:JSON.stringify({contents:[{role:'user',parts:[{inline_data:{mime_type:'audio/mp3',data}},{text:ask}]}],generationConfig:{temperature:0,responseMimeType:'application/json',maxOutputTokens:65536}})});
        const j=await r.json().catch(()=>({}));
        if(!r.ok){log(`voice ${use}: error ${r.status}: ${j.error?.message||''}`);if(r.status===401||r.status===403)throw new Error('The Gemini key was not accepted.');if(r.status===429)throw new Error('Your Gemini free limit is used up for now. Try again later, or use Whisper.');last=new Error(j.error?.message||`Gemini answered ${r.status}`);continue}
        const text=(j.candidates?.[0]?.content?.parts||[]).filter(p=>!p.thought).map(p=>p.text||'').join('');
        const list=JSON.parse(text.replace(/^\s*```(json)?|```\s*$/g,'').trim());
        if(use!==model&&remember)remember(use);
        log(`voice ${use}: ${list.length} words from ${path.basename(file)}`);
        return list.map(x=>Array.isArray(x)?{s:+x[0],e:+x[1],w:String(x[2]||'')}:{s:+x.s||+x.start,e:+x.e||+x.end,w:String(x.w||x.word||'')}).filter(x=>x.w&&isFinite(x.s)&&isFinite(x.e));
      }catch(e){
        if(/not accepted|free limit/.test(e.message))throw e;
        last=e.name==='AbortError'?new Error('Gemini took too long.'):e;log(`voice ${use}: ${last.message}`);
      }finally{clearTimeout(timer)}
    }
    throw last||new Error('Gemini could not listen to the recording.');
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
// Results are saved, so each recording is only listened to once (until the file changes)
async function listen(file,engine,opt,say){
  const st=fs.statSync(file),id=crypto.createHash('sha1').update([file,st.size,st.mtimeMs,engine,'1'].join('|')).digest('hex');
  const dir=path.join(opt.data,'voice-cache'),cache=path.join(dir,id+'.json');
  if(fs.existsSync(cache))try{return JSON.parse(fs.readFileSync(cache,'utf8'))}catch(e){}
  const words=engine==='gemini'?await gemini(file,opt,say):await whisper(file,opt.data,say);
  if(!words.length)throw new Error(`No speech was found in ${path.basename(file)}.`);
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(cache,JSON.stringify(words));
  return words;
}

// ---------- Matching words to the script ----------
const norm=w=>w.toLowerCase().replace(/(\d),(\d)/g,'$1$2').replace(/[\u2019']/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(' ').filter(Boolean);
function lev(a,b){if(Math.abs(a.length-b.length)>2)return 9;const p=[...Array(b.length+1).keys()];
  for(let i=1;i<=a.length;i++){let prev=p[0];p[0]=i;for(let j=1;j<=b.length;j++){const t=p[j];p[j]=Math.min(p[j]+1,p[j-1]+1,prev+(a[i-1]===b[j-1]?0:1));prev=t}}return p[b.length]}
const memo=new Map();
const same=(a,b)=>{if(a===b)return 3;const k=a+'|'+b;let v=memo.get(k);if(v===undefined){v=sim(a,b);if(memo.size>200000)memo.clear();memo.set(k,v)}return v};
const sim=(a,b)=>(a.length>=4&&b.length>=4&&(lev(a,b)<=(a.length>=7?2:1)||a.startsWith(b)||b.startsWith(a)))?2:0;
// Lines up the script words (S) with the spoken words (T). Extra spoken words (retakes, chatter) are skipped.
// On ties the later spoken copy wins, so the last take of a line is used.
function alignSeq(S,T,{freeS=false}={}){
  const n=S.length,m=T.length,GT=1,GS=1.5,W=m+1;
  const sc=new Float32Array((n+1)*W),bt=new Uint8Array((n+1)*W);
  for(let i=1;i<=n;i++){sc[i*W]=freeS?0:-GS*i;bt[i*W]=2}
  for(let j=1;j<=m;j++){sc[j]=0;bt[j]=3} // spoken words before the script starts are free
  for(let i=1;i<=n;i++)for(let j=1;j<=m;j++){
    const k=i*W+j,s=same(S[i-1],T[j-1]),d=sc[k-W-1]+(s||-1),up=sc[k-W]-(freeS&&(j===m)?0:GS),left=sc[k-1]-(i===n?0:GT);
    if(d>=up&&d>=left){sc[k]=d;bt[k]=s?1:4}else if(up>=left){sc[k]=up;bt[k]=2}else{sc[k]=left;bt[k]=3}
  }
  const map=new Int32Array(n).fill(-1);let i=n,j=m;
  while(i>0||j>0){const b=bt[i*W+j];if(i>0&&j>0&&(b===1||b===4)){if(b===1)map[i-1]=j-1;i--;j--}else if(i>0&&(b===2||j===0))i--;else j--}
  return map;
}
// files: [{path, part}] where part is a number the user picked, or 0 for automatic
async function match(d,files,engine,opt,say=()=>{}){
  if(!files.length)throw new Error('Add your voice files first.');
  const heard=[];
  for(const [k,f] of files.entries()){say(`Listening to file ${k+1} of ${files.length}...`);heard.push({...f,words:await (opt.listen||listen)(f.path,engine,opt,say)})}
  // Script words, each tagged with its scene and line
  const S=[],owner=[];
  d.scenes.forEach((s,si)=>s.lines.forEach((l,li)=>norm(l.text).forEach(w=>{S.push(w);owner.push([si,li])})));
  // Where each file sits in the script, when the user has not set the order
  for(const h of heard){
    h.toks=[];h.words.forEach(x=>{const parts=norm(x.w),step=(x.e-x.s)/Math.max(1,parts.length);parts.forEach((w,q)=>h.toks.push({w,s:x.s+step*q,e:x.s+step*(q+1)}))});
    const mp=alignSeq(h.toks.map(t=>t.w),S,{freeS:true}),hits=[...mp].filter(x=>x>=0).sort((a,b)=>a-b);
    h.where=hits.length?hits[Math.floor(hits.length/2)]:1e9;h.found=hits.length;
  }
  const auto=[...heard].sort((a,b)=>a.where-b.where),order=new Array(heard.length);
  heard.filter(h=>h.part>0&&h.part<=heard.length).forEach(h=>{if(!order[h.part-1])order[h.part-1]=h});
  for(const h of auto)if(!order.includes(h)){const free=order.findIndex((x,i)=>!x&&i<heard.length);order[free>=0?free:order.length]=h}
  const seq=order.filter(Boolean);
  const T=[];seq.forEach((h,fi)=>h.toks.forEach(t=>T.push({...t,f:fi})));
  const map=alignSeq(S,T.map(t=>t.w));
  // Turn word matches into one cut per line
  const lines=[],missing=[],split=[];let at=0;
  d.scenes.forEach((s,si)=>s.lines.forEach((l,li)=>{
    const n=norm(l.text).length,idx=[...Array(n).keys()].map(q=>at+q);at+=n;
    const got=idx.filter(q=>map[q]>=0);
    const label=d.shots?`Shot ${s.id}`:`Scene ${si+1}`;
    if(!n||got.length<Math.max(1,Math.ceil(n*0.4))){missing.push({label,text:l.text});lines.push(null);return}
    const fs_=got.map(q=>T[map[q]].f),f=fs_.sort((a,b)=>fs_.filter(x=>x===b).length-fs_.filter(x=>x===a).length)[0];
    if(new Set(got.map(q=>T[map[q]].f)).size>1)split.push(label);
    const mine=got.filter(q=>T[map[q]].f===f),first=T[map[mine[0]]],lastT=T[map[mine[mine.length-1]]];
    const before=mine[0]-idx[0],after=idx[idx.length-1]-mine[mine.length-1];
    lines.push({si,li,label,f,start:first.s-before*0.3,end:lastT.e+after*0.3,idx,mine});
  }));
  // Keep cuts inside their own part of the recording, with a little air at each end
  const byFile=seq.map((_,fi)=>lines.filter(x=>x&&x.f===fi).sort((a,b)=>a.start-b.start));
  byFile.forEach(list=>list.forEach((x,k)=>{
    const prev=list[k-1],next=list[k+1];
    x.start=Math.max(0,x.start-0.06,prev?(prev.end+x.start)/2:0);
    x.end=Math.min(x.end+0.12,next?(x.end+next.start)/2:Infinity);
    if(x.end<=x.start+0.2)x.end=x.start+0.2;
  }));
  // Word times inside each line, for captions that follow the real voice
  for(const x of lines.filter(Boolean)){
    const t=x.idx.map(q=>map[q]>=0&&T[map[q]].f===x.f?{s:T[map[q]].s-x.start,e:T[map[q]].e-x.start}:null);
    for(let q=0;q<t.length;q++)if(!t[q]){let a=q-1;while(a>=0&&!t[a])a--;let b=q+1;while(b<t.length&&!t[b])b++;
      const from=a>=0?t[a].e:0,to=b<t.length?t[b].s:x.end-x.start,gap=b-a-1,pos=q-a;t[q]={s:from+(to-from)*(pos-1)/gap,e:from+(to-from)*pos/gap}}
    const len=x.end-x.start;
    x.words=t.map(w=>({s:Math.max(0,Math.min(len,w.s)),e:Math.max(0,Math.min(len,w.e))}));
  }
  const report={files:seq.map((h,fi)=>{const mine=lines.filter(x=>x&&x.f===fi);return {path:h.path,name:path.basename(h.path),order:fi+1,first:mine[0]?.label||'',last:mine[mine.length-1]?.label||'',count:mine.length,words:h.words.length}}),
    missing,split,matched:lines.filter(Boolean).length,total:lines.length};
  return {lines:lines.map(x=>x&&{si:x.si,li:x.li,file:seq[x.f].path,start:+x.start.toFixed(3),end:+x.end.toFixed(3),words:x.words}),report};
}
// Puts the matched cuts onto the script lines, so the renderer uses them instead of Piper
function attach(d,lines){for(const x of lines)if(x)d.scenes[x.si].lines[x.li].voice={file:x.file,start:x.start,end:x.end,words:x.words};return d}
module.exports={match,attach,norm,alignSeq};
