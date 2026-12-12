import {mixTimingColor,TAIKO_TIMING_COLOR,timingTextCues} from './timing-changes.mjs';
import {rhythmLabelVisibility} from './rhythm-labels.mjs';
import {noteFlight,noteFlightDuration} from './taiko-flight.mjs';
import {gaugeGeometry,drawTaikoGauge,gaugeMotion,gaugeVisibility} from './taiko-gauge.mjs';
import {drawJudgeSprites} from './judge-sprites.mjs';
import {canLaunchTaikoNote,isSlideJudgement,judgeFlight,judgeMeaning} from './judgements.mjs';
import {detectSweeps} from './sweep.mjs';
import {isTaikoChartNote,rhythmSlots,splashRoles,beat,defaults} from './model.mjs';
import {tickAt} from './score.mjs';
// Stellar rhythm_analysis.dart:474 and MayobotUI maimai-chart-rhythm-bar.tsx:85.
export const rhythmPalette=Object.freeze({'4':'#000086','8':'#fe0000','16':'#0473f6','32':'#2cfcfc','64':'#b8f6ff','6':'#005b06','12':'#fe700a','24':'#72ff34','48':'#d6ff38','5':'#5e0437','10':'#8e2872','20':'#fd4291','7':'#492785','14':'#7c3ecd','9':'#376d6d','18':'#049d6f'});
const cache=new WeakMap(),noteIds=new WeakMap(),gaugeAnimations=new WeakMap();
const gcd=(a,b)=>b?gcd(b,a%b):a;
export function rhythmValue(whole,interval){
 if(!(whole>0&&interval>0))return {label:null};
 const g=gcd(whole,interval),p=whole/g,q=interval/g;
 if(q===1)return {label:String(p)};
 const half=p/2;
 if(q===3&&Number.isInteger(half)&&half>0&&(half&(half-1))===0)return {label:half+'.'};
 return {label:p+'/'+q};
}
export function buildTaiko(chart){
 const events=(chart.events||[]).filter(isTaikoChartNote);
 const slots=rhythmSlots(events),whole=chart.resolution||384;
 const markByTick=new Map();
 for(const event of events){
  let mark=markByTick.get(event.tick);
  if(!mark){mark={firework:false,dashed:false,slideHead:false};markByTick.set(event.tick,mark);}
  if(/touch/i.test(event.type)&&event.touchEffect==='Eff1')mark.firework=true;
  if(/^ex(?:break)?(?:tap|hold|star)$/i.test(event.type))mark.dashed=true;
  if(/star$/i.test(event.type))mark.slideHead=true;
 }
 const chains=detectSweeps(events.map(e=>({...e,timeMs:e.time*1000,type:/touch/i.test(e.type)?'touch':e.type})));
 const roles=new Map(chains.map(x=>[x.tick,x])),splashes=splashRoles(events,chains);
 const notes=slots.map((s,i)=>{
  const prev=i?slots[i-1]:null,next=slots[i+1],before=prev?s.tick-prev.tick:null,after=next?next.tick-s.tick:null;
  let interval=null;
  if((before!==null&&before<=whole/2)||(after!==null&&after<=whole/2)) interval=prev&&next?(next.time-s.time<s.time-prev.time?after:before):(before??after);
  const value=rhythmValue(whole,interval),outer=s.lanes.size,touch=s.touchCount,splash=splashes.get(s.tick)||0,role=roles.get(s.tick)?.role||'solo';
  const each=outer>=2||touch>=2||(outer>0&&touch>0);
  const size=outer>=2?(role==='tail'&&splash!==1?'chordTail':'full'):outer===1&&touch===0?(role==='tail'?'tail':'full'):(splash===2?'tail':'full');
  const mark=markByTick.get(s.tick);
  return {...s,...value,...mark,each,role,splash,size,diamond:touch>0,
    fill:value.label===null?'#27272a':rhythmPalette[value.label.replace(/\.$/,'')]||'#9ca3af',
    stroke:s.break?'#fb923c':each?'#facc15':mark.slideHead?'#38bdf8':'#ffffff'};
 });
 for(let i=0;i<notes.length;i++){
  const n=notes[i],neighbor=notes[i-1]?.size==='chordTail'||notes[i+1]?.size==='chordTail';
  n.radiusRatio=n.size==='full'?1:n.size==='tail'?(n.break?.75:.5):neighbor?(n.break?.75:.7):1;
 }
 const visible=rhythmLabelVisibility(notes);notes.forEach((n,i)=>n.showLabel=visible[i]);
 return notes;
}
export function taikoGeometry(chart,time,{width=800,height=100,bpmSize=0,judgePadding=defaults.taiko.judgePadding}={}){
 const noteBottom=height*.8,radius=Math.min(noteBottom*5/16,Math.max(1,(width-8)/2)),ringRadius=radius;
 const right=width-radius-4;
 // Only the available viewport can limit panel width. Spacing cannot resize it.
 const panelEdge=Math.min(bpmSize||Math.min(height*.92,width*.28),Math.max(0,right-radius));
 const judgeX=Math.min(right,panelEdge+judgePadding+ringRadius);
 const panelNotch=Math.min(height*.11,panelEdge*.17);
 const sixteenth=2*radius,pxPerTick=sixteenth*16/(chart.resolution||384),nowTick=tickAt(chart,time);
 return {radius,ringRadius,sixteenth,pxPerTick,nowTick,judgeX,panelEdge,panelNotch,
  noteY:noteBottom/2,noteBottom,valueY:height*.9,x:tick=>judgeX+(tick-nowTick)*pxPerTick};
}

const metersByChart=new WeakMap();
export function* taikoGrid(chart,left,right){
 let meters=metersByChart.get(chart);
 if(!meters){
  meters=(chart.meters||[]).map(m=>({...m,tick:m.tick??tickAt(chart,m.time)}))
    .filter(m=>Number.isFinite(m.tick)&&Number.isFinite(m.numerator)&&m.numerator>0&&Number.isFinite(m.denominator)&&m.denominator>0)
    .sort((a,b)=>a.tick-b.tick);
  if(!meters.length||meters[0].tick>0)meters.unshift({tick:0,numerator:4,denominator:4});
  metersByChart.set(chart,meters);
 }
 const whole=chart.resolution||384,step=whole/16;
 for(let i=0;i<meters.length;i++){
  const m=meters[i],sectionEnd=meters[i+1]?.tick??Infinity;
  if(sectionEnd<=left||m.tick>right)continue;
  const span=whole*m.numerator/m.denominator;
  const firstBar=Math.max(0,Math.floor((left-m.tick)/span));
  for(let bar=m.tick+firstBar*span;bar<=right+1e-7&&bar<sectionEnd-1e-7;bar+=span){
   const end=Math.min(bar+span,sectionEnd);
   for(let sub=Math.max(0,Math.ceil((left-bar)/step-1e-7)),tick=bar+sub*step;
       tick<end-1e-7&&tick<=right+1e-7;tick=bar+(++sub)*step){
    yield {tick,kind:sub===0?'bar':sub%4===0?'quarter':'sixteenth'};
   }
  }
 }
}

function drawReadout(ctx,chart,time,geometry,top,height,after,reducedMotion,bpmColor,meterColor){
 const {panelEdge:edge,panelNotch:notch}=geometry;
 if(edge<=0)return;
 const {bpm,meter}=reducedMotion?{}:timingTextCues(chart,time,after,'taiko');
 const cue=meter&&(!bpm||meter.amount>=bpm.amount)?meter:bpm;
 ctx.fillStyle=mixTimingColor('#18181b',TAIKO_TIMING_COLOR,cue?{...cue,amount:cue.amount*.38}:null);
 ctx.beginPath();
 ctx.moveTo(0,top);
 ctx.lineTo(edge-notch,top);
 ctx.lineTo(edge,top+height/2);
 ctx.lineTo(edge-notch,top+height);
 ctx.lineTo(0,top+height);
 ctx.closePath();
 ctx.fill();
 ctx.strokeStyle='#ffffff';ctx.lineWidth=Math.min(3,height*.04);
 ctx.beginPath();
 ctx.moveTo(edge-notch,top);
 ctx.lineTo(edge,top+height/2);
 ctx.lineTo(edge-notch,top+height);
 ctx.stroke();
 const textWidth=edge-notch-4;
 if(textWidth<=0)return;
 const current=beat(chart,time),x=(edge-notch)/2;
 const labelSize=Math.min(height*.13,textWidth*.4);
 const valueSize=Math.min(height*.3,textWidth*.65);
 ctx.fillStyle='#ffffff';ctx.textAlign='center';ctx.textBaseline='middle';
 ctx.font=`500 ${labelSize}px MiSans,sans-serif`;
 ctx.fillText('BPM',x,top+height*.28,textWidth);
 ctx.font=`600 ${valueSize}px MiSans,sans-serif`;
 ctx.fillStyle=mixTimingColor(bpmColor,TAIKO_TIMING_COLOR,bpm);
 ctx.fillText(String(Number(current.bpm.toFixed(2))),x,top+height*.52,textWidth);
 ctx.font=`500 ${labelSize}px MiSans,sans-serif`;
 ctx.fillStyle=mixTimingColor(meterColor,TAIKO_TIMING_COLOR,meter);
 ctx.fillText(`${current.numerator}/${current.denominator}`,x,top+height*.77,textWidth);
}

export function renderTaiko(ctx,chart,time,{width=800,height=100,top=150,showTiming=false,bpmSize,judgePadding,effectStartTime=-Infinity,effectsEnabled=true,judgements=[],confirmedHits=null,showGauge=false,gaugeRatio=null,reducedMotion=false,judgeImages,
 linecolor='#000000',bpmcolor='#ffffff',barcolor='#ffffff',bgcolor='#FFFFFFFF'}={}){
 let notes=cache.get(chart);if(!notes){notes=buildTaiko(chart);cache.set(chart,notes);}
 const geometry=taikoGeometry(chart,time,{width,height,bpmSize,judgePadding}),fullRadius=geometry.radius,ringRadius=geometry.ringRadius,y=top+geometry.noteY;
 const {judgeX}=geometry;
 const leftTick=geometry.nowTick-judgeX/geometry.pxPerTick,rightTick=geometry.nowTick+(width-judgeX)/geometry.pxPerTick;
 ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';
 // Existing configurations used black ink on white. Keep custom colors on the dark lane.
 const defaultBackground=/^#ffffff(ff)?$/i.test(bgcolor);
 const laneInk=/^#000000(ff)?$/i.test(linecolor)&&defaultBackground?'#ffffff':linecolor;
 const bpmInk=bpmcolor.toUpperCase()==='#'+defaults.taiko.bpmcolor?'#ffffff':bpmcolor;
 const meterInk=/^#000000(ff)?$/i.test(barcolor)?'#ffffff':barcolor;
 if(defaultBackground){ctx.fillStyle='#000000';ctx.fillRect(0,top,width,geometry.noteBottom);}
 ctx.fillStyle='#ffffff';ctx.fillRect(0,top+geometry.noteBottom,width,height-geometry.noteBottom);
 for(const mark of taikoGrid(chart,leftTick,rightTick)){
  const gx=geometry.x(mark.tick);
  if(gx<geometry.panelEdge-geometry.panelNotch)continue;
  if(mark.kind==='sixteenth'){
   ctx.fillStyle=laneInk;ctx.beginPath();ctx.arc(gx,y,Math.max(.6,height*.012),0,Math.PI*2);ctx.fill();
  }else{
   const bar=mark.kind==='bar',half=geometry.noteBottom*(bar ? .34 : .28);
   ctx.strokeStyle=laneInk;ctx.lineWidth=bar?Math.max(2,height*.028):1;
   ctx.beginPath();ctx.moveTo(gx,y-half);ctx.lineTo(gx,y+half);ctx.stroke();
  }
 }
 if(showTiming){
  ctx.font=`600 ${Math.max(6,height*.1)}px MiSans,sans-serif`;
  for(const change of [...(chart.bpms||[]),...(chart.meters||[])]){
   if(change.time<=0)continue;
   const cx=geometry.x(change.tick??tickAt(chart,change.time));if(cx<judgeX+ringRadius||cx>width)continue;
   ctx.fillStyle=change.bpm?bpmInk:meterInk;ctx.fillText(change.bpm?String(change.bpm):`${change.numerator}/${change.denominator}`,cx,top+height*.07);
  }
 }
 ctx.textAlign='center';ctx.font=`600 ${Math.min(22,height*.16)}px MiSans,sans-serif`;
 ctx.strokeStyle=laneInk;ctx.lineWidth=2;ctx.beginPath();ctx.arc(judgeX,y,ringRadius,0,Math.PI*2);ctx.stroke();
 // Unjudged chart notes only scroll. Crossing the timeline never fabricates a hit.
 const drawNote=(n,nx,ny,r,flying=false)=>{
  if(n.firework){
   const spread=r*2.3,glow=ctx.createRadialGradient(nx,ny,0,nx,ny,spread);
   for(const [offset,color] of [[0,'#ffd326e0'],[.42,'#ffd32685'],[.72,'#ffd32624'],[1,'#ffd32600']]){
    glow.addColorStop(offset,color);
   }
   ctx.save();
   if(!flying){ctx.beginPath();ctx.rect(0,top,width,geometry.noteBottom);ctx.clip();}
   ctx.fillStyle=glow;ctx.fillRect(nx-spread,ny-spread,spread*2,spread*2);
   ctx.restore();
  }
  ctx.fillStyle=n.fill;ctx.strokeStyle=n.stroke;ctx.lineWidth=n.break||n.each?2.5:1.5;
  ctx.beginPath();
  if(n.diamond){ctx.moveTo(nx,ny-r);ctx.lineTo(nx+r,ny);ctx.lineTo(nx,ny+r);ctx.lineTo(nx-r,ny);ctx.closePath();}
  else ctx.arc(nx,ny,r,0,Math.PI*2);
  ctx.fill();
  if(n.dashed){
   const length=r*(n.diamond?4*Math.SQRT2:Math.PI*2);
   const step=length/Math.max(4,Math.min(16,Math.round(length/7)));
   ctx.setLineDash([step*.58,step*.42]);
  }
  ctx.stroke();
  if(n.dashed)ctx.setLineDash([]);
 };
 const gauge=gaugeGeometry({width,height,top,judgeX});
 // Build membership once. Chords with a miss keep a scrolling marker.
 let index=noteIds.get(chart);if(!index){
  const byTick=new Map(notes.map(n=>[n.tick,n])),byId=new Map(),members=new Map();
  for(const e of chart.events||[])if(Number.isSafeInteger(e.noteIndex)&&e.noteIndex>=0&&isTaikoChartNote(e)&&byTick.has(e.tick)){
   byId.set(e.noteIndex,{note:e,slot:byTick.get(e.tick)});
   const list=members.get(e.tick)||[];list.push(e.noteIndex);members.set(e.tick,list);
  }
  index={byId,members};noteIds.set(chart,index);
 }
 const {byId,members}=index,visibleHits=new Set(),flights=new Map(),grades=[];
 if(effectsEnabled)for(const event of judgements){
  if(event.gameTime<=effectStartTime||(event.shownAt==null&&time<event.gameTime))continue;
  const meaning=judgeMeaning(event.timing);
  if(!meaning)continue;
  const shownAt=event.shownAt??event.gameTime,age=Math.max(0,time-shownAt);
  const match=byId.get(event.noteIndex),motion=judgeFlight(age,height);
  if(motion){
   const isBreak=meaning.grade==='CRITICAL'&&match?.note.break===true&&!isSlideJudgement(event);
   grades.push({motion,meaning,age,isBreak});
  }
  if(meaning.grade==='MISS'||!canLaunchTaikoNote(event,match?.note))continue;
  const n=match.slot;
  visibleHits.add(event.noteIndex);
  if(age>=noteFlightDuration)continue;
  const old=flights.get(n.tick);
  if(!old||shownAt<old.shownAt)flights.set(n.tick,{n,age,shownAt});
 }
 const wasHit=id=>visibleHits.has(id)||(typeof confirmedHits==='function'?confirmedHits(id):confirmedHits?.has(id));
 // Chart markers (including MISS) move along the lane until fully offscreen.
 const firstNoteTick=geometry.nowTick+(geometry.panelEdge-judgeX-3*fullRadius)/geometry.pxPerTick;
 let lo=0,hi=notes.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(notes[mid].tick<firstNoteTick)lo=mid+1;else hi=mid;}
 for(let i=lo;i<notes.length;i++){
  const n=notes[i],x=geometry.x(n.tick),r=fullRadius*n.radiusRatio;
  if(x>width+3*fullRadius)break;
  const extent=n.firework?r*2.3:r;
  if(x>width+extent||x+extent<geometry.panelEdge-geometry.panelNotch)continue;
  const ids=members.get(n.tick);
  if(ids?.length&&ids.every(wasHit))continue;
  drawNote(n,x,y,r);
  if(x>judgeX&&n.label&&n.showLabel){ctx.globalAlpha=1;ctx.fillStyle=linecolor;ctx.fillText(n.label,x,top+geometry.valueY);}
 }
 drawReadout(ctx,chart,time,geometry,top,height,effectStartTime,reducedMotion,bpmInk,meterInk);
 const gaugeAlpha=showGauge?gaugeVisibility(time,chart.noteEndTime,reducedMotion):0;
 if(gaugeAlpha>0){
  const old=gaugeAnimations.get(ctx);
  const motion=gaugeMotion(old?.chart===chart?old.motion:null,gaugeRatio,time,effectStartTime);
  gaugeAnimations.set(ctx,{chart,motion});
  ctx.save();ctx.globalAlpha=gaugeAlpha;
  drawTaikoGauge(ctx,gauge,motion);
  ctx.restore();
 }else gaugeAnimations.delete(ctx);
 for(const {n,age} of flights.values()){
  const r=fullRadius*n.radiusRatio;
  const flight=noteFlight(age,judgeX,y,gauge.targetX,gauge.targetY,height,ringRadius);
  if(flight)drawNote(n,flight.x,flight.y,r,true);
 }
 // Each committed grade gets its own sprite, even when no note marker can fly.
 grades.sort((a,b)=>b.age-a.age||Number(a.isBreak)-Number(b.isBreak));
 for(const {motion,meaning,age,isBreak} of grades)
  drawJudgeSprites(ctx,meaning,judgeX,y-motion.rise,{alpha:motion.alpha,width:Math.min(judgeX*2-4,height*1.1)*motion.scale,images:judgeImages,isBreak,age});
 ctx.restore();return notes;
}
