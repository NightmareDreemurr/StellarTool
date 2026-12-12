import test from 'node:test';
import assert from 'node:assert/strict';
import {drawTaikoGauge,gaugeCredit,gaugeGeometry,gaugeMotion,gaugeVisibility,GAUGE_CLEAR} from '../web/taiko-gauge.mjs';
import {noteFlight,noteFlightDuration} from '../web/taiko-flight.mjs';

function paint(motion){
 const calls=[];
 const ctx=new Proxy({
  globalAlpha:1,
  createLinearGradient(...args){calls.push(['gradient',...args]);return {addColorStop(...args){calls.push(['color',...args]);}};},
  fillRect(...args){calls.push(['rect',this.fillStyle,...args]);},
 },{get:(obj,key)=>key in obj?obj[key]:(...args)=>calls.push([key,...args])});
 const g=gaugeGeometry();
 drawTaikoGauge(ctx,g,motion);
 return calls;
}
test('long gauge touches the lane at all supported sizes and flies to the soul badge',()=>{
 for(const [width,height,top] of [[800,100,150],[1920,250,375],[16,16,24],[50,100,150],[800,16,24]]){
  const g=gaugeGeometry({width,height,top});
  assert.ok(g.width>=width*.66&&g.x>=0&&g.x+g.width===width);
  assert.ok(g.y>=0&&g.y+g.height===top);
  assert.ok(g.targetX>=g.x&&g.targetX<width&&g.targetY>=g.y&&g.targetY<top);
 }
});
test('CLEAR is a smooth step in the outline, not a separate vertical marker',()=>{
 const p=paint({level:.8});
 assert.ok(p.filter(([op])=>op==='bezierCurveTo').length>=4);
 assert.ok(p.some(([op,text])=>op==='fillText'&&text==='CLEAR'));
 assert.ok(!p.some(([op,color])=>op==='rect'&&color==='#fff5c8'));
});
test('progress retargets smoothly while processing bursts and clears after data loss or a seek',()=>{
 const step=gaugeMotion(null,.2,0,1),beg=gaugeMotion(step,.8,.03,1);
 assert.equal(beg.level,.2);
 const mid=gaugeMotion(beg,.9,.1,1);
 assert.ok(Math.abs(mid.level-.5)<1e-9);
 assert.ok(gaugeMotion(mid,.9,.16,1).level>mid.level);
 assert.equal(gaugeMotion(mid,.9,.3,1).level,.9);
 assert.equal(gaugeMotion(mid,null,.2,1).level,0);
 assert.equal(gaugeMotion(mid,.1,.11,2).level,.1);
});
test('animated rainbow fades in strictly above 80%, loops continuously, and fades out',()=>{
 const base=gaugeMotion(null,.8,0,1);
 assert.equal(base.rainbowTarget,0);
 const over=gaugeMotion(base,.80001,.03,1);
 assert.equal(over.opacity,0);
 const half=gaugeMotion(over,.9,.113,1);
 assert.ok(Math.abs(half.opacity-.5)<1e-9);
 const full=gaugeMotion(half,.9,.3,1), styled=paint(full);
 assert.equal(full.opacity,1);
 assert.ok(styled.some(([op,pos,color])=>op==='color'&&color==='#ff5445'));
 assert.notDeepEqual(paint({...full,time:.34}),styled);
 const phase0=styled.find(([op])=>op==='gradient');
 const phase1=paint({...full,time:full.time+.6}).find(([op])=>op==='gradient');
 assert.ok(Math.abs(phase1[1]-phase0[1])<1e-8);
 const drop=gaugeMotion(full,.8,.32,1);
 assert.equal(drop.opacity,1);
 assert.equal(gaugeMotion(drop,.8,.49,1).opacity,0);
 assert.equal(gaugeMotion(full,null,.32,1).opacity,0);
});
test('Taiko Web style flight launches steeply, arcs above the bar, and curves down into soul',()=>{
 const g=gaugeGeometry(),f=t=>noteFlight(t,128,190,g.targetX,g.targetY,100,25);
 const start=f(0),early=f(.04),mid=f(.21),end=f(.4899);
 assert.ok(start.x>128&&start.y<190);
 assert.ok(early.x>start.x&&early.y<150&&early.y<start.y);
 assert.ok(mid.y<g.y&&mid.y<early.y&&mid.x>early.x);
 assert.ok(Math.hypot(end.x-g.targetX,end.y-g.targetY)<.01&&end.y<g.targetY);
 assert.equal(f(noteFlightDuration),null);
});
test('gauge credit is weighted from confirmed grades, with no credit for MISS or unknown',()=>{
 assert.deepEqual(['CRITICAL','PERFECT','GREAT','GOOD','MISS',null].map(gaugeCredit),[1,1,.75,.5,0,0]);
});
test('gauge waits for the last hit, fades on chart time, and returns on rewind',()=>{
 const end=100;
 assert.equal(gaugeVisibility(end+.74,end),1);
 assert.ok(Math.abs(gaugeVisibility(end+.86,end)-.5)<1e-9);
 assert.equal(gaugeVisibility(end+.98,end),0);
 assert.equal(gaugeVisibility(end+.86,end,true),0);
 assert.equal(gaugeVisibility(end-1,end),1);
 assert.equal(gaugeVisibility(end+4,undefined),1);
});
