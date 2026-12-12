import assert from 'node:assert/strict';
import test from 'node:test';
import {settlementFlow} from '../web/taiko-settlement.mjs';
import {taikoGeometry} from '../web/taiko.mjs';
import {comboClipDuration,comboOutroStart,drawComboMotion,sampleComboCurve} from '../web/combo-motion.mjs';
import {comboLetterTracks} from '../web/combo-letter-tracks.mjs';

const play = {state:'playing',sessionId:'track-1'};
const result = {state:'result',sessionId:'track-1',song:{isResult:true,combo:'Silver'}};

test('gameplay holds through the bridge handoff and fades directly into the first ready result', () => {
  const flow = settlementFlow();
  assert.equal(flow.observe(play,0),null);
  assert.equal(flow.observe({...play,state:'preparing'},100),'hold');
  assert.equal(flow.observe({...play,state:'idle'},180),'hold');
  assert.equal(flow.observe({...play,state:'disconnected'},220),'hold');
  assert.equal(flow.observe({...play,state:'settling'},250),'hold');
  assert.equal(flow.observe({...result,song:null},420),'hold');
  assert.equal(flow.observe(result,550),'reveal');
  assert.equal(flow.observe(result,650),'result');
});

test('a fresh session can transition straight to result while repeated snapshots stay quiet', () => {
  const flow = settlementFlow();
  flow.observe(play,0);
  assert.equal(flow.observe(result,100),'reveal');
  flow.observe({...play,state:'select'},500);
  flow.observe(play,600);
  assert.equal(flow.observe(result,750),null);
  const next = {sessionId:'track-2'};
  flow.observe({...play,...next},850);
  assert.equal(flow.observe({...result,...next},1000),'reveal');
});

test('loading into a result, browsing photo results and disconnecting do not arm a celebration', () => {
  const flow = settlementFlow();
  assert.equal(flow.observe(result,0),null);
  flow.observe(play,100);
  assert.equal(flow.observe({...result,state:'photo'},200),null);
  assert.equal(flow.observe(result,300),null);
  flow.observe(play,400);
  flow.observe({state:'disconnected'},500);
  assert.equal(flow.observe(result,600),null);
  flow.observe(play,700);
  assert.equal(flow.observe({...result,sessionId:'unrelated'},800),null);
});

test('a long idle is not a handoff, and resuming the chart can arm a new exit', () => {
  const flow = settlementFlow();
  flow.observe(play,0);
  flow.observe({...play,state:'idle'},100);
  assert.equal(flow.observe({...play,state:'idle'},1200),null);
  assert.equal(flow.observe(result,1250),null);
  flow.observe(play,1500);
  assert.equal(flow.observe({...play,state:'preparing'},1650),'hold');
  flow.observe(play,1700);
  assert.equal(flow.observe(result,1880),'reveal');
});

test('an observed native award survives the temporary idle between play and the result', () => {
  const flow = settlementFlow();
  flow.observe({...play,comboCelebration:'FC'},0);
  const idle = {...play,state:'idle',comboCelebration:'FC'};
  assert.equal(flow.observe(idle,100),'hold');
  assert.equal(flow.observe(idle,1600),'hold');
  assert(flow.awaitingResult);
  assert.equal(flow.observe(result,1900),'reveal');
  assert.equal(flow.awaitingResult,false);
});

test('an unfinished handoff eventually releases the held chart', () => {
  const flow = settlementFlow();
  flow.observe(play,0);
  const pending = {...play,state:'preparing',comboCelebration:'FC'};
  assert.equal(flow.observe(pending,100),'hold');
  assert.equal(flow.observe(pending,7800),'hold');
  assert.equal(flow.observe(pending,12500),null);
  assert.equal(flow.observe(result,12600),null);
});

test('native clip moves separate letters and uses the authored plus start', () => {
  const leaf = (node,cell,plus) => {
    if (node.cell === cell && Boolean(node.plus) === plus) return node;
    for (const child of node.children ?? []) {
      const match = leaf(child,cell,plus);
      if (match) return match;
    }
  };
  for (const [family,count,firstX] of [['FC',9,-174],['AP',10,-123]]) {
    const {root,duration} = comboLetterTracks[family];
    assert.equal(duration,7);
    const first = leaf(root,0,false);
    const plus = leaf(root,count,true);
    assert.equal(sampleComboCurve(first.x,0),0);
    assert(Math.abs(sampleComboCurve(first.x,.2) - firstX)<.001);
    assert.equal(sampleComboCurve(plus.alpha,1.76),0);
    assert(sampleComboCurve(plus.alpha,1.8)>0);
    assert.equal(sampleComboCurve(plus.alpha,2),1);
    const star=leaf(root,12,true);
    assert.equal(sampleComboCurve(star.alpha,1.94),0);
    assert(sampleComboCurve(star.alpha,2)>0);
    assert.notEqual(sampleComboCurve(star.rotation,2.4),sampleComboCurve(star.rotation,2));
    assert(Math.abs(comboOutroStart(family)-(family==='FC'?5650:5516.667))<.01);
  }
});

test('all four medal bases match the judgement circle diameter and fly into the result badge', () => {
  const image = {naturalWidth:114,naturalHeight:114};
  const {judgeX,noteY,ringRadius} = taikoGeometry({},0,{width:840,height:100,judgePadding:60});
  const layout = {width:840,top:150,judgeX,judgeY:150+noteY,ringRadius,target:{x:810,y:190,width:35}};
  const letters = {name:'letters'};
  const medal = {naturalWidth:136,naturalHeight:118,name:'medal'};
  const badge = {...image,name:'badge'};
  const draws = [];
  const state = [];
  const ctx = {
    globalAlpha:1,x:0,y:0,sx:1,sy:1,
    save(){state.push([this.globalAlpha,this.x,this.y,this.sx,this.sy]);},
    restore(){[this.globalAlpha,this.x,this.y,this.sx,this.sy]=state.pop();},
    translate(x,y){this.x+=x*this.sx;this.y+=y*this.sy;},
    scale(x,y){this.sx*=x;this.sy*=y;},
    rotate(){},beginPath(){},rect(){},clip(){},ellipse(){},stroke(){},arc(){},fill(){},
    moveTo(){},lineTo(){},quadraticCurveTo(){},fillRect(){},
    createRadialGradient(){return {addColorStop(){}};},
    createLinearGradient(){return {addColorStop(){}};},
    drawImage(sprite,...coords) {
      draws.push({name:sprite.name,coords,x:this.x,y:this.y,sx:this.sx,sy:this.sy,opacity:this.globalAlpha});
    },
  };
  const rendered = (variant,time,flightTime=null,geometry={}) => {
    draws.length = 0;
    drawComboMotion(ctx,time,{...layout,...geometry,variant,letters,medal,badge,flightTime});
    return [...draws];
  };
  const letterCells = draw => draw.filter(d=>d.name==='letters')
    .map(d=>d.coords[1] / 184 * 6 + d.coords[0] / 184);
  for (const variant of ['FC','FC+','AP','AP+']) {
    const plusCell = variant.startsWith('FC') ? 9 : 10;
    assert(!letterCells(rendered(variant,1700)).includes(plusCell));
    assert.deepEqual(letterCells(rendered(variant,2200)).filter(cell=>cell>=12),variant.endsWith('+')?[12,13,14]:[]);
    const settled = rendered(variant,3000);
    assert.equal(letterCells(settled).includes(plusCell),variant.endsWith('+'));
    const left = settled.find(d=>d.name==='medal');
    const scale = 150 / 197;
    assert.deepEqual([left.x,left.y],[layout.judgeX,layout.judgeY]);
    const baseDiameter = draw => draw.coords[2] * 110 / medal.naturalWidth;
    assert(Math.abs(baseDiameter(left) - 2 * ringRadius) < .000001);
    for(const elapsed of [450,700,3000]){
      const initial = rendered(variant,elapsed).find(d=>d.name==='medal');
      assert(Math.abs(baseDiameter(initial) - 2 * ringRadius) < .000001);
    }
    const compact = taikoGeometry({},0,{width:320,height:72,judgePadding:60});
    const compactMedal = rendered(variant,3000,null,{
      width:320,top:108,ringRadius:compact.ringRadius,
    }).find(d=>d.name==='medal');
    assert(Math.abs(baseDiameter(compactMedal) - 2 * compact.ringRadius) < .000001);
    const firstLetter = settled.find(d=>d.name==='letters');
    const family = variant.slice(0,2);
    const clip = comboLetterTracks[family];
    const originalLetterScale = clip.scale * scale;
    assert(Math.abs(firstLetter.sx - 2 * originalLetterScale) < .000001);
    assert(Math.abs(firstLetter.sy - 2 * originalLetterScale) < .000001);
    if (variant.endsWith('+')) {
      const plainFirst = rendered(family,3000).find(d=>d.name==='letters');
      const offset = (clip.plusCenterX - clip.center[0]) * 2 * originalLetterScale;
      assert(Math.abs(firstLetter.x + offset - plainFirst.x) < .000001);
    }
    assert.deepEqual(rendered(variant,comboClipDuration).map(d=>d.name),['medal']);
    const swap = rendered(variant,comboClipDuration,110);
    assert.deepEqual(swap.map(d=>d.name),['medal','badge']);
    assert.equal(swap[0].x,swap[1].x);
    assert.equal(swap[0].y,swap[1].y);
    assert(Math.abs(baseDiameter(swap[0]) - 2 * ringRadius) < .000001);
    assert(swap.every(d=>d.opacity>0&&d.opacity<1));
    const flying = rendered(variant,comboClipDuration,525);
    assert.deepEqual(flying.map(d=>d.name),['badge']);
    assert(flying[0].x>700 && flying[0].x<layout.target.x);
    const progress = (flying[0].x - layout.judgeX) / (layout.target.x - layout.judgeX);
    const height = 4 * 53 * scale * progress * (1 - progress);
    assert(Math.abs(flying[0].y - (layout.judgeY - height)) < .000001);
    assert.deepEqual(rendered(variant,comboClipDuration,620),[]);
  }
});
