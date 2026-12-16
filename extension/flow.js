// Never throws: a failed message just means "no answer", so the loop can never get stuck
const send=(path,body)=>new Promise(r=>{try{chrome.runtime.sendMessage({path,body},x=>{void chrome.runtime.lastError;r(x||{})})}catch(e){r({})}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Pictures are told apart by their Flow id, not the full address, which changes with size
const idOf=s=>{try{return new URL(s).pathname.replace(/=[swh]\d[\w-]*$/,'')}catch(e){return s}};
const tiles=()=>[...document.querySelectorAll('img.image')].filter(i=>i.src);
const images=()=>tiles().map(i=>idOf(i.src));
const used=new Set(),sizes=new Set();
function banner(text){
  let b=document.getElementById('flowship-banner');
  if(!b){b=document.createElement('div');b.id='flowship-banner';b.style.cssText='position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;background:#3340e0;color:#fff;font:600 15px Segoe UI,sans-serif;padding:10px 18px;border-radius:12px;box-shadow:0 4px 18px #0008';document.body.appendChild(b)}
  b.textContent=text;b.style.display=text?'block':'none';
}
const active=async id=>(await send('/job')).id===id;
let busy=false;
// Attach each saved Flow character: type @ and pick "Name / Character" from the list
async function tag(box,name){
  box.focus();
  const sel=getSelection();sel.selectAllChildren(box);sel.collapseToEnd();
  document.execCommand('insertText',false,' @');
  await sleep(1500);
  const want=(name+' character').toLowerCase();
  const hit=[...document.querySelectorAll('body *')].filter(e=>e.getClientRects().length&&(e.innerText||'').trim().replace(/\s+/g,' ').toLowerCase()===want).pop();
  if(!hit)return false;
  hit.click();
  await sleep(1200);
  return true;
}
// The tile shows a small preview, so ask for the original size too and keep the largest
async function largest(src){
  // Flow addresses end like "=s512-rw?authuser=2": swap the size part and keep the rest
  const u=new URL(src),size=/=[swh]\d[\w-]*$/,base=u.pathname.replace(size,'');
  const make=sz=>u.origin+base+sz+u.search;
  let best=null;
  for(const url of [make('=s0'),make('=s4096'),make('=s2048-rw'),src]){
    try{
      const r=await fetch(url);if(!r.ok)continue;
      const blob=await r.blob(),pic=await createImageBitmap(blob);
      if(!best||pic.width>best.w)best={blob,w:pic.width,h:pic.height};
    }catch(e){}
  }
  if(!best)throw new Error('Could not download the picture from Flow.');
  return best;
}
async function makeOne(id,item){
  const box=document.querySelector('div.ProseMirror');
  if(!box)throw new Error('Open a Flow project first.');
  const before=new Set(images());
  banner(`Flowship: picture ${item.n}. Click the yellow arrow ONCE, then wait.`);
  box.focus();document.execCommand('selectAll');document.execCommand('insertText',false,item.prompt);
  await sleep(800);
  for(const name of item.tags||[]){
    if(!await tag(box,name))await send('/note',{id,message:`Could not pick ${name}. Add them yourself, then click the arrow.`});
  }
  // The person clicks the arrow themselves; we outline it and wait for the new picture
  const go=[...document.querySelectorAll('button[aria-label="Start generation"]')].find(b=>b.offsetParent);
  const mark=v=>{if(go)go.style.outline=v};
  mark('4px solid #ffd43b');
  for(let i=0;i<300;i++){
    await sleep(2000);
    if(!await active(id)){banner('');return mark('')}
    const tile=tiles().find(t=>{const id=idOf(t.src);return !before.has(id)&&!used.has(id)&&t.complete&&t.naturalWidth>0});
    if(!tile)continue;
    await sleep(1500);
    let pic;
    try{pic=await largest(tile.src)}catch(e){continue}
    if(Math.max(pic.w,pic.h)<700||sizes.has(pic.blob.size))continue; // still a preview, or a repeat
    const {blob,w,h}=pic;
    if((h>w)!==item.tall)throw new Error(`Picture ${item.n} came out ${w}x${h}, the wrong shape, so it was not saved. Set ${item.tall?'9:16':'16:9'} in Flow, then make images again.`);
    mark('');
    const data=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(blob)});
    await send('/image',{id,n:item.n,type:blob.type,data,w,h});
    used.add(idOf(tile.src));sizes.add(blob.size);
    banner(`Flowship: saved picture ${item.n}. Wait for the next prompt.`);
    await sleep(2500);
    return;
  }
  throw new Error(`No image for scene ${item.n}. Check Flow for a limit or a blocked prompt.`);
}
setInterval(async()=>{
  if(busy)return;
  busy=true;
  try{
    const job=await send('/job');
    if(job.id){
      try{for(const item of job.items){if(!await active(job.id))break;await makeOne(job.id,item);await sleep(1500)}}
      catch(e){banner('');await send('/error',{id:job.id,message:e.message})}
    }
  }catch(e){}finally{busy=false}
},3000);
