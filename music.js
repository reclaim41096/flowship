// Adds a looping music track under a finished video. The picture is copied as it is, so it never loses quality.
const fs=require('fs'),path=require('path'),{execFile,spawn}=require('child_process');
const ffmpegPath=()=>(process.env.FFMPEG||require('ffmpeg-static')).replace('app.asar','app.asar.unpacked');

// Length in seconds and whether the video already has sound (the voiceover)
function probe(ffmpeg,file){
  return new Promise((ok,no)=>execFile(ffmpeg,['-hide_banner','-i',file],{maxBuffer:1e7},(_,__,err)=>{
    const m=/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err||'');
    if(!m)return no(new Error('Could not read this video. Check that the file plays.'));
    ok({seconds:+m[1]*3600+ +m[2]*60+ +m[3],sound:/Stream #.*Audio:/.test(err)});
  }));
}

// "video.mp4" becomes "video with music.mp4", then "video with music 2.mp4" so nothing is overwritten
function freeName(video){
  const dir=path.dirname(video),base=path.basename(video,path.extname(video))+' with music';
  let out=path.join(dir,base+'.mp4');
  for(let n=2;fs.existsSync(out);n++)out=path.join(dir,`${base} ${n}.mp4`);
  return out;
}

async function addMusic({video,music,volume=15,fade=3},progress=()=>{},ffmpeg=ffmpegPath()){
  if(!video||!music)throw new Error('Choose a video and a music file first.');
  const {seconds,sound}=await probe(ffmpeg,video);
  const v=Math.max(0,Math.min(100,+volume))/100,f=Math.max(0,Math.min(+fade,seconds/2));
  let m=`[1:a]volume=${v}`;
  if(f>0)m+=`,afade=t=in:d=${f}`;
  let filter=sound?`${m}[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[mix];[mix]`:`${m},atrim=0:${seconds}[mix];[mix]`;
  filter+=f>0?`afade=t=out:st=${Math.max(0,seconds-f).toFixed(2)}:d=${f}[a]`:'anull[a]';
  const out=freeName(video),part=out+'.part.mp4';
  await new Promise((ok,no)=>{
    const p=spawn(ffmpeg,['-y','-hide_banner','-loglevel','error','-progress','pipe:1','-i',video,'-stream_loop','-1','-i',music,
      '-filter_complex',filter,'-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','-b:a','192k','-t',String(seconds),'-movflags','+faststart',part]);
    let err='';
    p.stderr.on('data',x=>err+=x);
    p.stdout.on('data',x=>{const t=/out_time_us=(\d+)/.exec(String(x));if(t)progress(Math.min(99,Math.round(t[1]/1e4/seconds)))});
    p.on('error',no);
    p.on('close',c=>c===0?ok():no(new Error('Could not add the music: '+err.trim().slice(-300))));
  }).catch(e=>{fs.rmSync(part,{force:true});throw e});
  fs.renameSync(part,out);
  progress(100);
  return out;
}
module.exports=addMusic;
