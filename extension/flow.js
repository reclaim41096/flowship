const send=(path,body)=>chrome.runtime.sendMessage({path,body});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const images=()=>[...document.querySelectorAll('img.image')].map(i=>i.src);
const active=async id=>(await send('/job')).id===id;
let busy=false;
async function makeOne(id,item){
  const box=document.querySelector('div.ProseMirror');
  if(!box)throw new Error('Open a Flow project first.');
  const before=new Set(images());
  box.focus();document.execCommand('selectAll');document.execCommand('insertText',false,item.prompt);
  await sleep(800);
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
    const blob=await (await fetch(src)).blob();
    const data=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(blob)});
    await send('/image',{id,n:item.n,type:blob.type,data});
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
