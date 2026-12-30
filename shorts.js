// Shorts from a finished script: finds the best parts, then builds each one again as a 9:16 video.
// The picking is done by Gemini when a key is saved and the internet works, and by simple rules otherwise.
const fs=require('fs'),path=require('path');

// Lines a host says to the viewer. Scenes with these are never put in a Short.
const HOST=/\bsubscribe|\bnew here\b|\bwelcome\b|\bthank you for watching|\bthanks for watching|\bin the comments|\bgive (this|the) video a like|\blike this video|\bsee you in the next|\bnext one\b/i;
// Words that make a strong start
const HOOK=/\b(never|nobody|no one|most people|truth|secret|actually|surprising|surprise|fake|wrong|stop|danger\w*|deadly|dead|kill\w*|only|imagine|what if|why|strange|hidden|real reason|tumou?rs?|cancer|toxic|poison\w*|harm\w*|myth|lie|trick|no sign|no better|warning|should never|percent|faster|wiped out|disappear\w*)\b/gi;
// A Short should not start halfway through a thought
const WEAK=/^(so|and|then|that's|that is|this|these|those|it|its|it's|they|their|which|because|also|still|here's the part|later|but here's|remember)\b/i;

const words=t=>t.trim().split(/\s+/).filter(Boolean).length;
// Rough length of a scene in seconds, close to how long the voice takes to read it
// Shots (the new format) have one short line and a short pause; recorded voice uses its real length
const sceneSeconds=s=>s.id?Math.max(s.duration||0,s.lines.reduce((t,l)=>t+(l.voice&&!l.voice.silent?l.voice.end-l.voice.start:words(l.text)/2.5)+0.15,0),1.2)
  :Math.max(s.duration||0,s.lines.reduce((t,l)=>t+words(l.text)/2.5+0.55,0.3),2);
const isHost=s=>s.lines.some(l=>HOST.test(l.text));
const firstLine=s=>(s.lines[0]||{text:''}).text;

// All runs of scenes that could become a Short
function windows(d,min,max){
  const out=[],n=d.scenes.length;
  for(let a=0;a<n;a++){
    if(isHost(d.scenes[a]))continue;
    let t=0;
    for(let b=a;b<n;b++){
      if(isHost(d.scenes[b]))break;
      t+=sceneSeconds(d.scenes[b]);
      if(t>max)break;
      if(t>=min)out.push({start:a+1,end:b+1,seconds:Math.round(t)});
    }
  }
  return out;
}

function score(d,w){
  const sc=d.scenes.slice(w.start-1,w.end),open=firstLine(sc[0]),last=sc[sc.length-1].lines.slice(-1)[0]?.text||'';
  let s=0;
  if(/\?/.test(sc[0].lines.map(l=>l.text).join(' ')))s+=3;
  if(/\d/.test(open))s+=2;
  s+=Math.min(3,(open.match(HOOK)||[]).length);
  if(WEAK.test(open))s-=4;
  if(w.start===1)s+=1.5; // the video's own hook is usually a strong start
  const all=sc.flatMap(x=>x.lines.map(l=>l.text)).join(' ');
  // Parts packed with surprises, numbers and warnings make the best Shorts
  s+=Math.min(6,(all.match(/\b\d+|\b(hundred|thousand|million|percent)\b/gi)||[]).length*0.5+(all.match(HOOK)||[]).length*0.6);
  if(/^(now|okay|here's)\b/i.test(open))s-=1;
  if(/[.!?]$/.test(last))s+=1;
  if(/\?$/.test(last))s+=1;
  if(/[:,]$|\.\.\.$/.test(last))s-=2;
  s-=Math.abs(w.seconds-40)/12; // about 40 seconds feels best
  return s;
}

// Takes the best parts that do not overlap
function choose(list,count){
  const picked=[];
  for(const w of list){
    if(picked.length>=count)break;
    if(picked.some(p=>w.start<=p.end&&w.end>=p.start))continue;
    picked.push(w);
  }
  return picked; // best first
}

function byRules(d,count,min=20,max=58){
  const list=windows(d,min,max).map(w=>({...w,score:score(d,w)})).sort((a,b)=>b.score-a.score);
  return choose(list,count).map(w=>({...w,title:firstLine(d.scenes[w.start-1]).replace(/^(now|so|okay|well|and|but)\b,?\s*/i,'').split(/[.?!]/)[0].slice(0,70),reason:'A strong start and a clear ending',source:'rules'}));
}

// ---------- Gemini ----------
const API='https://generativelanguage.googleapis.com/v1beta';
async function call(url,key,body,wait=60000){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),wait);
  try{
    const r=await fetch(url,{method:body?'POST':'GET',headers:{'x-goog-api-key':key,'content-type':'application/json'},body:body&&JSON.stringify(body),signal:ctl.signal});
    const j=await r.json().catch(()=>({}));
    if(!r.ok){const e=new Error(j.error?.message||`Gemini answered ${r.status}`);e.status=r.status;throw e}
    return j;
  }catch(e){if(e.name==='AbortError'){const t=new Error(`no answer after ${wait/1000} seconds`);t.timeout=true;throw t}throw e}
  finally{clearTimeout(timer)}
}
// Flash models on this key, fastest kinds first (Lite, then normal Flash), newest first
async function listModels(key){
  const j=await call(`${API}/models?pageSize=200`,key,null,20000);
  const ok=(j.models||[]).filter(m=>(m.supportedGenerationMethods||[]).includes('generateContent')).map(m=>m.name.replace(/^models\//,''))
    .filter(n=>/flash/.test(n)&&!/image|tts|live|audio|embed|transcribe|translate|omni|thinking/.test(n));
  const rank=n=>(/preview|exp/.test(n)?2:0)+(/lite/.test(n)?0:1);
  return ok.sort((a,b)=>rank(a)-rank(b)||b.localeCompare(a,undefined,{numeric:true}));
}

function prompt(d,count,min,max){
  // Short picture notes keep the request small, so the answer comes back faster
  const scenes=d.scenes.map((s,i)=>`SCENE ${i+1} (${Math.round(sceneSeconds(s))} sec)${isHost(s)?' [host line, do not use]':''}: ${s.lines.map(l=>l.text).join(' ')}`).join('\n');
  return `You pick the best parts of a YouTube video script to turn into YouTube Shorts.

Video title: ${d.title}

Choose up to ${count} parts. Each part is a run of scenes next to each other, from one scene number to another.

Rules for every part:
- Between ${min} and ${max} seconds long in total, using the seconds given for each scene.
- It must make sense to someone who never saw the full video.
- The first line must grab attention right away: a surprising fact, a question, a number, or a strong claim. Do not start on a line that begins with words like "so", "and", "that's why" or "this".
- It must end on a satisfying line, a payoff or a strong question, never halfway through an idea.
- Never use a scene marked as a host line.
- Parts must not overlap.
- Pick the parts most likely to make people stop scrolling and watch to the end.

For each part also write a short, curious Shorts title of 3 to 8 simple words, and one sentence on why it works.

Answer with JSON only, in this shape:
[{"start":1,"end":5,"title":"...","reason":"..."}]

THE SCRIPT (one line per scene):
${scenes}`;
}

async function byGemini(d,count,{key,model},min=20,max=58,remember=()=>{},log=()=>{}){
  const text0=prompt(d,count,min,max);
  const base={contents:[{role:'user',parts:[{text:text0}]}],generationConfig:{temperature:0.4,responseMimeType:'application/json'}};
  // Ask for little "thinking": this is a quick job, and long thinking is what makes Gemini slow
  const quick={...base,generationConfig:{...base.generationConfig,thinkingConfig:{thinkingBudget:0}}};
  const tried=new Set(),started=Date.now();let listed=false,last;
  let queue=[model,'gemini-flash-lite-latest','gemini-flash-latest'].filter(Boolean);
  log(`Asking Gemini. Script has ${d.scenes.length} scenes, request is ${text0.length} characters.`);
  while(true){
    if(!queue.length&&!listed){
      listed=true;
      try{queue=(await listModels(key)).filter(m=>!tried.has(m)).slice(0,3);log('Models on this key to try: '+(queue.join(', ')||'none'))}
      catch(e){log('Could not list models: '+e.message);if(e.status===401||e.status===403)throw new Error('The Gemini key was not accepted. Check the key you saved.')}
    }
    const use=queue.shift();
    if(!use)throw last||new Error('No Gemini model answered.');
    if(tried.has(use))continue;tried.add(use);
    if(Date.now()-started>150000)throw new Error('Gemini was too slow to answer.');
    let j;
    for(const body of [quick,base]){
      const t=Date.now();
      try{j=await call(`${API}/models/${use}:generateContent`,key,body);log(`${use}: answered in ${((Date.now()-t)/1000).toFixed(1)} sec`);break}
      catch(e){
        log(`${use}: ${e.status?'error '+e.status+': ':''}${e.message} (after ${((Date.now()-t)/1000).toFixed(1)} sec)`);
        last=e;
        if(e.status===401||e.status===403)throw new Error('The Gemini key was not accepted. Check the key you saved.');
        if(e.status===429)throw new Error('Your Gemini free limit is used up for now. Try again later.');
        if(e.status===400&&body===quick&&/thinking/i.test(e.message))continue; // this model does not take the thinking setting
        break; // try the next model
      }
    }
    if(!j)continue;
    if(use!==model)remember(use);
    const text=(j.candidates?.[0]?.content?.parts||[]).filter(p=>!p.thought).map(p=>p.text||'').join('');
    let list;
    try{list=JSON.parse(text.replace(/^\s*```(json)?|```\s*$/g,'').trim())}catch(e){log(`${use}: answer could not be read: ${text.slice(0,200)}`);last=new Error('Gemini sent an answer that could not be read.');continue}
    if(!Array.isArray(list))list=list.parts||list.shorts||[];
    // Keep only parts that follow the rules, measured by Flowship itself
    const n=d.scenes.length,good=[];
    for(const p of list){
      const a=Math.round(+p.start),b=Math.round(+p.end);
      if(!(a>=1&&b>=a&&b<=n))continue;
      const sc=d.scenes.slice(a-1,b);
      if(sc.some(isHost))continue;
      const seconds=Math.round(sc.reduce((t,s)=>t+sceneSeconds(s),0));
      if(seconds<min-5||seconds>max+5)continue;
      if(good.some(g=>a<=g.end&&b>=g.start))continue;
      good.push({start:a,end:b,seconds,title:String(p.title||'').slice(0,80),reason:String(p.reason||'').slice(0,200),source:'picked by Gemini, '+use});
    }
    log(`${use}: suggested ${list.length} parts, ${good.length} fit the rules`);
    return good.slice(0,count);
  }
}

// AI first, rules as the backup, and rules to fill any gap
async function pick(d,{count=3,key,model,remember,log=()=>{}}={}){
  count=Math.max(1,Math.min(5,count|0));
  let parts=[],note='';
  if(key){
    try{parts=await byGemini(d,count,{key,model},20,58,remember,log)}
    catch(e){
      log('Gemini failed: '+e.message+(e.cause?' ('+(e.cause.code||e.cause.message)+')':''));
      note=e.timeout?'Gemini took too long, so the built-in rules were used.':/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT/.test(e.message+(e.cause?.code||''))?'Could not reach Gemini (check the internet), so the built-in rules were used.':e.message+' The built-in rules were used.';
      note+=' Open the log to see what happened.';
    }
  }else note='No Gemini key saved, so the built-in rules were used.';
  if(parts.length<count)for(const r of byRules(d,count*3)){
    if(parts.length>=count)break;
    if(!parts.some(p=>r.start<=p.end&&r.end>=p.start))parts.push(r);
  }
  return {parts:parts.sort((a,b)=>a.start-b.start),note};
}

// Builds each chosen part as its own 9:16 video
async function make(d,parts,{images,music,folder,fit},render,progress){
  const os=require('os'),made=[];
  const base=(d.title||'video').replace(/[^\w ]/g,'').trim().slice(0,60)||'video';
  fs.mkdirSync(folder,{recursive:true});
  let notes=`Shorts for: ${d.title}\n\n`;
  for(const [k,p] of parts.entries()){
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'flowship-short-'));
    try{
      // The renderer looks for 1.png, 2.png..., so the part's pictures are copied in that order
      for(let n=p.start;n<=p.end;n++){
        const f=render.findImage(images,n);
        if(!f)throw new Error(`Missing image for scene ${n}.`);
        fs.copyFileSync(f,path.join(tmp,`${n-p.start+1}${path.extname(f)}`));
      }
      const part={...d,ratio:'9:16',fit:fit==='fit',scenes:d.scenes.slice(p.start-1,p.end)};
      let out=path.join(folder,`${base} short ${k+1}.mp4`);
      for(let i=2;fs.existsSync(out);i++)out=path.join(folder,`${base} short ${k+1} (${i}).mp4`);
      await render(part,{images:tmp,music,out},x=>progress({...x,step:`Short ${k+1} of ${parts.length}: ${x.step}`}));
      made.push(out);
      notes+=`${path.basename(out)}\nScenes ${p.start} to ${p.end}, about ${p.seconds} sec\nTitle idea: ${p.title} #Shorts\nWhy: ${p.reason}\n\n`;
    }finally{fs.rmSync(tmp,{recursive:true,force:true})}
  }
  fs.appendFileSync(path.join(folder,`${base} shorts titles.txt`),notes); // added to, so earlier runs are kept
  return made;
}

module.exports={pick,make,byRules,sceneSeconds};
