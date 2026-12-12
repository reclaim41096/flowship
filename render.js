const fs=require('fs'),path=require('path'),os=require('os'),{execFile}=require('child_process');
const run=(cmd,args,opt={})=>new Promise((ok,no)=>execFile(cmd,args,{maxBuffer:1e8,...opt},(e,o,err)=>e?no(new Error(String(err||e).slice(-600))):ok(o)));
const ffmpeg=(process.env.FFMPEG||require('ffmpeg-static')).replace('app.asar','app.asar.unpacked');
// Built-in Windows voices: free and offline
async function speak(text,female,out){
  const script=`Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;$s.SelectVoiceByHints('${female?'Female':'Male'}');$f=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(44100,16,2);$s.SetOutputToWaveFile($env:OUT,$f);$s.Speak($env:TXT);$s.Dispose()`;
  await run('powershell',['-NoProfile','-Command',script],{env:{...process.env,OUT:out,TXT:text}});
}
const secs=f=>(fs.statSync(f).size-44)/176400;
const stamp=t=>new Date(Math.round(t*1000)).toISOString().slice(11,23).replace('.',',');
const findImage=(dir,n)=>['png','jpg','jpeg','webp'].map(x=>path.join(dir,`${n}.${x}`)).find(fs.existsSync);
async function render(d,{images,music,out},progress,tts=speak){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'flowship-'));
  const [W,H]=d.ratio==='9:16'?[1080,1920]:[1920,1080];
  const missing=d.scenes.map((_,i)=>i+1).filter(n=>!findImage(images,n));
  if(missing.length)throw new Error('Missing images for scenes: '+missing.join(', '));
  const f=(args)=>run(ffmpeg,['-y','-loglevel','error',...args],{cwd:tmp});
  try{
    const clips=[];
    for(const [i,s] of d.scenes.entries()){
      progress({done:i,total:d.scenes.length,step:`Building scene ${i+1}`});
      let t=0,srt='',wavs=[];
      for(const [j,l] of s.lines.entries()){
        const w=path.join(tmp,`l${j}.wav`);
        await tts(l.text,/^female/.test(d.characters[l.who]?.voice||''),w);
        const len=secs(w);
        srt+=`${j+1}\n${stamp(t)} --> ${stamp(t+len)}\n${l.who==='NARRATOR'?'':l.who+': '}${l.text}\n\n`;
        t+=len;wavs.push(w);
      }
      const length=Math.max(t+0.3,s.duration,2),frames=Math.ceil(length*30);
      let audio=['-f','lavfi','-i','anullsrc=r=44100:cl=stereo'];
      if(wavs.length){fs.writeFileSync(path.join(tmp,'a.txt'),wavs.map((_,j)=>`file 'l${j}.wav'`).join('\n'));await f(['-f','concat','-i','a.txt','voice.wav']);audio=['-i','voice.wav']}
      const m=s.motion,p=`on/${frames}`,mid='iw/2-(iw/zoom/2)';
      const z=m.includes('out')?`1.2-0.2*${p}`:m.includes('pan')?'1.2':`1+0.2*${p}`;
      const x=m.includes('left')?`(iw-iw/zoom)*(1-${p})`:m.includes('right')?`(iw-iw/zoom)*${p}`:mid;
      let vf=`scale=${W*2}:${H*2}:force_original_aspect_ratio=increase,crop=${W*2}:${H*2},zoompan=z='${z}':x='${x}':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=30`;
      if(srt&&!/^(none|no|off)/i.test(d.captions)){fs.writeFileSync(path.join(tmp,'c.srt'),srt);vf+=`,subtitles=c.srt:force_style='Fontsize=${H>W?12:18},Bold=1,Outline=2,MarginV=30'`}
      await f(['-i',findImage(images,i+1),...audio,'-vf',vf,'-af','apad','-t',String(length),'-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-ar','44100',`s${i}.mp4`]);
      clips.push(`file 's${i}.mp4'`);
    }
    progress({done:d.scenes.length,total:d.scenes.length,step:'Joining scenes'});
    fs.writeFileSync(path.join(tmp,'v.txt'),clips.join('\n'));
    await f(['-f','concat','-i','v.txt','-c','copy','joined.mp4']);
    if(music)await f(['-i','joined.mp4','-stream_loop','-1','-i',music,'-filter_complex','[1:a]volume=0.15[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]','-map','0:v','-map','[a]','-c:v','copy','-c:a','aac',out]);
    else fs.copyFileSync(path.join(tmp,'joined.mp4'),out);
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
module.exports=render;
