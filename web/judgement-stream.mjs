// Merge a lossy low-latency side channel and the existing authoritative
// snapshot, preserving the same feed and sequence across reconnect/fallback.
const maxBytes=49152,maxAgeMs=900,maxDrift=.55;
export function connectJudgementStream({feed,env=globalThis}){
 const now=()=>env.performance.now(),doc=env.document;
 let socket,retry,watch,stopped=false,current=null,seen=null,floor=null,pending=null,activeSession=null;
 const valid=p=>p?.schemaVersion===1&&p.source==='game-judgement'&&p.available===true&&
  typeof p.session==='string'&&Number.isSafeInteger(p.epoch)&&p.epoch>=0&&
  Number.isSafeInteger(p.sequence)&&p.sequence>=0&&Array.isArray(p.events)&&p.events.length<=128;
 const usable=s=>s?.playing&&!s.paused&&typeof s.session==='string'&&Number.isFinite(s.time)&&Array.isArray(s.chart?.events);
 const estimate=(s,at)=>s.time+Math.min(1,Math.max(0,(at-s.at)/1000));
 function submit(p,at,fromSocket){
  if(!current||!valid(p)||p.session!==current.session)return false;
  const t=estimate(current,at);
  if(fromSocket&&(p.epoch!==current.epoch||!Number.isFinite(p.time)||Math.abs(p.time-t)>maxDrift))return false;
  // The fast frame can advertise events still in transit. A same-epoch
  // snapshot may fill gaps even when its packet counter is lower.
  if(seen&&p.epoch<seen.epoch)return false;
  let packet=p;
  if(floor&&floor.epoch===p.epoch)packet={...p,events:p.events.filter(x=>x.sequence>floor.sequence)};
  feed.accept(packet,{session:current.session,time:t,effectStartTime:current.effectStartTime,chart:current.chart});
  if(!seen||p.epoch>seen.epoch||p.sequence>seen.sequence)seen={epoch:p.epoch,sequence:p.sequence};
  return true;
 }
 function update(context,legacy,holdHeads){
  if(!usable(context)){
   // A pause/seek invalidates any buffered replay (including recent old socket
   // packets); the next authoritative snapshot re-establishes eligibility.
   if(current){
    floor=seen;
    pending=null;
    feed.clear();
   }
   current=null;
   return;
  }
  const same=activeSession===context.session;
  if(!same){
   feed.clear();seen=null;floor=null;activeSession=context.session;
  }else if(current&&current.effectStartTime!==context.effectStartTime){
   floor=seen;pending=null;feed.clear();
  }
  current={...context,epoch:valid(legacy)&&legacy.session===context.session?legacy.epoch:null};
  // A new chart can race its own first verdict. Replay at most the recent
  // matching frame once the authoritative chart exists, with drift checks.
  if(pending){
   const at=now();
   if(at-pending.at>maxAgeMs)pending=null;
   else if(pending.packet.session===current.session&&pending.packet.epoch===current.epoch){
    submit(pending.packet,at,true);pending=null;
   }
  }
  submit(legacy,context.at,false);
  feed.acceptHoldHeads?.(holdHeads,current);
 }
 function detach(){
  env.clearTimeout(watch);watch=undefined;
  const old=socket;socket=undefined;
  try{old?.close();}catch{}
 }
 function reconnect(){
  detach();
  if(!stopped&&!doc.hidden&&retry===undefined)retry=env.setTimeout(open,3000);
 }
 function open(){
  retry=undefined;
  if(stopped||doc.hidden||socket||typeof env.WebSocket!=='function')return;
  try{
   const url=new URL('/api/play-stream',env.location.href);
   url.protocol=url.protocol==='https:'?'wss:':'ws:';
   socket=new env.WebSocket(url.href);
  }catch{reconnect();return;}
  const ws=socket;
  const lost=()=>{if(socket===ws)reconnect();};
  const ping=()=>{env.clearTimeout(watch);watch=env.setTimeout(lost,1800);};
  ws.onopen=ping;ws.onerror=lost;ws.onclose=lost;ping();
  ws.onmessage=e=>{
   if(socket!==ws||doc.hidden||typeof e.data!=='string'||e.data.length>maxBytes)return;
   let p;try{p=JSON.parse(e.data);}catch{return;}
   // Transport liveness is independent of phase or source readiness.
   ping();
   if(!valid(p)||typeof p.ageMs==='number'&&p.ageMs>maxAgeMs)return;
   const at=now();
   if(current?.session===p.session&&current.epoch===p.epoch)submit(p,at,true);
   else if(activeSession!==p.session||(current?.session===p.session&&p.epoch>(current.epoch??-1)))pending={packet:p,at};
  };
 }
 function visibility(){
  if(doc.hidden){env.clearTimeout(retry);retry=undefined;pending=null;detach();}
  else open();
 }
 doc.addEventListener('visibilitychange',visibility);open();
 return {update,stop(){stopped=true;doc.removeEventListener('visibilitychange',visibility);env.clearTimeout(retry);pending=null;detach();}};
}
