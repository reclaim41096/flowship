const send=(path,body)=>chrome.runtime.sendMessage({path,body});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const images=()=>[...document.querySelectorAll('img.image')].map(i=>i.src);
const active=async id=>(await send('/job')).id===id;
let busy=false;
function press(el){
  const r=el.getBoundingClientRect(),o={bubbles:true,cancelable:true,view:window,button:0,clientX:r.x+r.width/2,clientY:r.y+r.height/2};
  for(const t of ['pointerover','pointerdown','mousedown','pointerup','mouseup'])el.dispatchEvent(new (t.startsWith('pointer')?PointerEvent:MouseEvent)(t,{...o,pointerType:'mouse',isPrimary:true}));
  el.click();
}
async function makeOne(id,item){
  const box=document.querySelector('div.ProseMirror');
  if(!box)throw new Error('Open a Flow project first.');
  const before=new Set(images());
  box.focus();document.execCommand('selectAll');document.execCommand('insertText',false,item.prompt);
  await sleep(800);
  const go=[...document.querySelectorAll('button[aria-label="Start generation"]')].find(b=>b.offsetParent);
  if(!go||go.disabled)throw new Error('The Flow arrow button is not available.');
  const started=()=>!box.innerText.includes(item.prompt.slice(0,30));
  press(go);
  await sleep(5000);
  if(!started()){
    box.focus();
    for(const type of ['keydown','keypress','keyup'])box.dispatchEvent(new KeyboardEvent(type,{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));
    await sleep(5000);
    if(!started())throw new Error('Flow ignored the add-on click and Enter key.');
  }
  for(let i=0;i<90;i++){
    await sleep(2000);
    if(!await active(id))return;
    const src=images().find(s=>s&&!before.has(s));
    if(!src)continue;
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
