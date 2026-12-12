import {gaugeCredit} from './taiko-gauge.mjs';
import {isTaikoChartNote} from './model.mjs';
// NoteScore.EScoreType.Slide is the completed path, including its tail judgement.
export function isSlideJudgement(event){return event.scoreType===2;}
// GameScoreList.SetResult uses the HOLD head's chart ID for the release grade.
// Only the separate, explicit head judgement can launch that marker.
export function canLaunchTaikoNote(event,note){
 return Boolean(note)&&!isSlideJudgement(event)&&(/hold$/i.test(note.type)===(event.phase==='hold-head'));
}
// Semantics of committed SDEZ NoteJudge.ETiming, not inferred from chart time.
export function judgeMeaning(timing){
 if(!Number.isInteger(timing)||timing<0||timing>14)return null;
 const grade=timing===0||timing===14?'MISS':timing===1||timing===13?'GOOD':
  timing>=2&&timing<=4||timing>=10&&timing<=12?'GREAT':
  timing===7?'CRITICAL':'PERFECT';
 return {grade,side:timing>=1&&timing<=6?'FAST':timing>=8&&timing<=13?'LATE':null};
}
export const judgeColors={CRITICAL:'#ffb621',PERFECT:'#f5c52b',GREAT:'#e889ed',GOOD:'#69bfef',MISS:'#8b91a6'};
// Taiko-inspired overlay pop, not an extracted animation: quick expansion,
// gentle settle and short vertical exit. Native TAP pair geometry stays rigid.
export const judgeMotionDuration=.38;
export function judgeFlight(age,height=100){
 if(!Number.isFinite(age)||age<0||age>=judgeMotionDuration)return null;
 const p=age/judgeMotionDuration,ease=1-(1-p)**3;
 const scale=age<.045?.92+.16*(1-(1-age/.045)**2):
  age<.12?1+.08*(1-(age-.045)/.075)**2:1;
 const fade=Math.max(0,(age-.09)/(judgeMotionDuration-.09));
 return {rise:height*.85*ease,alpha:(1-fade)**2,scale};
}
export function judgementFeed({immediate=false}={}){
 let key=null,sequence=0,highestSequence=0,events=[],cutoff=null,gaugeFromStart=false;
 let holdKey=null,holdSequence=0;
 const receivedAhead=new Set();
 const outcomes=new Map(),chartNotes=new WeakMap();
 let confirmedHits=new Set();
 let gaugeChart=null,gaugeTotal=0,gaugeNotes=0;
 function setGaugeChart(chart){
  if(chart===gaugeChart)return;
  gaugeChart=chart;gaugeTotal=0;gaugeNotes=0;
  if(!chart)return;
  if(!chartNotes.has(chart)){
   const notes=(chart.events||[]).filter(e=>isTaikoChartNote(e)&&Number.isSafeInteger(e.noteIndex)&&e.noteIndex>=0);
   chartNotes.set(chart,new Map(notes.map(note=>[note.noteIndex,note])));
  }
  const notes=chartNotes.get(chart);gaugeNotes=notes.size;
  for(const [id,timing] of outcomes)if(notes.has(id))gaugeTotal+=gaugeCredit(judgeMeaning(timing).grade);
 }
 function queueEffect(event,meaning,time){
  if(time-event.gameTime>(immediate ? .75 : .5))return;
  events.push({...event,...meaning,shownAt:immediate?time:undefined});
 }
 function expireEffects(time,cutoff){
  events=events.filter(e=>e.gameTime>cutoff&&time-(e.shownAt??e.gameTime)<(immediate ? .65 : .5)).slice(-128);
 }
 return {
  get confirmedHits(){return confirmedHits;},
  gaugeRatio(chart){setGaugeChart(chart);return gaugeFromStart&&sequence===highestSequence&&gaugeNotes?gaugeTotal/gaugeNotes:null;},
  clear(){
   key=null;sequence=highestSequence=0;events=[];cutoff=null;gaugeFromStart=false;
   holdKey=null;holdSequence=0;receivedAhead.clear();outcomes.clear();
   if(confirmedHits.size)confirmedHits=new Set();
   gaugeChart=null;gaugeTotal=gaugeNotes=0;
  },
  accept(packet,{session,time,effectStartTime=-Infinity,chart}={}){
   if(packet?.source!=='game-judgement'||packet.schemaVersion!==1||!packet.available||packet.session!==session||
      !Number.isFinite(time)||!Array.isArray(packet.events)||packet.events.length>128){this.clear();return;}
   const next=packet.session+':'+packet.epoch;
   if(key!==next||cutoff!==effectStartTime){
    const starting=key!==next&&(packet.events[0]?.sequence===1||(packet.sequence===0&&time<=.5));
    this.clear();key=next;cutoff=effectStartTime;gaugeFromStart=starting;
   }
   if(Number.isSafeInteger(packet.sequence))highestSequence=Math.max(highestSequence,packet.sequence);
   if(immediate)setGaugeChart(chart);
   const visibleNotes=immediate&&chart?chartNotes.get(chart):null;
   for(const event of packet.events){
    const meaning=judgeMeaning(event.timing);
    if(!Number.isSafeInteger(event.sequence)||event.sequence<=sequence||receivedAhead.has(event.sequence)||!Number.isSafeInteger(event.noteIndex)||
       event.noteIndex<0||!Number.isFinite(event.gameTime)||!meaning)continue;
    highestSequence=Math.max(highestSequence,event.sequence);
    receivedAhead.add(event.sequence);
    while(receivedAhead.delete(sequence+1))sequence++;
    if(event.gameTime<=effectStartTime||(!immediate&&event.gameTime-time>.05))continue;
    const note=visibleNotes?.get(event.noteIndex);
    if(note&&!isSlideJudgement(event)&&!outcomes.has(event.noteIndex)&&outcomes.size<65536){
     outcomes.set(event.noteIndex,event.timing);
     if(meaning.grade!=='MISS'&&canLaunchTaikoNote(event,note))confirmedHits.add(event.noteIndex);
     gaugeTotal+=gaugeCredit(meaning.grade);
    }
    queueEffect(event,meaning,time);
   }
   expireEffects(time,effectStartTime);
  },
  acceptHoldHeads(packet,{session,time,effectStartTime=-Infinity,chart}={}){
   if(!immediate||!chart||!Number.isFinite(time)||packet?.source!=='game-calibrated-hit'||packet.schemaVersion!==1||
      !packet.available||packet.state!=='active'||packet.session!==session||!Number.isSafeInteger(packet.attempt)||
      !Array.isArray(packet.events)||packet.events.length>512)return;
   const next=session+':'+packet.attempt;
   if(holdKey!==next){holdKey=next;holdSequence=0;}
   setGaugeChart(chart);
   const notes=chartNotes.get(chart);
   for(const {sequence,noteIndex,phase,timing,gameTime} of packet.events){
    if(!Number.isSafeInteger(sequence)||sequence<=holdSequence)continue;
    holdSequence=sequence;
    if(phase!=='hold-head'||!Number.isFinite(gameTime)||gameTime<=effectStartTime)continue;
    const meaning=judgeMeaning(timing);
    const event={sequence,noteIndex,phase,timing,gameTime};
    if(!meaning||meaning.grade==='MISS'||!canLaunchTaikoNote(event,notes.get(noteIndex)))continue;
    confirmedHits.add(noteIndex);
    queueEffect(event,meaning,time);
   }
   expireEffects(time,effectStartTime);
  },
  active(time,cutoff=-Infinity){
   expireEffects(time,cutoff);
   return immediate?events:events.filter(e=>time>=e.gameTime);
  },
 };
}
