chrome.runtime.onMessage.addListener((m,_,reply)=>{
  fetch('http://127.0.0.1:47811'+m.path,{method:'POST',body:JSON.stringify(m.body||{})}).then(r=>r.json()).then(reply).catch(()=>reply({}));
  return true;
});
