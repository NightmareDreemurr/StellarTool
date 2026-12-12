import {testChart,previewFrame,makeComboPreview,previewComboFlags} from './test-chart-preview.mjs';
import {timingTextCues,mixTimingColor,CORNER_TIMING_COLOR} from './timing-changes.mjs';
import {judgementFeed} from './judgements.mjs';
import {connectJudgementStream} from './judgement-stream.mjs';
import {practiceTimeline,practiceFrame,playbackRead} from './practice-timeline.mjs';
import {renderSongInfo} from './songinfo.mjs';
import {cornerMetronome} from './model.mjs';
import {renderTaiko} from './taiko.mjs';
import {taikoSettlement} from './taiko-settlement.mjs';
import {renderScore} from './score.mjs';
import {detectSweeps} from './sweep.mjs';
import {config,defaults,color,clock,beat,musicalPosition,noteValue,beatGrid,splashRoles,flashAmount,rhythmSlots,cornerTimeLine} from './model.mjs';
const app=document.querySelector('#app'),kind=location.pathname.includes('corner')?'corner':new URLSearchParams(location.search).get('mode')==='score'?'score':'taiko';let saved={},s={state:'disconnected',chart:{}},received=0,comboSampleAt=0,c,draft=null,idleSignature="",layoutSignature="",lastCorner=0,cachedChart=null,cachedSession=null,chartLoading=false;const playback=practiceTimeline(),judgeFeed=judgementFeed({immediate:kind==='taiko'});const admin=location.pathname==='/'||location.pathname==='/admin';
const testMode=!admin&&new URLSearchParams(location.search).get('preview')==='true';
const testStartedAt=testMode?performance.now():0;
const comboPreview=testMode&&kind==='taiko'?makeComboPreview(new URLSearchParams(location.search).get('celebration')):null;
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const verdictStream=!admin&&!testMode&&kind==='taiko'?connectJudgementStream({feed:judgeFeed}):null;
async function json(url,options){const r=await fetch(url,options);if(!r.ok)throw Error(await r.text());return r.json();}
document.fonts.ready.then(()=>{document.documentElement.dataset.fontStatus='ready';idleSignature='';});
function resolve(){c=config(kind,draft||saved[kind],location.search);}
if(admin){app.className='admin';app.innerHTML='<h1>Stellar Tool · 展示控制台</h1><p>实况显示来自游戏；测试谱面只在本页单独播放。</p><select id="kind"><option>taiko</option><option>score</option><option>corner</option><option>server</option></select><textarea aria-label="配置 JSON"></textarea><button id="save">保存配置</button><button id="reset">恢复默认</button><button id="copy">复制展示地址</button><p class="status"></p><div class="preview-tools"><button id="test-chart" type="button">播放测试谱面</button><button id="replay-chart" type="button" hidden>从头播放</button><span id="preview-label">实况预览</span></div><div class="preview"><iframe title="展示预览"></iframe></div>';const select=app.querySelector('select'),edit=app.querySelector('textarea'),status=app.querySelector('.status'),frame=app.querySelector('iframe');const previewHost=frame.parentElement,previewTools=app.querySelector('.preview-tools'),testButton=app.querySelector('#test-chart'),replayButton=app.querySelector('#replay-chart'),previewLabel=app.querySelector('#preview-label');let testing=false;let all={...defaults,server:{host:'127.0.0.1',managementPort:7856,displayPort:7857}};
const comboButtons=document.createElement('span');
comboButtons.setAttribute('role','group');
comboButtons.setAttribute('aria-label','手动触发 FC/AP');
comboButtons.append('直播触发');
for(const variant of Object.keys(previewComboFlags)){
 const button=document.createElement('button');
 button.type='button';
 button.textContent=variant;
 button.onclick=async()=>{
  button.disabled=true;
  try{
   await json('/api/taiko-celebration',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({variant})});
   if(testing&&select.value==='taiko'){testing=false;preview(true);}
   status.textContent=`已触发直播 ${variant}`;
  }catch(error){status.textContent=`触发失败。${error.message||'请确认打开的是配置页。'}`;}
  finally{button.disabled=false;}
 };
 comboButtons.append(button);
}
previewTools.append(comboButtons);
const url=()=>{const k=select.value,p=new URLSearchParams();const d=JSON.parse(edit.value);const entries=Object.entries(d);const order=k==='corner'?(d.order||['time','bpm','pos','metronome']):[];entries.sort((a,b)=>{const ai=order.indexOf(a[0]),bi=order.indexOf(b[0]);return (ai<0?999:ai)-(bi<0?999:bi);});for(const [key,value]of entries)if(typeof value!=='object'&&!(k==='corner'&&key==='textcolor'&&Object.keys(d.colors||{}).length))p.set(key,String(value).replace(/^#/,''));return `${location.protocol}//${location.hostname}:${all.server?.displayPort||7857}/${k==='corner'?'corner':'rhythm'}?${p}`;};const fields=document.createElement('div');edit.before(fields);function controls(){fields.replaceChildren();const d=JSON.parse(edit.value);for(const [key,value]of Object.entries(d)){if(typeof value==='object')continue;const label=document.createElement('label');label.style.display='inline-block';label.style.margin='8px';label.textContent=({showTiming:'在轨道上标注即将变化的 BPM / 拍号',showGauge:'显示右上角魂槽',bpmSize:'左侧 BPM 栏宽（px，0 = 自动）',judgePadding:'BPM 栏右缘到判定圈左缘（px）'}[key]||key)+' ';const input=document.createElement('input');input.type=typeof value==='boolean'?'checkbox':typeof value==='number'?'number':'text';if(input.type==='checkbox')input.checked=value;else input.value=value;if(key==='bpmSize'||key==='judgePadding'){input.min='0';input.max='4096';input.step='1';input.title=key==='bpmSize'?'留 0 自动选宽。':'留 0 让判定圈紧邻 BPM 栏。';}input.oninput=()=>{const n=JSON.parse(edit.value);n[key]=input.type==='checkbox'?input.checked:input.type==='number'?Number(input.value):input.value;edit.value=JSON.stringify(n,null,2);preview();};label.append(input);fields.append(label);}if(select.value==='corner'){const orderLabel=document.createElement('label');orderLabel.textContent='行序（逗号分隔） ';const orderInput=document.createElement('input');orderInput.value=(d.order||['time','bpm','pos','metronome']).join(',');orderInput.oninput=()=>{const n=JSON.parse(edit.value);n.order=orderInput.value.split(',').map(x=>x.trim());edit.value=JSON.stringify(n,null,2);preview();};orderLabel.append(orderInput);fields.append(orderLabel);for(const row of ['time','bpm','pos','metronome']){const label=document.createElement('label');label.textContent=row+' 行颜色 ';const input=document.createElement('input');input.value=d.colors?.[row]||'';input.placeholder='留空使用全局色';input.oninput=()=>{const n=JSON.parse(edit.value);n.colors={...(n.colors||{})};if(input.value.trim())n.colors[row]=input.value.trim();else delete n.colors[row];edit.value=JSON.stringify(n,null,2);preview();};label.append(input);fields.append(label);}}}function refresh(){edit.value=JSON.stringify(all[select.value]||{},null,2);controls();preview();}function preview(restart=false){
 const k=select.value,canPreview=k!=='server';
 previewHost.hidden=previewTools.hidden=!canPreview;
 comboButtons.hidden=k!=='taiko';
 if(!canPreview){frame.removeAttribute('src');status.textContent='地址及端口变更需重启服务。';return;}
 try{
  const d=JSON.parse(edit.value);config(k,d);
  const target=new URL(url());target.search='';if(k==='score')target.searchParams.set('mode','score');if(testing)target.searchParams.set('preview','true');
  const update=()=>frame.contentWindow.postMessage({type:'stellar-preview',kind:k,config:d},target.origin);
  frame.onload=update;
  if(frame.src!==target.href||restart)frame.src=target.href;
  else update();
  testButton.textContent=testing?'停止测试，返回实况':'播放测试谱面';
  replayButton.hidden=!testing;
  previewLabel.textContent=testing?'测试谱面 · 无音频 · 循环播放':'实况预览';
  status.textContent='预览使用展示页同一渲染器';
 }catch(e){status.textContent=e.message;}
}
testButton.onclick=()=>{testing=!testing;preview(true);};
replayButton.onclick=()=>preview(true);
select.onchange=refresh;
edit.oninput=()=>preview();app.querySelector('#save').onclick=async()=>{try{all[select.value]=JSON.parse(edit.value);const result=await json('/api/config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(all)});all=result.config;status.textContent='已保存；服务端口变更需重启';}catch(e){status.textContent=e.message;}};app.querySelector('#reset').onclick=async()=>{const result=await json('/api/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});all=result.config;refresh();};app.querySelector('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(url());status.textContent='展示地址已复制';}catch(e){status.textContent=url();}};json('/api/config').then(x=>{all={...x,taiko:{...defaults.taiko,...x.taiko}};refresh();}).catch(e=>{status.textContent=e.message;refresh();});
}else{app.innerHTML='<div class="status"></div><section></section><canvas class="rhythm-play" hidden></canvas>';
const status=app.querySelector('.status'),section=app.querySelector('section'),canvas=app.querySelector('canvas'),ctx=canvas.getContext('2d');
const settlement=taikoSettlement(app,section,canvas);
let comboPreviewStartedAt, broadcastPreview, lastCelebrationId, lastTaikoFrame;
const stateUrl=kind==='taiko'?'/api/state?light=1&celebration=1&judgement=1':'/api/state?light=1';
resolve();window.addEventListener('message',event=>{const expected=location.protocol+'//'+location.hostname+':'+(saved.server?.managementPort||7856);if(event.source!==parent||event.origin!==expected||event.data?.type!=='stellar-preview'||event.data.kind!==kind)return;try{config(kind,event.data.config);draft=event.data.config;resolve();}catch(error){status.textContent=error.message;}});async function poll(){try{const requestAt=performance.now();s=await playbackRead(signal=>json(stateUrl,{signal}));comboSampleAt=(requestAt+performance.now())/2;if(s.chartReady&&!s.chart&&s.sessionId!==cachedSession){chartLoading=true;try{s.chart=await playbackRead(signal=>json('/api/chart?session='+encodeURIComponent(s.sessionId),{signal}));}catch{/* Keep authoritative play state; retry chart on later poll. */}}if(s.state==='playing'&&!s.paused)s.time=Number(s.time||0)+Math.min(1000,Math.max(0,Number(s.ageMs||0)))/1000+(performance.now()-requestAt)/2000;if(s.sessionId&&s.sessionId===cachedSession&&cachedChart)s.chart=cachedChart;else if(s.chart?.events){try{const roles=new Map(detectSweeps(s.chart.events.map(e=>({...e,timeMs:e.time*1000,type:/touch/i.test(e.type)?'touch':e.type}))).map(r=>[r.tick,r]));const splashes=splashRoles(s.chart.events,[...roles.values()]);s.chart.events=s.chart.events.map(e=>({...e,splash:splashes.get(e.tick)||0,size:(roles.get(e.tick)?.role==='tail'&&splashes.get(e.tick)!==1)||splashes.get(e.tick)===2?'tail':'full'}));s.chart.slots=rhythmSlots(s.chart.events);cachedSession=s.sessionId;cachedChart=s.chart;}catch(e){status.textContent='扫键数据无法确认：'+e.message;}}chartLoading=false;received=performance.now();playback.accept(s,received);if(verdictStream)verdictStream.update({playing:s.state==='playing'&&!chartLoading,paused:s.paused,session:s.sessionId,time:s.time,at:received,effectStartTime:playback.effectStartTime,chart:s.chart},s.judgements,s.hitOffsets);else judgeFeed.accept(s.judgements,{session:s.sessionId,time:s.time,effectStartTime:playback.effectStartTime,chart:s.chart});status.textContent=s.demo?'演示数据':s.state==='disconnected'?'游戏未连接':'';}catch{chartLoading=false;status.textContent='连接断开，时间已冻结';s={state:'disconnected',chart:{}};playback.accept(s,performance.now());verdictStream?.update(null);judgeFeed.clear();}setTimeout(poll,document.hidden?500:100);}
if(testMode){s={state:'playing',time:0,sessionId:'local-test-chart',chart:testChart,musicDuration:testChart.duration,paused:false,demo:true};status.textContent='';}
else poll();
async function configs(){try{saved=await json('/api/config');resolve();}catch(e){if(!testMode)status.textContent=e.message;}if(!testMode)setTimeout(configs,5000);}configs();
function text(v,tag='div'){const e=document.createElement(tag);e.textContent=v??'—';return e;}
function draw(){
 requestAnimationFrame(draw);
 if(!c)return;
 const now=performance.now();
 const command=s.manualCelebration;
 if(command&&command.id!==lastCelebrationId){
  lastCelebrationId=command.id;
  const renderPreview=makeComboPreview(command.variant,'broadcast-'+command.id);
  if(renderPreview){
   broadcastPreview={renderPreview,startedAt:comboSampleAt-command.elapsedMs,durationMs:command.durationMs};
   settlement.reset();
  }
 }
 if(broadcastPreview&&now-broadcastPreview.startedAt>=broadcastPreview.durationMs){
  broadcastPreview=null;
  settlement.reset();
 }
 const preview=comboPreview??broadcastPreview?.renderPreview;
 const previewStart=comboPreview?(comboPreviewStartedAt??=now):broadcastPreview?.startedAt;
 const snapshot=preview?preview(now-previewStart):s;
 const frame=practiceFrame(snapshot,{chartLoading:!preview&&chartLoading,reset:playback.consumeReset()});
 const sample=testMode||preview?previewFrame(preview?snapshot.time:(now-testStartedAt)/1000,{loop:!preview}):null,t=sample?sample.time:clock(snapshot,received,now),chart=snapshot.chart||{},b=beat(chart,t),effectStartTime=sample?-Infinity:playback.effectStartTime;if(kind==='corner'){status.hidden=true;canvas.hidden=true;if(frame.corner==='hide'){if(!section.hidden){section.replaceChildren();section.hidden=true;section.style.display='none';}lastCorner=0;return;}if(frame.corner==='hold')return;section.hidden=false;if(performance.now()-lastCorner<50)return;lastCorner=performance.now();canvas.hidden=true;section.className='corner';section.style.cssText=`${c.anchor.includes('right')?'right:0;text-align:right':'left:0'};${c.anchor.includes('bottom')?'bottom:0':'top:0'};background:${color(c.bgcolor)}`;section.replaceChildren();for(const key of c.order){const v=key==='time'?cornerTimeLine(t,Object.prototype.hasOwnProperty.call(snapshot,'musicDuration')?snapshot:chart):key==='bpm'?`${b.bpm} ${b.numerator}/${b.denominator}`:key==='pos'?`${musicalPosition(chart,t).bar}:${musicalPosition(chart,t).beat}`:c.metronome==='point'?'●':c.metronome==='bar'?'┃':'■';const row=text(v);row.style.color=color(c.uniform?c.textcolor:(c.colors?.[key]||c[key+'color']||c.textcolor));if(key==='bpm'){const cues=timingTextCues(chart,t,effectStartTime),normal=color(c.uniform?c.textcolor:(c.colors?.[key]||c[key+'color']||c.textcolor));const bpm=text(String(b.bpm),'span'),meter=text(`${b.numerator}/${b.denominator}`,'span');bpm.style.color=mixTimingColor(normal,CORNER_TIMING_COLOR,cues.bpm);meter.style.color=mixTimingColor(normal,CORNER_TIMING_COLOR,cues.meter);row.replaceChildren(bpm,' ',meter);}if(key==='metronome'){const {count,current}=cornerMetronome(chart,t);row.className='corner-metronome';row.dataset.shape=c.metronome;row.setAttribute('aria-label',`第 ${current} 拍，共 ${count} 拍`);row.replaceChildren();for(let i=1;i<=count;i++){const mark=text(v);mark.className='corner-beat'+(i===1?' first':'')+(i===current?' active':'');mark.setAttribute('aria-hidden','true');row.append(mark);}}section.append(row);}return;}
const taiko=c.mode==='taiko';
const up=taiko?Math.ceil(c.height*1.5):0,w=c.width,h=c.height+up,dpr=devicePixelRatio||1;
const taikoLayout={width:w,height:c.height,top:up,bpmSize:c.bpmSize,judgePadding:c.judgePadding};
const layoutKey=[c.width,c.height,c.mode,c.bgcolor,snapshot.state].join(':');
if(layoutKey!==layoutSignature){
 layoutSignature=layoutKey;
 const background=color(c.bgcolor);
 app.classList.toggle('taiko-overlay',taiko);
 app.style.cssText=`position:relative;width:${w}px;height:${h}px;--panel-height:${c.height}px`;
 if(taiko){
  // One background for both layers so translucent OBS sources do not darken during the crossfade.
  app.style.background=`linear-gradient(transparent ${up}px,${background} ${up}px)`;
 }else{
  settlement.reset();
 }
 section.style.top=up+'px';
 section.style.height=c.height+'px';
 section.style.background=taiko?'transparent':background;
 section.style.display=snapshot.state==='playing'?'none':'';
}
if(snapshot.state!=='playing'){
 const sig=JSON.stringify([snapshot.state,snapshot.song,snapshot.category,c]);
 if(sig!==idleSignature){
  idleSignature=sig;
  section.style.width=w+'px';
  renderSongInfo(section,snapshot,preview?'songinfo':c.idle,new URLSearchParams(location.search).get('categoryStyle'));
 }
}
if(taiko){
 // FC/AP is part of the live overlay and follows the game clock.
 const motionEnabled=!testMode||comboPreview!==null;
 settlement.update(snapshot,now,taikoLayout,motionEnabled,preview?now:comboSampleAt);
}else canvas.hidden=snapshot.state!=='playing';
const playing=snapshot.state==='playing';
const finishingTrack=taiko&&!canvas.hidden&&lastTaikoFrame&&lastTaikoFrame.sessionId===snapshot.sessionId&&
  (!playing||(snapshot.paused&&snapshot.comboCelebration));
if(!playing&&!finishingTrack){
 lastTaikoFrame=null;
 return;
}
if(playing){
 idleSignature='';
 if(section.firstChild)section.replaceChildren();
}
if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
 canvas.width=Math.round(w*dpr);
 canvas.height=Math.round(h*dpr);
 canvas.style.width=w+'px';
 canvas.style.height=h+'px';
}
ctx.setTransform(dpr,0,0,dpr,0,0);
ctx.clearRect(0,0,w,h);
if(!taiko){
 ctx.fillStyle=color(c.bgcolor);
 ctx.fillRect(0,up,w,c.height);
}
if(frame.rhythm==='backdrop'&&!finishingTrack)return;
if(taiko){
 if(!finishingTrack){
  lastTaikoFrame={sessionId:snapshot.sessionId,chart,time:t,at:now,
    gaugeRatio:sample?sample.gaugeRatio:c.showGauge?judgeFeed.gaugeRatio(chart):null,
    confirmedHits:sample?sample.hasHit:judgeFeed.confirmedHits,
    judgements:sample?sample.judgements:judgeFeed.active(t,effectStartTime),
    effectStartTime,effectsEnabled:!snapshot.paused};
 }
 // During the result handoff, finish the chart and its recorded hit effects on the visual clock.
 const time=finishingTrack?lastTaikoFrame.time+Math.max(0,(now-lastTaikoFrame.at)/1000):t;
 const {gaugeRatio,confirmedHits,judgements,effectsEnabled}=lastTaikoFrame;
 renderTaiko(ctx,lastTaikoFrame.chart,time,{...taikoLayout,showTiming:c.showTiming,
   showGauge:c.showGauge,reducedMotion:reducedMotion.matches,
   linecolor:color(c.linecolor),bpmcolor:color(c.bpmcolor),barcolor:color(c.barcolor),bgcolor:color(c.bgcolor),
   gaugeRatio,confirmedHits,judgements,effectsEnabled,effectStartTime:lastTaikoFrame.effectStartTime});
 return;
}
ctx.strokeStyle=color(c.linecolor);ctx.fillStyle=color(c.linecolor);const y=up+c.height*.45,j=70;ctx.beginPath();ctx.moveTo(j,up);ctx.lineTo(j,h);ctx.stroke();ctx.font='14px MiSans, sans-serif';ctx.fillStyle=color(c.bpmcolor);const lastBpm=(chart.bpms||[]).filter(x=>x.time<=t).at(-1);const flash=lastBpm?flashAmount(t-lastBpm.time):0;if(flash){ctx.save();ctx.globalAlpha=flash*.55;ctx.fillRect(0,up,j,c.height);ctx.restore();}ctx.fillText(String(b.bpm),5,up+16);ctx.fillStyle=color(c.barcolor);ctx.fillText(`${b.numerator}/${b.denominator}`,5,up+34);for(const p of beatGrid(chart,Math.max(0,t),t+w/180)){const gx=j+(p.time-t)*180;ctx.globalAlpha=p.beat===1?.7:.2;ctx.strokeStyle=color(c.linecolor);ctx.beginPath();ctx.moveTo(gx,up+35);ctx.lineTo(gx,h);ctx.stroke();ctx.globalAlpha=1;if(p.beat===1){ctx.fillStyle=color(c.linecolor);ctx.fillText(String(p.bar),gx+2,h-4);}}for(const change of [...(chart.bpms||[]),...(chart.meters||[])]){const cx=j+(change.time-t)*180;if(cx<j||cx>w)continue;ctx.fillStyle=color(change.bpm?c.bpmcolor:c.barcolor);ctx.fillText(change.bpm?String(change.bpm):`${change.numerator}/${change.denominator}`,cx,up+16);}renderScore(ctx,chart,t,{width:w,height:c.height,top:up,judgeX:j,linecolor:color(c.linecolor)});}
draw();}
