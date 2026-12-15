// Local link between Flowship and the browser add-on. Only extensions may call it.
const http=require('http'),fs=require('fs'),path=require('path');
let job=null,notify=()=>{};
const server=http.createServer((req,res)=>{
  if(req.method!=='POST'||!String(req.headers.origin).startsWith('chrome-extension://')){res.writeHead(403);return res.end()}
  let body='';
  req.on('data',c=>{body+=c;if(body.length>4e7)req.destroy()});
  req.on('end',()=>{
    try{
      const d=JSON.parse(body||'{}');
      if(job&&d.id===job.id){
        if(req.url==='/image'){
          const item=job.items.find(x=>x.n===d.n),ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[d.type];
          if(!item||!ext)throw new Error('bad image');
          fs.writeFileSync(path.join(job.folder,`${item.n}.${ext}`),Buffer.from(d.data,'base64'));
          job.items=job.items.filter(x=>x!==item);
          notify({done:job.total-job.items.length,total:job.total,step:(job.items.length?'Saved':'All images ready, last one')+` ${d.w}x${d.h}`});
          if(!job.items.length)job=null;
        }else if(req.url==='/note'){notify({done:job.total-job.items.length,total:job.total,step:String(d.message).slice(0,200)})
        }else if(req.url==='/error'){notify({done:job.total-job.items.length,total:job.total,step:String(d.message).slice(0,200)});job=null}
      }
      res.end(JSON.stringify(req.url==='/job'&&job?{id:job.id,items:job.items}:{}));
    }catch(e){res.writeHead(400);res.end()}
  });
});
module.exports={
  listen(fn){notify=fn;server.on('error',e=>fn({done:0,total:1,step:'Add-on link failed: '+e.message}));server.listen(47811,'127.0.0.1')},
  start(folder,items){job=items.length?{id:Date.now(),folder,items,total:items.length}:null},
  stop(){job=null},close(){server.close()}
};
