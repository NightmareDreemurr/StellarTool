import test from 'node:test';import assert from 'node:assert/strict';
import {buildTaiko,rhythmValue,rhythmPalette,renderTaiko,taikoGrid} from '../web/taiko.mjs';
const chart=(gap=24,extra={})=>({resolution:384,events:[0,1,2,3].map((lane,i)=>({noteIndex:i,tick:i*gap,time:i*.1,lane,type:'Tap',...extra}))});
test('fill derives from rhythmic value, not Tap/Touch/Break kind',()=>{for(const [den,fill]of Object.entries(rhythmPalette)){const c=chart(40320/Number(den));c.resolution=40320;assert.equal(buildTaiko(c)[1].fill,fill);c.events.forEach(e=>{e.break=true;e.type='TouchTap';});assert.equal(buildTaiko(c)[1].fill,fill);}});
test('break and each use semantic outlines, combined keeps both flags',()=>{const c=chart();c.events.push({...c.events[1],lane:6,break:true});const n=buildTaiko(c)[1];assert.equal(n.fill,'#0473f6');assert.equal(n.stroke,'#fb923c');assert.equal(n.each,true);assert.equal(n.break,true);});
test('ordinary sweep tail and break tail radii; splash does not invent cyan',()=>{assert.equal(buildTaiko(chart())[1].radiusRatio,.5);assert.equal(buildTaiko(chart(24,{break:true}))[1].radiusRatio,.75);const n=buildTaiko(chart(24,{type:'TouchTap'}));assert.equal(n[1].splash,2);assert.equal(n[1].radiusRatio,.5);assert.equal(n[1].fill,'#0473f6');});
test('dotted values stay circular; Touch and Touch Hold use diamonds',()=>{
 assert.deepEqual(rhythmValue(384,72),{label:'8.'});
 const dotted=buildTaiko(chart(72))[1];
 assert.equal(dotted.fill,'#fe0000');
 assert.equal(dotted.diamond,false);
 for(const type of ['TouchTap','TouchHold']){
  assert.equal(buildTaiko(chart(72,{type}))[1].diamond,true);
  assert.equal(buildTaiko(chart(72,{type}))[1].firework,false);
  assert.equal(buildTaiko(chart(72,{type,touchEffect:'Eff1'}))[1].firework,true);
 }
 assert.equal(buildTaiko(chart(300))[1].fill,'#27272a');
 assert.equal(buildTaiko(chart(15))[1].fill,'#9ca3af');
});
test('EX adds dashes independently of Break, chord and slide-head outline colors',()=>{
 const c=chart(72,{type:'ExStar'});
 c.events[2].type='ExBreakHold';c.events[2].break=true;
 c.events.push({...c.events[1],type:'Tap',lane:7});
 const notes=buildTaiko(c);
 assert.deepEqual(notes.map(n=>[n.dashed,n.stroke]),[
  [true,'#38bdf8'],[true,'#facc15'],[true,'#fb923c'],[true,'#38bdf8'],
 ]);
 const calls=[];
 const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...args)=>calls.push([k,...args])});
 renderTaiko(ctx,c,0);
 const dashes=calls.filter(([op])=>op==='setLineDash').map(([,dashes])=>dashes);
 assert.ok(dashes[0].every(length=>length>0));
 assert.deepEqual(dashes[1],[]);
});
test('firework paints a yellow radial glow outside the touch diamond',()=>{
 const calls=[];
 const gradient={addColorStop(offset,color){calls.push(['stop',offset,color]);}};
 const ctx=new Proxy({createRadialGradient(...args){calls.push(['glow',...args]);return gradient;}},{
  get:(o,k)=>k in o?o[k]:(...args)=>calls.push([k,...args]),
 });
 const c={resolution:384,events:[{tick:24,time:.125,type:'TouchHold',touchEffect:'Eff1'}]};
 renderTaiko(ctx,c,0);
 const note=taikoGeometry(c,0),x=note.x(24),y=150+note.noteY;
 assert.ok(calls.some(([op,gx,gy,start,ex,ey,end])=>
  op==='glow'&&gx===x&&gy===y&&start===0&&ex===x&&ey===y&&end>note.radius));
 assert.ok(calls.some(([op,offset,color])=>op==='stop'&&offset===.42&&color==='#ffd32685'));
 assert.ok(calls.some(([op,px,py])=>op==='moveTo'&&px===x&&py===y-note.radius));
});
import {taikoGeometry} from '../web/taiko.mjs';
test('16th centres touch at two radii, other divisions scale exactly',()=>{for(const width of [320,800,1600]){const g=taikoGeometry({resolution:384},0,{width,height:100});assert.ok(Math.abs(g.x(24)-g.x(0)-g.radius*2)<1e-10);assert.ok(Math.abs((g.x(16)-g.x(0))/(g.x(24)-g.x(0))-2/3)<1e-10);assert.ok(Math.abs(g.x(48)-g.x(0)-g.radius*4)<1e-10);}});
test('BPM changes scroll velocity, not musical spacing; meter does not rescale',()=>{const c={resolution:384,bpms:[{tick:0,time:0,bpm:120},{tick:96,time:.5,bpm:240}],meters:[{tick:96,time:.5,numerator:3,denominator:8}]};const a=taikoGeometry(c,.49),b=taikoGeometry(c,.51);assert.ok(Math.abs(a.x(120)-a.x(96)-50)<1e-10);assert.ok(Math.abs(b.x(120)-b.x(96)-50)<1e-10);assert.ok(Math.abs(taikoGeometry(c,.5).nowTick-96)<1e-10);assert.ok(Math.abs(b.nowTick-99.84)<1e-8);});
test('80/20 layout always reserves a timing panel',()=>{
 const off=taikoGeometry({},0),on=taikoGeometry({},0,{showTiming:true});
 assert.equal(off.noteY,40);
 assert.equal(off.valueY,90);
 assert.equal(off.noteBottom,80);
 assert.equal(off.judgeX,on.judgeX);
 assert.ok(off.panelEdge<=off.judgeX-off.ringRadius);
 assert.equal(off.sixteenth,50);
});
test('actual flight crosses into transparent reserve; values stay centered',()=>{
 const calls=[];
 const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...args)=>calls.push([k,...args])});
 const c={...chart(),bpms:[{tick:0,time:0,bpm:120}]};
 renderTaiko(ctx,c,.12,{top:150,showTiming:false,judgements:[{noteIndex:0,timing:7,gameTime:0}]});
 assert.ok(calls.some(([op,,y])=>op==='arc'&&y<150));
 assert.ok(calls.some(([op,label])=>op==='fillText'&&label==='120'));
 assert.ok(calls.some(([op,label])=>op==='fillText'&&label==='4/4'));
 assert.ok(calls.some(([op,,,y])=>op==='fillText'&&y===240));
});
test('each visible sixteenth and quarter follows the meter, ignoring BPM changes',()=>{
 const c={resolution:384,bpms:[{tick:0,time:0,bpm:120},{tick:48,time:.25,bpm:180}],
  meters:[{tick:0,time:0,numerator:4,denominator:4},{tick:384,numerator:3,denominator:8}]};
 assert.deepEqual([...taikoGrid(c,30,104)],[{tick:48,kind:'sixteenth'},{tick:72,kind:'sixteenth'},{tick:96,kind:'quarter'}]);
 assert.deepEqual([...taikoGrid(c,460,528)],[{tick:480,kind:'quarter'},{tick:504,kind:'sixteenth'},{tick:528,kind:'bar'}]);
});
test('the fixed black and white bands are unaffected by tempo or meter pulses',()=>{
 const c={resolution:384,events:[],bpms:[{tick:0,time:0,bpm:120},{tick:192,time:1,bpm:205}],
  meters:[{tick:0,time:0,numerator:4,denominator:4},{tick:384,time:1+120/205,numerator:3,denominator:8}]};
 function draw(time,options={}){
  const calls=[];
  const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...args)=>calls.push([k,...args]),
   set:(o,k,v)=>(o[k]=v,calls.push([k,v]),true)});
  renderTaiko(ctx,c,time,options);
  return calls;
 }
 const idle=draw(0),tempo=draw(1),meter=draw(c.meters[1].time),reduced=draw(1,{reducedMotion:true});
 const bands=[
  ['fillStyle','#000000'],['fillRect',0,150,800,80],
  ['fillStyle','#ffffff'],['fillRect',0,230,800,20],
 ];
 for(const calls of [idle,tempo,meter,reduced])assert.deepEqual(calls.filter(([op])=>op==='fillStyle'||op==='fillRect').slice(0,4),bands);
 const hasColor=(calls,color)=>calls.some(([op,value])=>op==='fillStyle'&&value===color);
 assert.ok(hasColor(idle,'#18181b')&&hasColor(reduced,'#18181b'));
 assert.ok(hasColor(tempo,'#6a292b'));
 assert.ok(meter.some(([op,label])=>op==='fillText'&&label==='3/8'));
 assert.ok(!hasColor(meter,'#18181b'));
 const {judgeX}=taikoGeometry(c,0);
 assert.ok(idle.some(([op,x,y,r])=>op==='arc'&&x===judgeX&&y===190&&r===25));
 assert.ok(idle.some(([op,x,y,r])=>op==='arc'&&x===judgeX+50&&y===190&&r===1.2));
 assert.ok(idle.some(([op,x,y])=>op==='lineTo'&&x===judgeX+200&&Math.abs(y-212.4)<1e-8));
 assert.ok(idle.some(([op,x,y])=>op==='lineTo'&&x===judgeX&&Math.abs(y-217.2)<1e-8));
});

test('only exact hits fly towards gauge at full size, miss and missing data keep rolling left',()=>{
 const c={resolution:384,bpms:[{time:0,tick:0,bpm:120}],events:[{noteIndex:0,time:1,tick:192,lane:0,type:'Tap'}]};
 const draw=(options,time=1.11)=>{const calls=[];const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...a)=>calls.push([k,...a]),set:(o,k,v)=>(o[k]=v,true)});renderTaiko(ctx,c,time,{judgePadding:100,...options});return calls.filter(x=>x[0]==='arc'&&x[3]>2).slice(1);};
 const hit={noteIndex:0,timing:7,gameTime:1},miss={...hit,timing:14};
 const left=draw({});assert.equal(left.length,1);assert.ok(left[0][1]<taikoGeometry(c,1.11,{judgePadding:100}).judgeX);assert.equal(left[0][2],190);
 assert.deepEqual(draw({judgements:[miss]}),left);
 assert.deepEqual(draw({judgements:[{...hit,noteIndex:999}]}),left);
 const air=draw({judgements:[hit]});assert.equal(air.length,1);assert.ok(air[0][1]>taikoGeometry(c,1.11,{judgePadding:100}).judgeX&&air[0][2]<150);assert.equal(air[0][3],left[0][3]);
 assert.deepEqual(draw({effectStartTime:1.05,judgements:[hit]}),left);
 assert.deepEqual(draw({effectsEnabled:false,judgements:[hit]}),left);
 assert.deepEqual(draw({judgements:[hit],confirmedHits:new Set([0])},1.49),[]);
});
test('simultaneous exact IDs in one rhythm slot keep both committed grades without double-opacity circle',()=>{
 const calls=[];const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...a)=>calls.push([k,...a]),set:(o,k,v)=>(o[k]=v,true)});
 const c={resolution:384,bpms:[{time:0,tick:0,bpm:120}],events:[{noteIndex:10,time:1,tick:192,lane:0,type:'Tap'},{noteIndex:11,time:1,tick:192,lane:2,type:'Tap'}]};
 const judgeImages=Object.fromEntries(['Critical','FastGreat'].map(name=>[name,{name,complete:true,naturalWidth:223,naturalHeight:82}]));
 renderTaiko(ctx,c,1.1,{judgeImages,judgements:[{noteIndex:10,timing:7,gameTime:1},{noteIndex:11,timing:4,gameTime:1},{noteIndex:999,timing:7,gameTime:1}]});
 assert.equal(calls.filter(x=>x[0]==='arc'&&x[3]>2).length,2);
 assert.deepEqual(calls.filter(x=>x[0]==='drawImage').map(x=>x[1].name),['Critical','FastGreat','Critical']);
 assert.ok(!calls.some(x=>x[0]==='fillText'&&/CRITICAL|GREAT/.test(x[1])));
});

test('a chord member arriving after another flight expires can still launch',()=>{
 const calls=[];
 const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...a)=>calls.push([k,...a]),set:(o,k,v)=>(o[k]=v,true)});
 const chart={resolution:384,bpms:[{time:0,tick:0,bpm:120}],events:[
  {noteIndex:10,time:1,tick:768,lane:0,type:'Tap'},{noteIndex:11,time:1,tick:768,lane:2,type:'Tap'},
 ]};
 const first={noteIndex:10,timing:7,gameTime:1,shownAt:1};
 const second={noteIndex:11,timing:6,gameTime:1.01,shownAt:1.55};
 renderTaiko(ctx,chart,1.6,{judgements:[first,second],judgePadding:60});
 assert.equal(calls.filter(x=>x[0]==='arc'&&x[3]>3&&x[2]<190).length,1);
});

test('slide tails still draw their grades without launching the Star or Tap sharing their tick',()=>{
 const event=(noteIndex,type,lane)=>({noteIndex,type,lane,time:1,tick:768});
 const chart={resolution:384,bpms:[{tick:0,time:0,bpm:120}],events:[
   event(10,'Star',0),event(11,'Slide',1),event(12,'BreakSlide',2),event(13,'Tap',3),
   {...event(14,'ConnectSlide',4),connected:true},
   {...event(15,'ExBreakSlide',5),time:2,tick:1536},
 ]};
 const slots=buildTaiko(chart);
 assert.equal(slots.length,1);
 assert.deepEqual([...slots[0].lanes],[0,3]);
 assert.equal(slots[0].count,2);
 const draw=judgements=>{
   const calls=[];
   const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...args)=>calls.push([k,...args]),set:(o,k,v)=>(o[k]=v,true)});
   const Critical={complete:true,naturalWidth:223,naturalHeight:82};
   renderTaiko(ctx,chart,1.03,{judgements,judgePadding:100,judgeImages:{Critical}});
   return calls;
 };
 const verdict=(noteIndex,scoreType)=>({noteIndex,scoreType,timing:7,gameTime:1});
 const tails=draw([verdict(10,2),verdict(11,2),verdict(12,3),verdict(14,2)]);
 assert.equal(tails.filter(call=>call[0]==='drawImage').length,4);
 assert.deepEqual(tails.filter(call=>call[0]!=='drawImage'),draw([]));
 const heads=draw([verdict(10,0),verdict(13,0)]);
 assert.equal(heads.filter(call=>call[0]==='arc'&&call[3]>2&&call[2]<150).length,1);
});

test('HOLD, EX and TOUCH HOLD fly on an explicit head judgement and show the finish grade separately',()=>{
 const kinds=['Hold','BreakHold','ExHold','ExBreakHold','TouchHold'];
 const events=kinds.map((type,noteIndex)=>({type,noteIndex,lane:noteIndex,tick:192,time:.25,endTime:1}));
 const chart={resolution:384,bpms:[{tick:0,time:0,bpm:120}],events};
 const calls=[];
 const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...args)=>calls.push([k,...args]),set:(o,k,v)=>(o[k]=v,true)});
 const judgements=events.map(({noteIndex})=>({noteIndex,timing:7,gameTime:1}));
 const Critical={complete:true,naturalWidth:223,naturalHeight:82};
 renderTaiko(ctx,chart,1.11,{judgements,judgePadding:100,judgeImages:{Critical}});
 assert.equal(calls.filter(call=>call[0]==='drawImage').length,kinds.length);
 assert.equal(calls.filter(call=>call[0]==='arc'&&call[3]>2&&call[2]<190).length,0);
 calls.length=0;
 const head={noteIndex:0,timing:7,gameTime:.25,phase:'hold-head'};
 renderTaiko(ctx,chart,.36,{judgements:[head],judgePadding:100,judgeImages:{Critical}});
 assert.equal(calls.filter(call=>call[0]==='drawImage').length,1);
 assert.equal(calls.filter(call=>call[0]==='moveTo'&&call[1]>100&&call[2]<150).length,1);
});

test('judgePadding changes the ring gap independently of the BPM panel width',()=>{
 const c={resolution:384};
 const automatic=taikoGeometry(c,0);
 assert.equal(automatic.judgeX,121);
 assert.equal(automatic.panelEdge,92);
 for(const judgePadding of [0,20,60,85]){
  const g=taikoGeometry(c,0,{width:840,judgePadding});
  assert.equal(g.panelEdge,92);
  assert.equal(g.judgeX-g.ringRadius-g.panelEdge,judgePadding);
  assert.equal(g.x(0),g.judgeX);
  assert.equal(g.x(24),g.judgeX+50);
 }
 const custom=taikoGeometry(c,0,{bpmSize:52,judgePadding:60});
 assert.equal(custom.panelEdge,52);
 assert.equal(custom.judgeX,137);
 const clamped=taikoGeometry(c,0,{width:160,bpmSize:62,judgePadding:4096});
 assert.equal(clamped.judgeX,131);
 assert.equal(clamped.panelEdge,62);
 const narrow=taikoGeometry(c,0,{width:16,height:300,bpmSize:60,judgePadding:100});
 assert.ok(narrow.judgeX-narrow.radius>=narrow.panelEdge);
 assert.ok(narrow.judgeX+narrow.radius<=16);
});
test('Taiko draw uses chosen gap without changing timing text bounds',()=>{
 const chart={resolution:384,events:[],bpms:[{tick:0,time:0,bpm:205}]};
 function draw(bpmSize,judgePadding){
  const calls=[];
  const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...args)=>calls.push([k,...args])});
  renderTaiko(ctx,chart,0,{width:840,height:100,bpmSize,judgePadding});
  return calls;
 }
 const near=draw(42,0),far=draw(42,60),wide=draw(92,60);
 const hasRing=(calls,x)=>calls.some(([op,cx,y,r])=>op==='arc'&&cx===x&&y===190&&r===25);
 assert.ok(hasRing(near,67));
 assert.ok(hasRing(far,127));
 assert.ok(hasRing(wide,177));
 const readout=calls=>calls.filter(([op,label])=>op==='fillText'&&['BPM','205','4/4'].includes(label));
 assert.equal(readout(near).length,3);
 assert.deepEqual(readout(near),readout(far));
 assert.ok(readout(wide)[1][4]>readout(near)[1][4]);
});

test('only the gauge fades out at the end of the chart',()=>{
 const c={resolution:384,events:[],noteEndTime:20};
 const draw=(time,options={})=>{
  const calls=[];
  const ctx=new Proxy({globalAlpha:1,createLinearGradient:()=>({addColorStop(){}})},{get:(o,k)=>k in o?o[k]:(...args)=>calls.push([k,...args]),set:(o,k,v)=>(o[k]=v,calls.push([k,v]),true)});
  renderTaiko(ctx,c,time,{showGauge:true,gaugeRatio:.9,...options});
  return calls;
 };
 const hasGauge=calls=>calls.some(([op,label])=>op==='fillText'&&label==='魂');
 assert.ok(hasGauge(draw(20.6)));
 const fading=draw(20.86);
 assert.ok(hasGauge(fading));
 assert.ok(fading.some(([op,value])=>op==='globalAlpha'&&Math.abs(value-.5)<1e-9));
 const ended=draw(21);
 assert.ok(!hasGauge(ended));
 assert.ok(ended.some(([op,x,y,r])=>op==='arc'&&x===121&&y===190&&r===25));
 assert.ok(!hasGauge(draw(20.86,{reducedMotion:true})));
});

test('custom colors survive the new panel and simultaneous BPM and meter changes flash independently',()=>{
 const c={resolution:384,events:[],bpms:[{tick:0,time:0,bpm:120},{tick:192,time:1,bpm:180}],
   meters:[{tick:0,time:0,numerator:4,denominator:4},{tick:192,time:1,numerator:3,denominator:4}]};
 const draw=time=>{
  const labels=new Map(),strokes=[];
  const ctx=new Proxy({fillText(label){labels.set(label,this.fillStyle);},stroke(){strokes.push(this.strokeStyle);}},
    {get:(o,k)=>k in o?o[k]:()=>{}});
  renderTaiko(ctx,c,time,{bpmcolor:'#acddee',barcolor:'#88eeff',linecolor:'#ffeeaa'});
  assert.ok(strokes.includes('#ffeeaa'));
  return labels;
 };
 const idle=draw(0),change=draw(1);
 assert.equal(idle.get('120'),'#acddee');
 assert.equal(idle.get('4/4'),'#88eeff');
 assert.equal(change.get('180'),'#ef4444');
 assert.equal(change.get('3/4'),'#facc15');
});
