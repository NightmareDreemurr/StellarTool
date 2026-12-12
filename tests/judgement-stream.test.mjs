import test from 'node:test';import assert from 'node:assert/strict';
import {connectJudgementStream} from '../web/judgement-stream.mjs';
import {judgementFeed} from '../web/judgements.mjs';
const chart={events:[{noteIndex:1},{noteIndex:2}]};
const packet=(sequence,epoch=1,session='s',time=.1)=>({schemaVersion:1,source:'game-judgement',available:true,session,epoch,sequence,time,events:sequence?[{noteIndex:sequence,timing:7,sequence,gameTime:time}]:[]});
function harness(){
 let now=0,next=0;const timers=new Map(),sockets=[];
 const doc=new EventTarget();doc.hidden=false;
 class WS{
  constructor(url){this.url=url;sockets.push(this);}
  close(){this.closed=true;}
  deliver(p){this.onmessage({data:JSON.stringify(p)});}
 }
 const env={performance:{now:()=>now},document:doc,location:{href:'https://example.test/rhythm'},WebSocket:WS,
  setTimeout(fn,delay){timers.set(++next,{fn,delay});return next;},clearTimeout(id){timers.delete(id);}};
 const feed=judgementFeed({immediate:true}),stream=connectJudgementStream({feed,env});
 const status=(time=.1,extra={})=>({playing:true,session:'s',time,at:now,effectStartTime:0,chart,...extra});
 return {doc,sockets,feed,stream,status,timers,advance(ms){now+=ms;},timer(delay){const [id,x]=[...timers].find(([,x])=>x.delay===delay);timers.delete(id);x.fn();}};
}
test('a real committed verdict arrives before the next status poll; fallback shares deduplication',()=>{
 const {sockets,feed,stream,status,advance}=harness();const ws=sockets[0];
 assert.equal(ws.url,'wss://example.test/api/play-stream');
 stream.update(status(.02),packet(0));assert.equal(feed.gaugeRatio(chart),0);
 advance(30);ws.deliver(packet(1));
 assert.equal(feed.active(.05)[0].shownAt,.05);assert.equal(feed.gaugeRatio(chart),.5);
 stream.update(status(.11),packet(1));assert.equal(feed.active(.11).length,1);
 const second=packet(2,1,'s',.12);ws.onerror();assert.equal(ws.closed,true);
 stream.update(status(.12),second);assert.equal(feed.active(.12).length,2);assert.equal(feed.gaugeRatio(chart),1);
 stream.stop();
});
test('same-epoch snapshots restore unseen verdicts behind the fast packet counter',()=>{
 const {sockets,feed,stream,status}=harness();
 stream.update(status(.02),packet(0));
 sockets[0].deliver({...packet(3),events:packet(2).events});
 assert.deepEqual([...feed.confirmedHits],[2]);
 assert.equal(feed.gaugeRatio(chart),null);
 stream.update(status(.2),packet(1));
 assert.deepEqual([...feed.confirmedHits],[2,1]);
 assert.equal(feed.active(.2).find(event=>event.sequence===1).shownAt,.2);
 const full={...packet(3),events:[1,2,3].flatMap(sequence=>packet(sequence).events)};
 stream.update(status(.25),full);
 stream.update(status(.3),full);
 assert.deepEqual(feed.active(.3).map(event=>event.sequence),[2,1,3]);
 assert.equal(feed.gaugeRatio(chart),1);
 stream.stop();
});
test('a calibrated HOLD head confirms its marker once, while the release keeps a separate grade',()=>{
 const {feed,stream,status}=harness();
 const chart={events:[{noteIndex:1,type:'Hold'},{noteIndex:2,type:'Tap'}]};
 const context=time=>status(time,{chart});
 const head={sequence:1,noteIndex:1,phase:'hold-head',timing:6,gameTime:.1};
 const heads={schemaVersion:1,source:'game-calibrated-hit',available:true,state:'active',session:'s',attempt:1,
  events:[head,{...head,sequence:2,noteIndex:2}]};
 stream.update(context(.02),packet(0));
 stream.update(context(.11),packet(0),heads);
 assert.deepEqual([...feed.confirmedHits],[1]);
 assert.deepEqual(feed.active(.11).map(event=>event.phase),['hold-head']);
 assert.equal(feed.gaugeRatio(chart),0);
 const release={...packet(1,1,'s',.35),events:[{sequence:1,noteIndex:1,scoreType:1,timing:14,gameTime:.35}]};
 stream.update(context(.36),release,heads);
 stream.update(context(.39),release,heads);
 assert.deepEqual(feed.active(.39).map(event=>event.grade),['PERFECT','MISS']);
 assert.deepEqual([...feed.confirmedHits],[1]);
 stream.stop();
});
test('watchdog/reconnect, stale and mismatched packets cannot reset/lure a valid feed',()=>{
 const h=harness(),{sockets,feed,stream,status}=h;
 stream.update(status(.05),packet(0));
 sockets[0].deliver({...packet(1),ageMs:901});
 sockets[0].deliver(packet(1,999,'other'));
 sockets[0].deliver(packet(1,1,'s',8));
 assert.equal(feed.active(.05).length,0);
 h.timer(1800);assert.ok(sockets[0].closed);h.timer(3000);
 sockets[1].deliver(packet(1,1));assert.equal(feed.active(.05).length,1);
 stream.update(status(.05),packet(1,2));assert.equal(feed.active(.05).length,1);
 stream.update(status(.1),packet(2,1));assert.equal(feed.active(.1).length,1);
 h.doc.hidden=true;h.doc.dispatchEvent(new Event('visibilitychange'));assert.ok(sockets[1].closed);
 h.doc.hidden=false;h.doc.dispatchEvent(new Event('visibilitychange'));assert.equal(sockets.length,3);
 stream.stop();assert.equal(h.timers.size,0);
});
test('pause and seek never replay old verdicts; identical note ID may be judged after new epoch',()=>{
 const {sockets,feed,stream,status}=harness();const ws=sockets[0];
 stream.update(status(.02),packet(0));ws.deliver(packet(1));
 assert.equal(feed.active(.02).length,1);
 stream.update(status(.15,{paused:true}),packet(1));assert.equal(feed.active(.15).length,0);
 ws.deliver(packet(1));
 stream.update(status(.01,{effectStartTime:.01}),packet(1));assert.equal(feed.active(.01).length,0);
 ws.deliver(packet(1,2));assert.equal(feed.active(.01).length,0);
 stream.update(status(.01,{effectStartTime:.01}),packet(0,2));assert.equal(feed.active(.01).length,1);
 stream.stop();
});
test('a pushed packet arriving before chart readiness is admitted only for next matching chart',()=>{
 const {sockets,feed,stream,status}=harness();
 sockets[0].deliver(packet(1));
 assert.equal(feed.active(.05).length,0);
 stream.update(status(.05),packet(0));
 assert.equal(feed.active(.05).length,1);
 stream.stop();
});
test('next session can prebuffer during an old chart but never affect that chart',()=>{
 const {sockets,feed,stream,status}=harness();
 stream.update(status(.1),packet(0));
 sockets[0].deliver(packet(1,2,'next'));
 assert.equal(feed.active(.1).length,0);
 stream.update(status(.05,{session:'next'}),packet(0,2,'next'));
 assert.equal(feed.active(.05).length,1);
 stream.stop();
});
