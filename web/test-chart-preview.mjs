// Synthetic charts and result data run only in the settings preview.
import {judgeMeaning} from './judgements.mjs';
import {timeAtTick} from './score.mjs';
import {comboClipDuration} from './combo-motion.mjs';

const resolution=384,endTick=3720;
const bpms=[];
for(const [tick,bpm] of [[0,120],[768,160],[1536,112]]){
  const time=timeAtTick({resolution,bpms},tick);
  bpms.push(Object.freeze({tick,time,bpm}));
}
Object.freeze(bpms);
const at=tick=>timeAtTick({resolution,bpms},tick);
const meters=Object.freeze([[0,4,4],[1536,3,4],[2400,4,4]].map(([tick,numerator,denominator])=>
  Object.freeze({tick,time:at(tick),numerator,denominator})));
const pattern=[
  // 4/4 opening, a chord, alternating eighths, and BREAK.
  [96,0],[192,2],[240,6],[288,1,5],[384,3],[432,4],[480,2],[552,7],
  [576,4],[600,5],[624,6],[672,1],[720,3,7],[744,0],
  // Accelerate into 16ths and 24ths, ending in two chords.
  [768,0],[816,2],[864,5],[888,6],[912,7],[936,0],[960,1,5],
  [1008,0],[1024,2],[1040,4],[1056,6],[1104,1],[1152,6],
  [1200,7],[1224,5],[1248,2],[1280,0],[1312,5],[1344,3,7],[1440,2,6],
  // Slowdown and 3/4 at the same beat; return to 4/4 at a bar line.
  [1536,0],[1632,2],[1680,3],[1728,4,7],[1824,1],[1872,2],[1920,3],[1968,5,7],
  [2016,0],[2040,1],[2064,2],[2112,4],[2192,0],[2208,1],[2256,3],[2304,5,7],[2352,4],
  [2400,3,7],[2448,0],[2496,2],[2544,4],[2592,6],[2688,5],[2736,1],
  [2784,3],[2808,4],[2832,5],[2856,6],[2880,7],[2928,2,6],
  [2976,1],[3008,2],[3040,3],[3072,0],[3120,3],[3168,4,7],
  [3216,1],[3264,5],[3312,2],[3360,1,5],[3456,0,4],
];
const breaks=new Set([384,960,1440,1728,2400,2928,3456]);
const examples=new Map([
  [192,{type:'TouchTap'}], [432,{type:'ExTap'}], [768,{type:'TouchTap',touchEffect:'Eff1'}],
  [960,{type:'ExBreakTap'}], [1200,{type:'Star'}], [2112,{type:'TouchTap',touchEffect:'Eff1'}],
]);
const events=Object.freeze(pattern.flatMap(([tick,...lanes])=>lanes.map(lane=>({
  tick,time:at(tick),lane,type:'Tap',break:breaks.has(tick),each:lanes.length>1,...examples.get(tick),
}))).map((event,noteIndex)=>Object.freeze({...event,noteIndex})));
const duration=at(endTick);
export const testChart=Object.freeze({resolution,endTick,duration,musicDuration:duration,noteEndTime:events.at(-1).time,bpms,meters,events});

const hits=events.map(({noteIndex,time,break:isBreak})=>{
  const missed=!isBreak&&noteIndex%15===6;
  return Object.freeze({
    noteIndex,gameTime:time+(missed?.15:0),
    timing:missed?14:isBreak?7:[7,6,8,4,10,7,2,12][noteIndex%8],
  });
}).sort((a,b)=>a.gameTime-b.gameTime||a.noteIndex-b.noteIndex);
const weightedHitById=[];
for(const hit of hits)if(judgeMeaning(hit.timing).grade!=='MISS')weightedHitById[hit.noteIndex]=hit.gameTime;
const weight={CRITICAL:1,PERFECT:1,GREAT:.75,GOOD:.5,MISS:0};
const cumulative=[0];
for(const hit of hits)cumulative.push(cumulative.at(-1)+weight[judgeMeaning(hit.timing).grade]);
const empty=Object.freeze([]);
function through(time){
  let lo=0,hi=hits.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(hits[mid].gameTime<=time)lo=mid+1;
    else hi=mid;
  }
  return lo;
}

export function previewFrame(elapsedSeconds,{loop=true}={}){
  const elapsed=Number.isFinite(elapsedSeconds)?Math.max(0,elapsedSeconds):0;
  const time=loop?elapsed%duration:elapsed;
  const end=through(time),begin=through(time-.6);
  return {time,judgements:begin===end?empty:hits.slice(begin,end),gaugeRatio:cumulative[end]/events.length,hasHit:id=>weightedHitById[id]<=time};
}

export const previewComboFlags = Object.freeze({FC:'Silver','FC+':'Gold',AP:'AllPerfect','AP+':'AllPerfectPlus'});

export function makeComboPreview(variant,sessionId='local-combo-preview'){
  if (!Object.hasOwn(previewComboFlags,variant)) return null;
  const result = {id:0,title:'测试谱面',difficulty:3,trackNumber:1,isResult:true,combo:previewComboFlags[variant]};
  const base = {sessionId,chart:testChart,musicDuration:testChart.duration,demo:true};
  const leadIn = 350;
  const holdAfterClip = 650;
  return elapsedMs => {
    const effectTime = elapsedMs - leadIn;
    const playing = effectTime < comboClipDuration;
    const finished = effectTime >= comboClipDuration + holdAfterClip;
    const snapshot = {
      ...base,state:finished?'result':playing?'playing':'preparing',paused:!playing,
      time:testChart.noteEndTime + effectTime / 1000,song:finished?result:null,
    };
    if (effectTime >= 0) {
      snapshot.comboCelebration = variant;
      snapshot.comboCelebrationTimeMs = Math.min(effectTime,comboClipDuration);
    }
    return snapshot;
  };
}
