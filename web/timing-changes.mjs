// Mirrors Stellar App corner_indicators.dart and rhythm_analysis.dart.
// Chart times are in seconds here; Flutter stores milliseconds.
const memo=new WeakMap();
export const CORNER_DURATION=.6,TAIKO_DURATION=1.4;
export const CORNER_TIMING_COLOR=Object.freeze({1:'#ff2626','-1':'#26ff26',2:'#ffd926'});
export const TAIKO_TIMING_COLOR=Object.freeze({1:'#ef4444','-1':'#22c55e',2:'#facc15'});
export function timingChanges(chart){
 const old=memo.get(chart);if(old)return old;
 const byPosition=new Map(), tempos=chart.bpms||[],meters=chart.meters||[];
 const entry=p=>{const key=Number.isFinite(p.tick)?'k'+p.tick:'t'+p.time;
  let event=byPosition.get(key);if(!event){event={time:p.time,tick:p.tick,bpm:0,cornerBpm:0,meter:false};byPosition.set(key,event);}return event;};
 for(let i=1;i<tempos.length;i++){
  const p=tempos[i],d=p.bpm-tempos[i-1].bpm;
  if(!Number.isFinite(p.time)||!Number.isFinite(d)||d===0)continue;
  const event=entry(p);event.bpm=Math.sign(d);event.cornerBpm=Math.abs(d)>.001?event.bpm:0;
 }
 for(let i=1;i<meters.length;i++){
  const p=meters[i],prev=meters[i-1];
  if(Number.isFinite(p.time)&&(p.numerator!==prev.numerator||p.denominator!==prev.denominator))entry(p).meter=true;
 }
 const events=[...byPosition.values()].sort((a,b)=>a.time-b.time);memo.set(chart,events);return events;
}
export function timingTextCues(chart,time,after=-Infinity,style='corner'){
 const events=timingChanges(chart),taiko=style==='taiko',duration=taiko?TAIKO_DURATION:CORNER_DURATION;
 let bpm=null,meter=null;
 for(let i=upperBound(events,time)-1;i>=0&&(!bpm||!meter);i--){
  const e=events[i],age=time-e.time;
  if(age>=duration||e.time<=after)break;
  const fade=1-age/duration,amount=taiko?Math.sqrt(fade):fade;
  const kind=taiko?e.bpm:e.cornerBpm;
  if(!bpm&&kind)bpm={kind,amount};
  if(!meter&&e.meter)meter={kind:2,amount};
 }
 return {bpm,meter};
}
export function mixTimingColor(base,palette,cue){
 if(!cue)return base;
 const flash=palette[cue.kind],p=cue.amount;
 return '#'+[1,3,5,7].map(i=>{
  const a=i===7&&base.length===7?255:parseInt(base.slice(i,i+2),16);
  const b=i===7?255:parseInt(flash.slice(i,i+2),16);
  return Math.round(a+(b-a)*p).toString(16).padStart(2,'0');
 }).slice(0,base.length===7?3:4).join('');
}
function upperBound(events,time){
 let lo=0,hi=events.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(events[mid].time<=time)lo=mid+1;else hi=mid;}
 return lo;
}
