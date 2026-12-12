(function(g){
function parse(text){
  const d={title:'Untitled',ratio:'16:9',style:'',captions:'simple',characters:{},scenes:[],errors:[]};
  let s=null,cast=false;
  text.split(/\r?\n/).forEach((raw,i)=>{
    const l=raw.trim(); if(!l||l.startsWith('```'))return;
    let m;
    if(/^CHARACTERS:?$/i.test(l)){cast=true;return}
    if(m=l.match(/^SCENE\s+\d+/i)){s={image:'',motion:'slow zoom in',duration:0,lines:[]};d.scenes.push(s);cast=false;return}
    if(cast&&l.includes('|')){const [n,v,desc='']=l.split('|').map(x=>x.trim());d.characters[n.toUpperCase()]={voice:v.toLowerCase(),desc};return}
    if(!(m=l.match(/^([^:]{1,30}):\s*(.*)$/)))return d.errors.push(`Line ${i+1} is not understood.`);
    const k=m[1].trim().toUpperCase(),v=m[2].trim();
    if(!s){if(['TITLE','RATIO','STYLE','CAPTIONS'].includes(k))d[k.toLowerCase()]=v;return}
    if(k==='IMAGE')s.image=v;else if(k==='MOTION')s.motion=v.toLowerCase();
    else if(k==='DURATION')s.duration=parseFloat(v)||0;
    else{if(k!=='NARRATOR'&&!d.characters[k])d.errors.push(`${k} is not listed under CHARACTERS.`);s.lines.push({who:k,text:v})}
  });
  if(!d.scenes.length)d.errors.push('Add at least one SCENE.');
  d.scenes.forEach((x,i)=>{if(!x.image)d.errors.push(`Scene ${i+1} needs an IMAGE line.`)});
  d.prompts=d.scenes.map(x=>[x.image,...Object.entries(d.characters).filter(([n])=>new RegExp(`\\b${n}\\b`,'i').test(x.image)).map(([n,c])=>`${n} is ${c.desc}`),d.style,`${d.ratio} frame, no text`].filter(Boolean).join('. '));
  d.seconds=Math.round(d.scenes.reduce((t,x)=>t+Math.max(x.duration,x.lines.join?x.lines.reduce((a,l)=>a+l.text.split(/\s+/).length/2.5,0):0,3),0));
  return d;
}
g.parseScript=parse; if(typeof module!=='undefined')module.exports=parse;
})(globalThis);
