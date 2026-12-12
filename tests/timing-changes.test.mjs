import test from 'node:test';
import assert from 'node:assert/strict';
import {timingChanges,timingTextCues,mixTimingColor,CORNER_TIMING_COLOR,TAIKO_TIMING_COLOR} from '../web/timing-changes.mjs';
const chart={
 bpms:[{tick:0,time:0,bpm:130},{tick:32,time:1,bpm:130},{tick:64,time:2,bpm:150},{tick:128,time:4,bpm:120},{tick:192,time:6,bpm:120.0005}],
 meters:[{tick:0,time:0,numerator:4,denominator:4},{tick:32,time:1,numerator:4,denominator:4},{tick:64,time:2,numerator:3,denominator:4},{tick:160,time:5,numerator:3,denominator:8}],
};
test('ignore initial/duplicate BPM and meter, merge simultaneous changes',()=>{
 assert.deepEqual(timingChanges(chart).map(({time,bpm,cornerBpm,meter})=>[time,bpm,cornerBpm,meter]),[[2,1,1,true],[4,-1,-1,false],[5,0,0,true],[6,1,0,false]]);
});
test('Corner flashes BPM and meter independently, including simultaneous and overlapping changes',()=>{
 const c=(t,after)=>timingTextCues(chart,t,after);
 assert.deepEqual(c(1.999),{bpm:null,meter:null});
 assert.deepEqual(c(2),{bpm:{kind:1,amount:1},meter:{kind:2,amount:1}});
 assert.ok(Math.abs(c(2.3).bpm.amount-.5)<1e-8);
 assert.deepEqual(c(2.601),{bpm:null,meter:null});
 assert.deepEqual(c(2.1,2),{bpm:null,meter:null});
 assert.deepEqual(c(4),{bpm:{kind:-1,amount:1},meter:null});
 assert.deepEqual(c(5),{bpm:null,meter:{kind:2,amount:1}});
 assert.deepEqual(c(6),{bpm:null,meter:null});
 const close={...chart,meters:chart.meters.map((m,i)=>i===2?{...m,time:2.2,tick:75}:m)};
 const overlap=timingTextCues(close,2.2);
 assert.ok(overlap.bpm.amount>0&&overlap.bpm.amount<1);
 assert.equal(overlap.meter.amount,1);
});
test('Color ramps match reference colors and fade to the configured RGBA',()=>{
 assert.equal(mixTimingColor('#11223333',CORNER_TIMING_COLOR,{kind:-1,amount:1}),'#26ff26ff');
 assert.equal(mixTimingColor('#112233',CORNER_TIMING_COLOR,{kind:2,amount:1}),'#ffd926');
 assert.equal(mixTimingColor('#112233',TAIKO_TIMING_COLOR,{kind:1,amount:1}),'#ef4444');
 assert.equal(mixTimingColor('#112233',TAIKO_TIMING_COLOR,null),'#112233');
 const tail=timingTextCues(chart,2.7,-Infinity,'taiko');
 assert.ok(Math.abs(tail.bpm.amount-Math.sqrt(.5))<1e-8);
 assert.equal(tail.meter.amount,tail.bpm.amount);
});
