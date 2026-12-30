const fs=require('fs'),path=require('path'),os=require('os'),{execFile}=require('child_process');
const run=(cmd,args,opt={})=>new Promise((ok,no)=>execFile(cmd,args,{maxBuffer:1e8,...opt},(e,o,err)=>e?no(new Error(String(err||e).slice(-600))):ok(o)));
const ffmpeg=(process.env.FFMPEG||require('ffmpeg-static')).replace('app.asar','app.asar.unpacked');
// Voices that are not bundled are downloaded once into the app's data folder
async function voiceFile(name){
  const file=`en_US-${name}-medium.onnx`,bundled=path.join(process.resourcesPath,'voices',file);
  if(fs.existsSync(bundled))return bundled;
  const dir=path.join(require('electron').app.getPath('userData'),'voices-v2'),local=path.join(dir,file);
  fs.mkdirSync(dir,{recursive:true});
  for(const f of [file+'.json',file]){
    const target=path.join(dir,f);
    if(fs.existsSync(target))continue;
    const res=await fetch(`https://huggingface.co/rhasspy/piper-voices/resolve/6199368b7e3f2f3b8033a697872ecbad2969f93e/en/en_US/${name}/medium/${f}`);
    if(!res.ok)throw new Error('Could not download the voice. Check your internet and try again.');
    fs.writeFileSync(target+'.part',Buffer.from(await res.arrayBuffer()));
    fs.renameSync(target+'.part',target);
  }
  return local;
}
// Clear and loud: trim mud, lift the 3 kHz speech range, then compress so quiet words come up
const WARM='highpass=f=80,equalizer=f=250:t=q:w=1:g=-2,equalizer=f=3000:t=q:w=1:g=4,equalizer=f=7000:t=q:w=1.5:g=2,acompressor=threshold=0.063:ratio=3:attack=5:release=80:makeup=3';
// Male 1: about 7% higher at the same speed, with less boom in the low end
const LIGHT='aresample=44100,asetrate=47187,aresample=44100,atempo=0.93458,highpass=f=110,equalizer=f=200:t=q:w=1:g=-3,';
// Piper voices: free, offline, bundled with the installer
async function speak(text,voice,out,pad=0.25){
  const root=process.resourcesPath,raw=out+'.raw.wav';
  const deep=voice==='joe-deep',model=await voiceFile(deep?'joe':voice);
  await new Promise((ok,no)=>{
    const p=execFile(path.join(root,'piper','piper.exe'),['--model',model,'--output_file',raw,'--length_scale','0.95','--noise_scale','0.9','--noise_w','1.0','--sentence_silence','0.3'],e=>e?no(e):ok());
    p.stdin.end(text+'\n');
  });
  await run(ffmpeg,['-y','-loglevel','error','-i',raw,'-af',(deep?'aresample=44100,asetrate=39690,aresample=44100,atempo=1.1111,':voice==='joe'?LIGHT:'')+WARM+`,apad=pad_dur=${pad}`,'-ar','44100','-ac','2','-map_metadata','-1','-fflags','+bitexact',out]);
}
const secs=f=>(fs.statSync(f).size-44)/176400;
// Split a narration line into short caption pieces (about 7 words, breaking at sentence ends and commas)
function pieces(text){
  const words=text.trim().split(/\s+/),out=[];let cur=[];
  for(const w of words){
    cur.push(w);
    const end=/[.!?]$/.test(w),comma=/[,;:]$/.test(w);
    if(end||cur.length>=7||(comma&&cur.length>=4)){out.push(cur.join(' '));cur=[]}
  }
  if(cur.length){if(cur.length<3&&out.length)out[out.length-1]+=' '+cur.join(' ');else out.push(cur.join(' '))}
  return out;
}
const stamp=t=>new Date(Math.round(t*1000)).toISOString().slice(11,23).replace('.',',');
// Caption look for each shape. size = line height in pixels; side and bottom = empty space, as a share of the frame.
// Tall videos sit higher because TikTok, Reels and Shorts cover the bottom with their own buttons.
const CAPTIONS={'9:16':{size:52,side:0.12,bottom:0.18},'16:9':{size:40,side:0.10,bottom:0.05}};
// ---------- Shot format ----------
// A part of the user's own voice recording, cut out for one line (with tiny fades so there are no clicks)
async function cutVoice(v,out,pad){
  const len=Math.max(0.2,v.end-v.start);
  await run(ffmpeg,['-y','-loglevel','error','-ss',v.start.toFixed(3),'-t',len.toFixed(3),'-i',v.file,'-af',`afade=t=in:st=0:d=0.012,afade=t=out:st=${Math.max(0,len-0.02).toFixed(3)}:d=0.02,apad=pad_dur=${pad}`,'-ar','44100','-ac','2','-map_metadata','-1','-fflags','+bitexact',out]);
}
// Motion for one picture. Smooth start and stop (smoothstep), and big enough to see in 3 seconds.
// x and y are in the 2x picture that zoompan reads, so every step is half a pixel on screen (less shaking).
function motion(m,N){
  m=String(m||'').toLowerCase();const P=`min(on/${Math.max(1,N-1)}\,1)`,E=`(${P})*(${P})*(3-2*(${P}))`;
  const fast=/fast|quick/.test(m),cx='iw/2-(iw/zoom/2)',cy='ih/2-(ih/zoom/2)',X=a=>`(iw-iw/zoom)*(${a})`,Y=a=>`(ih-ih/zoom)*(${a})`;
  if(/out/.test(m))return fast?[`1.24-0.24*${E}`,cx,cy]:[`1.17-0.17*${E}`,cx,cy];
  if(/left/.test(m))return ['1.2',X(`1-${E}`),cy];
  if(/right/.test(m))return ['1.2',X(E),cy];
  if(/\bup\b|_up|tilt.?up|pan.?up/.test(m))return ['1.2',cx,Y(`1-${E}`)];
  if(/down/.test(m))return ['1.2',cx,Y(E)];
  if(/drift|diag/.test(m))return [`1.1+0.07*${E}`,X(`0.25+0.5*${E}`),Y(`0.3+0.4*${E}`)];
  if(/static|still|none|hold/.test(m))return [`1.03+0.02*${E}`,cx,cy];
  return fast?[`1+0.24*${E}`,cx,cy]:[`1+0.15*${E}`,cx,cy];
}
// Long shots change motion part way, so the picture never sits the same way for more than about 5 seconds
const NEXT={zoom_in:'pan_right',zoom_in_fast:'pan_left',zoom_out:'tilt_up',pan_left:'zoom_in',pan_right:'zoom_out',tilt_up:'zoom_in',tilt_down:'zoom_out',drift:'zoom_in'};
const motionsFor=(m,len)=>{const k=len>8?3:len>5?2:1,out=[m];while(out.length<k)out.push(NEXT[out[out.length-1]]||'zoom_out');return out};
// Captions: 3 to 5 words at a time, big and bold, one key word in yellow
const STOP=new Set('about after again also because before being could every first from have here into just like more most much never only other over really should since some still than that their them then there these they thing this those through under very want what when where which while with would your yours'.split(' '));
function groups(text){
  const w=text.trim().split(/\s+/).filter(Boolean),out=[];let cur=[];
  w.forEach((x,i)=>{cur.push(i);const left=w.length-i-1,punct=/[.,!?;:]$/.test(x);
    if(cur.length>=5||(cur.length>=4&&left!==1)||(punct&&cur.length>=2&&left!==1)){out.push(cur);cur=[]}});
  if(cur.length){if(cur.length<2&&out.length&&out[out.length-1].length<5)out[out.length-1].push(...cur);else out.push(cur)}
  return {words:w,groups:out};
}
const clean=x=>x.replace(/[{}\\]/g,'');
function keyIndex(ws){
  const bare=ws.map(x=>x.replace(/[^\p{L}\p{N}%']/gu,''));
  const n=bare.findIndex(x=>/\d/.test(x));if(n>=0)return n;
  let best=-1;bare.forEach((x,i)=>{if(x.length>=5&&!STOP.has(x.toLowerCase())&&(best<0||x.length>bare[best].length))best=i});
  return best;
}
const assTime=t=>{t=Math.max(0,t);const h=Math.floor(t/3600),m=Math.floor(t/60)%60,s=(t%60).toFixed(2).padStart(5,'0');return `${h}:${String(m).padStart(2,'0')}:${s}`};
// Builds the caption file for one shot. Returns the ASS text and plain lines for the .srt copy.
function shotCaptions(lines,W,H,onscreen,length){
  const tall=H>W,yellow='&H0000D7FF&';
  const head=`[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n`+
    `Style: Cap,Arial Black,${tall?92:84},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,1,${tall?6:5},2,2,${Math.round(W*0.08)},${Math.round(W*0.08)},${Math.round(H*(tall?0.24:0.11))},1\n`+
    `Style: Big,Arial Black,${tall?110:120},&H00000000,&H00000000,&H0000D7FF,&H0000D7FF,-1,0,0,0,100,100,0,0,3,${tall?16:18},0,8,${Math.round(W*0.06)},${Math.round(W*0.06)},${Math.round(H*(tall?0.2:0.12))},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  let ev='';const srt=[];
  for(const l of lines){
    const {words:w,groups:g}=groups(l.text),times=l.times;
    const total=w.reduce((n,x)=>n+x.length+1,0);
    g.forEach((idx,k)=>{
      let a,b;
      if(times){a=times[idx[0]].s;b=k+1<g.length?times[g[k+1][0]].s:Math.max(times[idx[idx.length-1]].e,a+0.3)}
      else{const before=w.slice(0,idx[0]).reduce((n,x)=>n+x.length+1,0),size=idx.reduce((n,i)=>n+w[i].length+1,0);a=l.at+l.speech*before/total;b=l.at+l.speech*(before+size)/total}
      if(k+1===g.length)b=Math.max(b,Math.min(length,b+0.15));
      const ws=idx.map(i=>clean(w[i])),key=keyIndex(ws);
      const text=ws.map((x,i)=>i===key?`{\\c${yellow}}${x}{\\c&H00FFFFFF&}`:x).join(' ');
      ev+=`Dialogue: 0,${assTime(a)},${assTime(b)},Cap,,0,0,0,,{\\fscx88\\fscy88\\t(0,90,\\fscx100\\fscy100)}${text}\n`;
      srt.push({a,b,text:ws.join(' ')});
    });
  }
  if(onscreen)ev+=`Dialogue: 1,${assTime(0.05)},${assTime(length)},Big,,0,0,0,,{\\fad(120,0)\\fscx70\\fscy70\\t(0,160,\\fscx100\\fscy100)}${clean(onscreen).toUpperCase()}\n`;
  return {ass:head+ev,srt};
}
const findImage=(dir,n)=>['png','jpg','jpeg','webp'].map(x=>path.join(dir,`${n}.${x}`)).find(fs.existsSync);
async function render(d,{images,music,out},progress,tts=speak){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'flowship-'));
  const u=px=>Math.round(px*288/H*10)/10; // caption sizes are in a 288-high scale
  const [W,H]=d.ratio==='9:16'?[1080,1920]:[1920,1080];
  const cap=CAPTIONS[H>W?'9:16':'16:9'],side=Math.round(cap.side*384); // side margins are in a 384-wide scale
  const missing=d.scenes.map((_,i)=>i+1).filter(n=>!findImage(images,n));
  if(missing.length)throw new Error('Missing images for scenes: '+missing.join(', '));
  const f=(args)=>run(ffmpeg,['-y','-loglevel','error',...args],{cwd:tmp});
  try{
    const clips=[],allSrt=[];let offset=0;
    for(const [i,s] of d.scenes.entries()){
      progress({done:i,total:d.scenes.length,step:`Building scene ${i+1}`});
      let t=0,srt='',wavs=[],cn=0;
      const shotLines=[];const pad=d.shots?0.15:0.25;
      for(const [j,l] of s.lines.entries()){
        const w=path.join(tmp,`l${j}.wav`);
        if(l.voice&&l.voice.silent)await run(ffmpeg,['-y','-loglevel','error','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t',String(l.voice.silent),w]);
        else if(l.voice)await cutVoice(l.voice,w,pad);else await tts(l.text,d.voice||'ljspeech',w,pad);
        const len=secs(w),speech=Math.max(0.5,len-pad);
        if(d.shots)shotLines.push({text:l.text,at:t,speech,times:l.voice&&l.voice.words?l.voice.words.map(x=>({s:t+x.s,e:t+x.e})):null});
        else{const ps=pieces(l.text),total=ps.reduce((n,p)=>n+p.length,0);let ct=t;
          for(const p of ps){const dur=speech*p.length/total;const who=l.who==='NARRATOR'?'':l.who+': ';srt+=`${++cn}\n${stamp(ct)} --> ${stamp(ct+dur)}\n${who}${p}\n\n`;allSrt.push({a:offset+ct,b:offset+ct+dur,text:who+p});ct+=dur}}
        t+=len;wavs.push(w);
      }
      const length=d.shots?Math.max(t,s.duration||0,1.2):Math.max(t+0.3,s.duration,2),frames=Math.ceil(length*30);
      let audio=['-f','lavfi','-i','anullsrc=r=44100:cl=stereo'];
      if(wavs.length){fs.writeFileSync(path.join(tmp,'a.txt'),wavs.map((_,j)=>`file 'l${j}.wav'`).join('\n'));await f(['-f','concat','-i','a.txt','voice.wav']);audio=['-i','voice.wav']}
      const m=s.motion,p=`on/${frames}`,mid='iw/2-(iw/zoom/2)';
      const z=m.includes('out')?`1.35-0.35*${p}`:m.includes('pan')?'1.35':`1+0.35*${p}`;
      const x=m.includes('left')?`(iw-iw/zoom)*(1-${p})`:m.includes('right')?`(iw-iw/zoom)*${p}`:mid;
      // Fit: the whole picture in the middle over a soft blurred copy of itself (used for Shorts made from wide pictures)
      // zoompan moves in whole pixels of the picture it reads, so shots read a 4x copy for smoother motion (old scenes keep 2x)
      const F=d.shots?4:2;
      const fill=d.fit?`split[a][b];[a]scale=${W/4}:${H/4}:force_original_aspect_ratio=increase,crop=${W/4}:${H/4},boxblur=10,eq=brightness=-0.06,scale=${W*F}:${H*F}[bg];[b]scale=${W*F}:${H*F}:flags=lanczos:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`:`scale=${W*F}:${H*F}:flags=lanczos:force_original_aspect_ratio=increase,crop=${W*F}:${H*F}`;
      const capsOn=!/^(none|no|off)/i.test(d.captions);
      if(d.shots){
        // One picture, with motion changing part way on long shots
        const ms=motionsFor(s.motion,length),per=ms.map((_,k)=>k<ms.length-1?Math.floor(frames/ms.length):frames-Math.floor(frames/ms.length)*(ms.length-1));
        let g=`[0:v]${fill},format=yuv444p`+(ms.length>1?`,split=${ms.length}${ms.map((_,k)=>`[p${k}]`).join('')};`:'[p0];');
        ms.forEach((mm,k)=>{const [zz,xx,yy]=motion(mm,per[k]);g+=`[p${k}]zoompan=z='${zz}':x='${xx}':y='${yy}':d=${per[k]}:s=${W}x${H}:fps=30[m${k}];`});
        g+=ms.length>1?`${ms.map((_,k)=>`[m${k}]`).join('')}concat=n=${ms.length}:v=1:a=0,`:'[m0]';
        g+=(ms.length>1?'':'null,')+'unsharp=5:5:0.5:5:5:0.0,format=yuv420p';
        const c=shotCaptions(capsOn?shotLines:[],W,H,s.onscreen,length);
        c.srt.forEach(x=>allSrt.push({a:offset+x.a,b:offset+x.b,text:x.text}));
        if(capsOn&&shotLines.length||s.onscreen){fs.writeFileSync(path.join(tmp,'c.ass'),c.ass);g+=',subtitles=c.ass'}
        await f(['-i',findImage(images,i+1),...audio,'-filter_complex',g+'[v]','-map','[v]','-map','1:a','-af','apad','-t',String(length),'-c:v','libx264','-preset','medium','-crf','16','-pix_fmt','yuv420p','-r','30','-c:a','aac','-ar','44100',`s${i}.mp4`]);
      }else{
      let vf=`${fill},zoompan=z='${z}':x='${x}':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=30,unsharp=5:5:0.5:5:5:0.0`;
      if(srt&&capsOn){fs.writeFileSync(path.join(tmp,'c.srt'),srt);vf+=`,subtitles=c.srt:force_style='Fontname=Arial,Fontsize=${u(cap.size)},Bold=1,Outline=1.2,Shadow=0,Alignment=2,MarginV=${u(H*cap.bottom)},MarginL=${side},MarginR=${side}'`}
      await f(['-i',findImage(images,i+1),...audio,'-vf',vf,'-af','apad','-t',String(length),'-c:v','libx264','-preset','medium','-crf','15','-pix_fmt','yuv420p','-c:a','aac','-ar','44100',`s${i}.mp4`]);
      }
      offset+=frames/30;
      clips.push(`file 's${i}.mp4'`);
    }
    progress({done:d.scenes.length,total:d.scenes.length,step:'Joining scenes'});
    fs.writeFileSync(path.join(tmp,'v.txt'),clips.join('\n'));
    await f(['-f','concat','-i','v.txt','-c','copy','joined.mp4']);
    if(music)await f(['-i','joined.mp4','-stream_loop','-1','-i',music,'-filter_complex','[1:a]volume=0.12[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]','-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','mixed.mp4']);
    else fs.copyFileSync(path.join(tmp,'joined.mp4'),path.join(tmp,'mixed.mp4'));
    // Final pass: bring the voice up to normal video loudness
    await f(['-i','mixed.mp4','-c:v','copy','-af','loudnorm=I=-13:TP=-1.5:LRA=9','-c:a','aac','-b:a','192k',out]);
    // A copy of the captions next to the video, for YouTube or other editors
    if(allSrt.length)try{fs.writeFileSync(out.replace(/\.[^.\\/]+$/,'')+'.srt',allSrt.map((x,k)=>`${k+1}\n${stamp(x.a)} --> ${stamp(Math.max(x.b,x.a+0.2))}\n${x.text}\n`).join('\n'))}catch(e){}
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
module.exports=render;render.findImage=findImage;render.motion=motion;render.groups=groups;render.shotCaptions=shotCaptions;
