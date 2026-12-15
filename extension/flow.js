const send=(path,body)=>chrome.runtime.sendMessage({path,body});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const images=()=>[...document.querySelectorAll('img.image')].map(i=>i.src);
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
    if(!await active(id))return mark('');
    const src=images().find(s=>s&&!before.has(s));
    if(!src)continue;
    mark('');
    await sleep(3000);
    const {blob,w,h}=await largest(src);
    if((h>w)!==item.tall)throw new Error(`Picture ${item.n} came out ${w}x${h}, the wrong shape, so it was not saved. Set ${item.tall?'9:16':'16:9'} in Flow, then make images again.`);
    const data=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(blob)});
    await send('/image',{id,n:item.n,type:blob.type,data,w,h});
    return;
  }
  throw new Error(`No image for scene ${item.n}. Check Flow for a limit or a blocked prompt.`);
}
setInterval(async()=>{
  if(busy||document.hidden)return;
  busy=true;
  const job=await send('/job');
  if(job.id){
    try{for(const item of job.items){if(!await active(job.id))break;await makeOne(job.id,item);await sleep(4000)}}
    catch(e){await send('/error',{id:job.id,message:e.message})}
  }
  busy=false;
},3000);
