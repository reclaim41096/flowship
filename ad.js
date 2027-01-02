// Video ads: numbered clips + logo.png in one folder. The voiceover is picked in the app
const fs=require('fs'),path=require('path'),os=require('os'),{execFile}=require('child_process');
const ffmpeg=(process.env.FFMPEG||require('ffmpeg-static')).replace('app.asar','app.asar.unpacked');
const run=(a,cwd,ok)=>new Promise((y,n)=>execFile(ffmpeg,a,{cwd,maxBuffer:1e8},(e,_,err)=>e&&!ok?n(new Error(String(err).slice(-400))):y(String(err))));
function parse(text){
  const ad={contact:[],shots:[]};let s;
  for(const line of text.split(/\r?\n/).map(l=>l.trim())){
    const m=line.match(/^([A-Z]+)\s*:\s*(.*)$/),head=line.split('|').map(x=>x.trim());
    if(head[0]==='SHOT'||head[0]==='END'){
      s={end:head[0]==='END',start:0,speed:1,seconds:3};ad.shots.push(s);
      for(const p of head.slice(1)){const [k,v]=p.split(':').map(x=>x.trim());s[k.toLowerCase()]=k==='CLIP'?v:Number(v)}
    }else if(m&&s&&(m[1]==='TEXT'||m[1]==='NARRATOR'))s[m[1].toLowerCase()]=m[2];
    else if(m&&['PHONE','EMAIL','WEBSITE'].includes(m[1]))ad.contact.push(m[2]);
  }
  if(!ad.shots.length)throw new Error('No SHOT lines found in the ad script.');
  return ad;
}

const stamp=t=>new Date(t*1000).toISOString().slice(11,22);
const ass=(s,d)=>`[Script Info]
PlayResX: 1080
PlayResY: 1920
[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,OutlineColour,Bold,BorderStyle,Outline,Alignment,MarginL,MarginR,MarginV
Style: T,Arial,${s.end?78:84},${s.end?'&H001C1CD6':'&H00FFFFFF'},${s.end?'&H00FFFFFF':'&H00101010'},1,1,${s.end?0:6},${s.end?8:2},70,70,${s.end?980:300}
Style: C,Arial,52,&H00202020,&H00FFFFFF,1,1,0,8,60,60,1200
[Events]
Format: Start,End,Style,Text
${[['T',s.text],['C',s.contact]].filter(x=>x[1]).map(([n,t])=>`Dialogue: ${stamp(0)},${stamp(d)},${n},${t}`).join('\n')}
`;

// The narration lines in the shape the app's voice matcher reads
const lines=ad=>({scenes:ad.shots.filter(s=>s.narrator).map((s,i)=>({id:String(i+1),lines:[{who:'NARRATOR',text:s.narrator}]}))});

// cuts: one {file,start,end} for each narration line, as found by the matcher
async function make(text,{folder,out,music,cuts=[]},progress){
  const ad=parse(text),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ad-'));
  const file=n=>path.join(folder,n),logo=file('logo.png');
  if(!fs.existsSync(logo))throw new Error('logo.png is missing from the folder.');
  try{
    // tight pacing: a scene with a line lasts only as long as the line, a scene without one is a quick cut.
    // SECONDS in the script is used when there is no voice.
    const voices=[];let n=0,t=0;
    for(const s of ad.shots){
      const v=s.narrator&&cuts[n++];
      s.d=s.seconds;
      if(v){
        voices.push({...v,at:t+0.1});
        s.d=v.end-v.start+(s.end?0.8:0.2);
      }else if(cuts.length&&!s.end)s.d=Math.min(s.seconds,1.5);
      t+=s.d;
    }
    const total=ad.shots.reduce((a,s)=>a+s.d,0),list=[];
    for(let i=0;i<ad.shots.length;i++){
      const s=ad.shots[i],seg=`s${i}.mp4`,d=s.d.toFixed(3);
      progress({step:'Making ad',done:i+1,total:ad.shots.length+1});
      if(s.end)s.contact=ad.contact.join('\\N');
      fs.writeFileSync(path.join(tmp,'t.ass'),ass(s,s.d));
      let src,g;
      if(s.end){
        src=['-f','lavfi','-i',`color=white:s=1080x1920:r=24:d=${d}`,'-i',logo];
        g='[1]scale=900:-1[l];[0][l]overlay=(W-w)/2:500,subtitles=t.ass';
      }else{
        const clip=file(`${s.clip}.mp4`);
        if(!fs.existsSync(clip))throw new Error(`${s.clip}.mp4 is missing from the folder.`);
        // use only USE seconds of the clip, then slow it by SPEED and hold the last frame
        // a short USE is stretched to fill the scene, and slowed footage gets blended in-between frames
        if(s.use)s.speed=Math.min(s.speed,s.use/s.d);
        const smooth=s.speed<1?'minterpolate=fps=24:mi_mode=blend':'fps=24';
        src=[...(s.use?['-t',String(s.use+s.start)]:[]),'-i',clip,'-i',logo];
        g=`[0]trim=start=${s.start},setpts=(PTS-STARTPTS)/${s.speed},${smooth},scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,tpad=stop_mode=clone:stop_duration=${d}[v];[1]scale=330:-1[l];[v][l]overlay=50:90,subtitles=t.ass`;
      }
      await run(['-y',...src,'-filter_complex',g+',format=yuv420p[o]','-map','[o]','-an','-t',d,'-c:v','libx264','-preset','veryfast','-crf','20',seg],tmp);
      list.push(`file '${seg}'`);
    }
    fs.writeFileSync(path.join(tmp,'list.txt'),list.join('\n'));
    progress({step:'Adding sound',done:ad.shots.length+1,total:ad.shots.length+1});
    const a=['-y','-f','concat','-safe','0','-i','list.txt'];
    voices.forEach(x=>a.push('-i',x.file));
    if(music)a.push('-stream_loop','-1','-i',music);
    let g=`anullsrc=r=44100:cl=stereo,atrim=0:${total}[z];`;
    g+=voices.map((x,i)=>`[${i+1}]atrim=start=${x.start}:end=${x.end},asetpts=PTS-STARTPTS,adelay=${Math.round(x.at*1000)}:all=1,aresample=44100[v${i}];`).join('');
    g+='[z]'+voices.map((_,i)=>`[v${i}]`).join('')+`amix=inputs=${voices.length+1}:duration=first:normalize=0[speech]`;
    if(music)g+=`;[speech]asplit[s1][s2];[${voices.length+1}]volume=0.25,aresample=44100[m];[m][s2]sidechaincompress=threshold=0.02:ratio=8[duck];[s1][duck]amix=inputs=2:duration=first:normalize=0[speech2]`;
    a.push('-filter_complex',g,'-map','0:v','-map',music?'[speech2]':'[speech]','-c:v','copy','-c:a','aac','-t',String(total),path.resolve(out));
    await run(a,tmp);
    return total;
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
module.exports={make,parse,lines};
