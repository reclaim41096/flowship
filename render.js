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
async function speak(text,voice,out){
  const root=process.resourcesPath,raw=out+'.raw.wav';
  const deep=voice==='joe-deep',model=await voiceFile(deep?'joe':voice);
  await new Promise((ok,no)=>{
    const p=execFile(path.join(root,'piper','piper.exe'),['--model',model,'--output_file',raw,'--length_scale','0.95','--noise_scale','0.9','--noise_w','1.0','--sentence_silence','0.3'],e=>e?no(e):ok());
    p.stdin.end(text+'\n');
  });
  await run(ffmpeg,['-y','-loglevel','error','-i',raw,'-af',(deep?'aresample=44100,asetrate=39690,aresample=44100,atempo=1.1111,':voice==='joe'?LIGHT:'')+WARM+',apad=pad_dur=0.25','-ar','44100','-ac','2','-map_metadata','-1','-fflags','+bitexact',out]);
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
    const clips=[];
    for(const [i,s] of d.scenes.entries()){
      progress({done:i,total:d.scenes.length,step:`Building scene ${i+1}`});
      let t=0,srt='',wavs=[],cn=0;
      for(const [j,l] of s.lines.entries()){
        const w=path.join(tmp,`l${j}.wav`);
        await tts(l.text,d.voice||'ljspeech',w);
        const len=secs(w);
        {const ps=pieces(l.text),total=ps.reduce((n,p)=>n+p.length,0),speech=Math.max(0.5,len-0.25);let ct=t;
          for(const p of ps){const dur=speech*p.length/total;srt+=`${++cn}\n${stamp(ct)} --> ${stamp(ct+dur)}\n${l.who==='NARRATOR'?'':l.who+': '}${p}\n\n`;ct+=dur}}
        t+=len;wavs.push(w);
      }
      const length=Math.max(t+0.3,s.duration,2),frames=Math.ceil(length*30);
      let audio=['-f','lavfi','-i','anullsrc=r=44100:cl=stereo'];
      if(wavs.length){fs.writeFileSync(path.join(tmp,'a.txt'),wavs.map((_,j)=>`file 'l${j}.wav'`).join('\n'));await f(['-f','concat','-i','a.txt','voice.wav']);audio=['-i','voice.wav']}
      const m=s.motion,p=`on/${frames}`,mid='iw/2-(iw/zoom/2)';
      const z=m.includes('out')?`1.35-0.35*${p}`:m.includes('pan')?'1.35':`1+0.35*${p}`;
      const x=m.includes('left')?`(iw-iw/zoom)*(1-${p})`:m.includes('right')?`(iw-iw/zoom)*${p}`:mid;
      // Fit: the whole picture in the middle over a soft blurred copy of itself (used for Shorts made from wide pictures)
      const fill=d.fit?`split[a][b];[a]scale=${W/4}:${H/4}:force_original_aspect_ratio=increase,crop=${W/4}:${H/4},boxblur=10,eq=brightness=-0.06,scale=${W*2}:${H*2}[bg];[b]scale=${W*2}:${H*2}:flags=lanczos:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`:`scale=${W*2}:${H*2}:flags=lanczos:force_original_aspect_ratio=increase,crop=${W*2}:${H*2}`;
      let vf=`${fill},zoompan=z='${z}':x='${x}':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=30,unsharp=5:5:0.5:5:5:0.0`;
      if(srt&&!/^(none|no|off)/i.test(d.captions)){fs.writeFileSync(path.join(tmp,'c.srt'),srt);vf+=`,subtitles=c.srt:force_style='Fontname=Arial,Fontsize=${u(cap.size)},Bold=1,Outline=1.2,Shadow=0,Alignment=2,MarginV=${u(H*cap.bottom)},MarginL=${side},MarginR=${side}'`}
      await f(['-i',findImage(images,i+1),...audio,'-vf',vf,'-af','apad','-t',String(length),'-c:v','libx264','-preset','medium','-crf','15','-pix_fmt','yuv420p','-c:a','aac','-ar','44100',`s${i}.mp4`]);
      clips.push(`file 's${i}.mp4'`);
    }
    progress({done:d.scenes.length,total:d.scenes.length,step:'Joining scenes'});
    fs.writeFileSync(path.join(tmp,'v.txt'),clips.join('\n'));
    await f(['-f','concat','-i','v.txt','-c','copy','joined.mp4']);
    if(music)await f(['-i','joined.mp4','-stream_loop','-1','-i',music,'-filter_complex','[1:a]volume=0.12[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]','-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','mixed.mp4']);
    else fs.copyFileSync(path.join(tmp,'joined.mp4'),path.join(tmp,'mixed.mp4'));
    // Final pass: bring the voice up to normal video loudness
    await f(['-i','mixed.mp4','-c:v','copy','-af','loudnorm=I=-13:TP=-1.5:LRA=9','-c:a','aac','-b:a','192k',out]);
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
module.exports=render;render.findImage=findImage;
