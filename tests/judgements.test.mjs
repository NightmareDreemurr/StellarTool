import test from 'node:test';import assert from 'node:assert/strict';
import {judgeMeaning,judgeFlight,judgementFeed} from '../web/judgements.mjs';
const packet=(events,extra={})=>({source:'game-judgement',schemaVersion:1,available:true,session:'s',epoch:1,events,...extra});
test('all committed grades map exactly; misses and Critical do not invent FAST/LATE',()=>{
 const grades=['MISS','GOOD','GREAT','GREAT','GREAT','PERFECT','PERFECT','CRITICAL','PERFECT','PERFECT','GREAT','GREAT','GREAT','GOOD','MISS'];
 grades.forEach((g,i)=>assert.equal(judgeMeaning(i).grade,g));
 for(const i of [0,7,14])assert.equal(judgeMeaning(i).side,null);
 assert.equal(judgeMeaning(6).side,'FAST');assert.equal(judgeMeaning(8).side,'LATE');assert.equal(judgeMeaning(15),null);
});
test('vertical motion is eased, fade nonlinear, lifetime bounded',()=>{
 const a=judgeFlight(0),b=judgeFlight(.25),c=judgeFlight(.37);
 assert.deepEqual(a,{rise:0,alpha:1,scale:.92});assert.ok(b.alpha<.25);
 assert.ok(b.rise>85*.5&&c.rise>b.rise);assert.equal(judgeFlight(.38),null);assert.equal(judgeFlight(-.1),null);
});
test('bounded recent snapshots deduplicate events, do not replay on seek or unknown source',()=>{
 const f=judgementFeed(),e={sequence:1,noteIndex:4,timing:6,gameTime:10};
 f.accept(packet([e]),{session:'s',time:10.1});f.accept(packet([e]),{session:'s',time:10.2});
 assert.equal(f.active(10.2).length,1);assert.equal(f.active(10.2)[0].side,'FAST');
 f.accept(packet([e]),{session:'s',time:20,effectStartTime:20});assert.equal(f.active(20).length,0);
 f.accept(packet([{...e,sequence:2,gameTime:20.1}]),{session:'s',time:20.2,effectStartTime:20});assert.equal(f.active(20.2).length,1);
 f.accept(packet([e],{source:'chart-guessed'}),{session:'s',time:10.1});assert.equal(f.active(10.1).length,0);
});
test('session reset, expired and unknown IDs/grades do not fabricate events',()=>{
 const f=judgementFeed();f.accept(packet([{sequence:1,noteIndex:1,timing:7,gameTime:1}]),{session:'other',time:1});assert.equal(f.active(1).length,0);
 f.accept(packet([{sequence:1,noteIndex:1,timing:15,gameTime:1}]),{session:'s',time:1});assert.equal(f.active(1).length,0);
 f.accept(packet([{sequence:2,noteIndex:1,timing:14,gameTime:1}]),{session:'s',time:2});assert.equal(f.active(2).length,0);
});
test('simultaneous different note IDs are preserved, never deduplicated by time or lane',()=>{
 const f=judgementFeed(),events=[{sequence:1,noteIndex:10,timing:7,gameTime:2},{sequence:2,noteIndex:11,timing:4,gameTime:2}];
 f.accept(packet(events),{session:'s',time:2.05});f.accept(packet(events),{session:'s',time:2.1});
 assert.deepEqual(f.active(2.1).map(x=>[x.noteIndex,x.grade,x.side]),[[10,'CRITICAL',null],[11,'GREAT','FAST']]);
});

test('short quick pop settles without horizontal displacement; alpha holds then fades',()=>{
 assert.ok(judgeFlight(.045).scale>1);assert.equal(judgeFlight(.12).scale,1);
 assert.equal(judgeFlight(.08).alpha,1);assert.ok(judgeFlight(.2).alpha<1);
 for(let i=1;i<38;i++){const a=judgeFlight((i-1)/100),b=judgeFlight(i/100);assert.ok(b.rise>=a.rise);assert.ok(b.alpha<=a.alpha);assert.equal(b.x,undefined);}
});

test('immediate Taiko mode starts at receipt, keeps outcome continuity, and does not wait on clock skew',()=>{
 const f=judgementFeed({immediate:true});
 const chart={events:[{noteIndex:1},{noteIndex:2},{noteIndex:3},{noteIndex:4,connected:true}]};
 const event=(sequence,noteIndex,timing,gameTime)=>({sequence,noteIndex,timing,gameTime});
 const send=(events,time,sequence=events.at(-1)?.sequence??0,extra={})=>f.accept(packet(events,{sequence,...extra}),{session:'s',time,chart});
 send([],0);assert.equal(f.gaugeRatio(chart),0);
 send([event(1,1,7,1.08)],1);assert.equal(f.active(1)[0].shownAt,1);
 send([event(1,1,7,1.08),event(2,2,14,1.21),event(3,3,4,1.24),event(4,4,7,1.25)],1.4);
 assert.equal(f.gaugeRatio(chart),1.75/3);assert.deepEqual([...f.confirmedHits],[1,3]);
 assert.equal(f.active(2.2).length,0);assert.equal(f.gaugeRatio(chart),1.75/3);
 send([event(7,2,7,2.9)],3,7);assert.equal(f.gaugeRatio(chart),null);
 const lastDrawnHits=f.confirmedHits;
 send([],0,0,{epoch:2});assert.equal(f.gaugeRatio(chart),0);assert.equal(f.confirmedHits.size,0);
 assert.deepEqual([...lastDrawnHits],[1,3]);
});

test('Taiko presents tails and unmatched judgements without confirming their chart markers',()=>{
 const feed=judgementFeed({immediate:true});
 const chart={events:[{noteIndex:10,type:'Star'},{noteIndex:11,type:'BreakSlide'},{noteIndex:12,type:'Tap'},{noteIndex:13,type:'Hold'}]};
 const event=(sequence,noteIndex,scoreType)=>({sequence,noteIndex,timing:7,scoreType,gameTime:sequence/10});
 const context={session:'s',chart};
 feed.accept(packet([],{sequence:0}),{...context,time:0});
 feed.accept(packet([event(1,10,2),event(2,11,3),event(3,999,0),event(4,13,1)],{sequence:4}),{...context,time:.4});
 assert.deepEqual(feed.active(.4).map(note=>note.noteIndex),[10,11,999,13]);
 assert.equal(feed.confirmedHits.size,0);
 assert.equal(feed.gaugeRatio(chart),1/3);
 feed.accept(packet([event(4,13,1),event(5,10,0),event(6,12,0)],{sequence:6}),{...context,time:.6});
 assert.deepEqual(feed.active(.6).map(note=>note.sequence),[1,2,3,4,5,6]);
 assert.deepEqual([...feed.confirmedHits],[10,12]);
 assert.equal(feed.gaugeRatio(chart),1);
});
