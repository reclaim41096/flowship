(function(g){
// Two formats:
//  Scenes: SCENE 1, then SHOT, IMAGE, LIGHT, MOTION and NARRATOR lines (one picture per scene).
//  Shots:  SCENE 1 - HOOK is a section; each "SHOT 1A | MOTION: zoom_in" is one picture with one NARRATOR line.
const SHOT=/^shot\s+(\d+[a-z]*)\s*(?:\|(.*))?$/i;
function parse(text){
  const d={title:'Untitled',ratio:'16:9',style:'',captions:'simple',characters:{},scenes:[],errors:[]};
  const shots=text.split(/\r?\n/).some(r=>SHOT.test(r.replace(/[*#`]/g,'').trim()));
  d.shots=shots;
  let s=null,cast=false,section='',sceneNo=0;const nums=[],ids=new Set();
  text.split(/\r?\n/).forEach((raw,i)=>{
    const l=raw.replace(/[*#`]/g,'').replace(/^\s*[>\-]\s+/,'').trim(); if(!l)return;
    let m;
    if(/^CHARACTERS:?$/i.test(l)){cast=true;return}
    if(shots&&(m=l.match(SHOT))){
      const id=m[1].toUpperCase();
      if(ids.has(id))d.errors.push(`Shot ${id} is used twice.`);ids.add(id);
      s={id,section,sceneNo,image:'',motion:'zoom_in',duration:0,lines:[],onscreen:''};d.scenes.push(s);cast=false;
      for(const part of (m[2]||'').split('|')){const kv=part.match(/^\s*([^:]+):\s*(.*?)\s*$/);if(!kv)continue;
        const k=kv[1].trim().toUpperCase().replace(/[\s-]+/g,'_');
        if(k==='MOTION')s.motion=kv[2].toLowerCase();else if(k==='DURATION')s.duration=parseFloat(kv[2])||0;}
      return;
    }
    if(m=l.match(/^scene\s*[:#.\-\u2013\u2014]?\s*(\d+)\s*(?:[-\u2013\u2014:|]\s*(.*))?$/i)){
      nums.push(+m[1]);cast=false;
      if(shots){sceneNo=+m[1];section=(m[2]||'').trim();s=null;return}
      s={image:'',motion:'slow zoom in',duration:0,lines:[]};d.scenes.push(s);return}
    if(cast&&l.includes('|')){const [n,v,desc='']=l.split('|').map(x=>x.trim());d.characters[n.toUpperCase()]={voice:v.toLowerCase(),desc};return}
    if(/^(part|chapter|act|section|episode|segment)\s+\w+\s*[:\-\u2013\u2014]/i.test(l)||/^(part|chapter|act|section|episode|segment)\s+(\w+)\s*$/i.test(l))return; // section labels are not spoken
    if(/^scene\b/i.test(l))return d.errors.push(`Line ${i+1} looks like a scene heading but was not understood: ${l.slice(0,40)}`);
    if(!(m=l.match(/^([^:]{1,30}):\s*(.*)$/)))return d.errors.push(`Line ${i+1} is not understood.`);
    const k=m[1].trim().toUpperCase().replace(/[\s-]+/g,'_'),v=m[2].trim();
    if(!s){
      if(['TITLE','RATIO','STYLE','CAPTIONS','TYPE','CAMERA'].includes(k))d[k.toLowerCase()]=v;
      else if(shots&&sceneNo)d.errors.push(`Line ${i+1}: ${k} must come after a SHOT line.`);
      return}
    if(shots&&k==='ON_SCREEN_TEXT'){s.onscreen=v;return}
    if(shots&&k==='MOTION'){s.motion=v.toLowerCase();return}
    if(k==='IMAGE')s.image=v;else if(['SHOT','LIGHT','CAMERA'].includes(k))s[k.toLowerCase()]=v;else if(k==='MOTION')s.motion=v.toLowerCase();
    else if(k==='DURATION')s.duration=parseFloat(v)||0;
    else{if(k!=='NARRATOR'&&!d.characters[k])d.errors.push(`${k} is not listed under CHARACTERS.`);s.lines.push({who:k,text:v})}
  });
  if(!d.scenes.length)d.errors.push(shots?'Add at least one SHOT.':'Add at least one SCENE.');
  nums.forEach((n,i)=>{if(i&&n!==nums[i-1]+1)d.errors.push(`Scene numbers jump from ${nums[i-1]} to ${n}. A scene may be missing or duplicated.`)});
  d.scenes.forEach((x,i)=>{if(!x.image)d.errors.push(shots?`Shot ${x.id} needs an IMAGE line.`:`Scene ${i+1} needs an IMAGE line.`)});
  if(shots)d.scenes.forEach(x=>{if(!x.lines.length)d.errors.push(`Shot ${x.id} needs a NARRATOR line.`)});
  const looks={
    film:'Shot on ARRI Alexa 65 with Panavision large-format prime lens, 50mm, 8K, natural film grain, high dynamic range, restrained colour palette, cinema-grade cinematography',
    advert:'Shot on Phase One medium format, 100mm lens, clean studio lighting, crisp detail, bright commercial colour, no grain',
    documentary:'Shot on Sony FX6, 35mm lens, natural light, handheld feel, true colours',
    social:'Shot on a recent iPhone, 24mm, everyday light, casual and authentic'};
  const look=looks[(d.type||'film').toLowerCase()]||looks.film;
  const skin='true-to-life skin tones, natural skin texture with fine detail, natural eyes and hands';
  const who=x=>Object.entries(d.characters).filter(([n])=>new RegExp(`\\b${n}\\b`,'i').test(x));
  const line=a=>a.filter(Boolean).map(t=>t.replace(/[.\s]+$/,'')).join('. ')+'.';
  const human=x=>!d.shots||/\b(person|people|man|woman|child|hand|hands|face|skin)\b/i.test(x.image);
  d.prompts=d.scenes.map(x=>{const c=who(x.image);return line([
    c.length&&'Use the attached reference image as the exact character: preserve face, facial structure, skin tone, hairstyle and likeness precisely',
    'Hyperrealistic, photorealistic photograph',x.shot,x.image,...c.map(([n,v])=>`${n} is ${v.desc}`),x.light,x.camera||d.camera||look,d.style,human(x)&&skin,`${d.ratio} frame, no text`])});
  d.tags=d.scenes.map(x=>who(x.image).map(([n])=>n));
  d.portraits=Object.entries(d.characters).map(([n,v])=>({n,prompt:line(['Hyperrealistic, photorealistic character reference portrait',`${n} is ${v.desc}`,'Head to knees, front-facing, standing still, neutral expression, plain light grey background, soft even studio light',skin,`${d.ratio} frame, no text`])}));
  d.seconds=Math.round(d.scenes.reduce((t,x)=>t+(shots?shotSeconds(x):Math.max(x.duration,x.lines.reduce((a,l)=>a+l.text.split(/\s+/).length/2.5,0),3)),0));
  return d;
}
// A shot lasts as long as its sentence takes to say, plus a short pause
const words=t=>t.trim().split(/\s+/).filter(Boolean).length;
function shotSeconds(x){
  const v=x.lines.map(l=>l.voice?l.voice.end-l.voice.start:words(l.text)/2.5).reduce((a,b)=>a+b,0);
  return Math.max(x.duration||0,v+0.15,1.2);
}
// Checks for the shot format, run before a video is made. Each problem is one short line.
function checks(d){
  if(!d.shots)return [];
  const out=[],sh=d.scenes;let t=0;const start=sh.map(x=>{const a=t;t+=shotSeconds(x);return a});
  const first=(sh[0]&&sh[0].lines[0]||{text:''}).text,early=sh.filter((_,i)=>start[i]<30);
  if(words(first)>12)out.push(`The first line has ${words(first)} words. Keep it under 12.`);
  if(first&&!/\?|\b(but|never|why|how|what|secret|hidden|inside|wrong|fake|danger|truth|actually|more|than you|you think|most people|not|surpris|might|could|really)/i.test(first))out.push('The first line may not create curiosity. Add a question, a surprise or a conflict.');
  const bad=early.find(x=>/\b(welcome|in this video|this channel|my channel)\b/i.test(x.lines.map(l=>l.text).join(' ')));
  if(bad)out.push(`Shot ${bad.id} has a welcome or channel line in the first 30 seconds. Move it later.`);
  if(sh.length&&t>=30&&early.length<6)out.push(`Only ${early.length} shots in the first 30 seconds. Aim for at least 6.`);
  if(!early.some(x=>/\b(three|two|first|last|later|by the end|find out|discover|secret|reveal|wait)\b/i.test(x.lines.map(l=>l.text).join(' '))))out.push('No promise in the first 30 seconds. Tell viewers what they will find out.');
  const long=sh.filter(x=>x.lines.some(l=>words(l.text)>12)).map(x=>x.id);
  if(long.length)out.push(`Lines longer than 12 words: shots ${long.slice(0,8).join(', ')}${long.length>8?' and more':''}.`);
  const slow=sh.filter(x=>shotSeconds(x)>6).map(x=>x.id);
  if(slow.length)out.push(`Shots longer than 6 seconds (the picture will change motion halfway): ${slow.slice(0,8).join(', ')}${slow.length>8?' and more':''}.`);
  for(let i=2;i<sh.length;i++)if(sh[i].motion===sh[i-1].motion&&sh[i].motion===sh[i-2].motion){out.push(`Shots ${sh[i-2].id} to ${sh[i].id} use the same motion 3 times in a row.`);break}
  for(let i=1;i<sh.length;i++)if(sh[i].image.trim().toLowerCase()===sh[i-1].image.trim().toLowerCase()){out.push(`Shots ${sh[i-1].id} and ${sh[i].id} have the same picture.`);break}
  return out;
}
parse.checks=checks;parse.shotSeconds=shotSeconds;
g.parseScript=parse; if(typeof module!=='undefined')module.exports=parse;
})(globalThis);
