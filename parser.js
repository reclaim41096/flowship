(function(g){
function parse(text){
  const d={title:'Untitled',ratio:'16:9',style:'',captions:'simple',characters:{},scenes:[],errors:[]};
  let s=null,cast=false;const nums=[];
  text.split(/\r?\n/).forEach((raw,i)=>{
    const l=raw.replace(/[*#`]/g,'').replace(/^\s*[>\-]\s+/,'').trim(); if(!l)return;
    let m;
    if(/^CHARACTERS:?$/i.test(l)){cast=true;return}
    if(m=l.match(/^scene\s*[:#.\-\u2013\u2014]?\s*(\d+)/i)){nums.push(+m[1]);s={image:'',motion:'slow zoom in',duration:0,lines:[]};d.scenes.push(s);cast=false;return}
    if(cast&&l.includes('|')){const [n,v,desc='']=l.split('|').map(x=>x.trim());d.characters[n.toUpperCase()]={voice:v.toLowerCase(),desc};return}
    if(/^(part|chapter|act|section|episode|segment)\s+\w+\s*[:\-\u2013\u2014]/i.test(l)||/^(part|chapter|act|section|episode|segment)\s+(\w+)\s*$/i.test(l))return; // section labels are not spoken
    if(/^scene\b/i.test(l))return d.errors.push(`Line ${i+1} looks like a scene heading but was not understood: ${l.slice(0,40)}`);
    if(!(m=l.match(/^([^:]{1,30}):\s*(.*)$/)))return d.errors.push(`Line ${i+1} is not understood.`);
    const k=m[1].trim().toUpperCase(),v=m[2].trim();
    if(!s){if(['TITLE','RATIO','STYLE','CAPTIONS','TYPE','CAMERA'].includes(k))d[k.toLowerCase()]=v;return}
    if(k==='IMAGE')s.image=v;else if(['SHOT','LIGHT','CAMERA'].includes(k))s[k.toLowerCase()]=v;else if(k==='MOTION')s.motion=v.toLowerCase();
    else if(k==='DURATION')s.duration=parseFloat(v)||0;
    else{if(k!=='NARRATOR'&&!d.characters[k])d.errors.push(`${k} is not listed under CHARACTERS.`);s.lines.push({who:k,text:v})}
  });
  if(!d.scenes.length)d.errors.push('Add at least one SCENE.');
  nums.forEach((n,i)=>{if(i&&n!==nums[i-1]+1)d.errors.push(`Scene numbers jump from ${nums[i-1]} to ${n}. A scene may be missing or duplicated.`)});
  d.scenes.forEach((x,i)=>{if(!x.image)d.errors.push(`Scene ${i+1} needs an IMAGE line.`)});
  const looks={
    film:'Shot on ARRI Alexa 65 with Panavision large-format prime lens, 50mm, 8K, natural film grain, high dynamic range, restrained colour palette, cinema-grade cinematography',
    advert:'Shot on Phase One medium format, 100mm lens, clean studio lighting, crisp detail, bright commercial colour, no grain',
    documentary:'Shot on Sony FX6, 35mm lens, natural light, handheld feel, true colours',
    social:'Shot on a recent iPhone, 24mm, everyday light, casual and authentic'};
  const look=looks[(d.type||'film').toLowerCase()]||looks.film;
  const skin='true-to-life skin tones, natural skin texture with fine detail, natural eyes and hands';
  const who=x=>Object.entries(d.characters).filter(([n])=>new RegExp(`\\b${n}\\b`,'i').test(x));
  const line=a=>a.filter(Boolean).map(t=>t.replace(/[.\s]+$/,'')).join('. ')+'.';
  d.prompts=d.scenes.map(x=>{const c=who(x.image);return line([
    c.length&&'Use the attached reference image as the exact character: preserve face, facial structure, skin tone, hairstyle and likeness precisely',
    'Hyperrealistic, photorealistic photograph',x.shot,x.image,...c.map(([n,v])=>`${n} is ${v.desc}`),x.light,x.camera||d.camera||look,d.style,skin,`${d.ratio} frame, no text`])});
  d.tags=d.scenes.map(x=>who(x.image).map(([n])=>n));
  d.portraits=Object.entries(d.characters).map(([n,v])=>({n,prompt:line(['Hyperrealistic, photorealistic character reference portrait',`${n} is ${v.desc}`,'Head to knees, front-facing, standing still, neutral expression, plain light grey background, soft even studio light',skin,`${d.ratio} frame, no text`])}));
  d.seconds=Math.round(d.scenes.reduce((t,x)=>t+Math.max(x.duration,x.lines.join?x.lines.reduce((a,l)=>a+l.text.split(/\s+/).length/2.5,0):0,3),0));
  return d;
}
g.parseScript=parse; if(typeof module!=='undefined')module.exports=parse;
})(globalThis);
