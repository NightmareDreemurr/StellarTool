import test from 'node:test';
import assert from 'node:assert/strict';
import {testChart,previewFrame,makeComboPreview} from '../web/test-chart-preview.mjs';
import {buildTaiko} from '../web/taiko.mjs';
import {buildScore,timeAtTick} from '../web/score.mjs';
import {timingChanges} from '../web/timing-changes.mjs';

test('synthetic preview chart exercises real score and Taiko models, with coherent timestamps',()=>{
  assert.ok(testChart.duration>=15&&testChart.duration<=20);
  assert.ok(testChart.events.every(e=>e.time===timeAtTick(testChart,e.tick)));
  assert.ok(testChart.events.every((e,i,a)=>e.noteIndex===i&&(!i||e.tick>=a[i-1].tick)));
  assert.deepEqual(timingChanges(testChart).map(e=>[e.bpm,e.meter]),[[1,false],[-1,true],[0,true]]);
  const notes=buildTaiko(testChart);
  assert.ok(notes.some(n=>n.each&&n.break));
  assert.ok(notes.some(n=>n.diamond&&n.firework));
  assert.ok(notes.some(n=>n.dashed&&n.break));
  assert.ok(notes.some(n=>n.slideHead));
  assert.ok(notes.some(n=>n.label==='16'));
  assert.ok(notes.some(n=>n.label==='24'));
  const score=buildScore(testChart);
  assert.ok(score.bars.some(b=>b.numerator===3&&b.denominator===4));
  assert.ok(score.tuplets.length>0);
});

test('preview loops with no prior-cycle judgement and emits every exact chord ID',()=>{
  for(const at of [0,NaN,testChart.duration]){const frame=previewFrame(at);assert.equal(frame.time,0);assert.equal(frame.gaugeRatio,0);assert.deepEqual(frame.judgements,[]);assert.equal(frame.hasHit(0),false);}
  const chord=testChart.events.filter(n=>n.tick===288);
  const frame=previewFrame(chord[0].time+.025);
  assert.ok(chord.every(n=>frame.judgements.some(j=>j.noteIndex===n.noteIndex)));
  assert.ok(frame.judgements.every(j=>j.gameTime<=frame.time&&frame.time-j.gameTime<.6));
  assert.deepEqual(previewFrame(testChart.duration+chord[0].time+.025).judgements,frame.judgements);
});

test('each manual combo preview arms gameplay, emits the native grade, and reveals the matching result',()=>{
  for(const [variant,flag] of Object.entries({FC:'Silver','FC+':'Gold',AP:'AllPerfect','AP+':'AllPerfectPlus'})){
    const frame=makeComboPreview(variant);
    assert.equal(frame(0).state,'playing');
    assert.equal(frame(0).comboCelebration,undefined);
    assert.equal(frame(500).comboCelebration,variant);
    assert.equal(frame(500).comboCelebrationTimeMs,150);
    assert(frame(500).time>frame(350).time);
    const lastHit=previewFrame(frame(500).time,{loop:false});
    assert(lastHit.judgements.some(note=>note.gameTime===testChart.noteEndTime));
    const tail=previewFrame(frame(2000).time,{loop:false});
    assert(tail.time>testChart.duration);
    assert.equal(tail.judgements.length,0);
    assert.equal(frame(7500).state,'preparing');
    assert.equal(frame(7500).comboCelebrationTimeMs,7000);
    assert.equal(frame(8100).state,'result');
    assert.equal(frame(8100).song.combo,flag);
    assert.equal(frame(8100).sessionId,frame(0).sessionId);
  }
  assert.equal(makeComboPreview('unrecognized'),null);
});

test('delayed deliberate misses, recent hit retention and cycle gauge remain independent',()=>{
  const miss=testChart.events[6];
  const before=previewFrame(miss.time+.1499);
  const after=previewFrame(miss.time+.1501);
  assert.ok(miss.time<4);
  assert.ok(!before.judgements.some(j=>j.noteIndex===miss.noteIndex));
  assert.equal(after.judgements.find(j=>j.noteIndex===miss.noteIndex)?.timing,14);
  assert.equal(before.gaugeRatio,after.gaugeRatio);
  assert.equal(after.hasHit(miss.noteIndex),false);assert.equal(after.hasHit(0),true);
  assert.ok(previewFrame(miss.time+.65).judgements.some(j=>j.noteIndex===miss.noteIndex));
  assert.ok(!previewFrame(miss.time+.751).judgements.some(j=>j.noteIndex===miss.noteIndex));
  const final=previewFrame(testChart.duration-.001).gaugeRatio;
  assert.ok(final>.8&&final<1);
  assert.equal(previewFrame(testChart.duration).gaugeRatio,0);
});
