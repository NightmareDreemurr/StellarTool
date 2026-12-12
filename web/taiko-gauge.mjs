// Taiko Web single-player silhouette and rainbow timing, redrawn for the overlay.
// Only the presentation follows Taiko Web; the value is StellarTool verdict credit.
import {noteFlightDuration} from './taiko-flight.mjs';

export const GAUGE_CLEAR=.8;
const SEGMENTS=50, FILL_TIME=.14, RAINBOW_FADE=.166, RAINBOW_CYCLE=.6;
const FINAL_JUDGEMENT_GRACE=.26, GAUGE_EXIT_TIME=.22;
const RAINBOW=['#ff5445','#ffad37','#fff153','#8bea70','#55edc9','#60b8ff','#a98aff','#ff70cd'];
const clamp=(value,lo,hi)=>Math.min(hi,Math.max(lo,value));
const unit=value=>clamp(value,0,1);
const smooth=p=>p*p*(3-2*p);
const mix=(a,b,t)=>a+(b-a)*t;

export function gaugeVisibility(time,noteEndTime,reducedMotion=false){
  if(!Number.isFinite(noteEndTime)||noteEndTime<0)return 1;
  const fadeStart=noteEndTime+FINAL_JUDGEMENT_GRACE+noteFlightDuration;
  if(time<fadeStart)return 1;
  return reducedMotion?0:1-smooth(unit((time-fadeStart)/GAUGE_EXIT_TIME));
}

export function gaugeCredit(grade){
  switch(grade){
    case 'CRITICAL':case 'PERFECT':return 1;
    case 'GREAT':return .75;
    case 'GOOD':return .5;
    default:return 0;
  }
}

export function gaugeGeometry({width=800,height=100,top=150}={}){
  const h=Math.max(0,Math.min(top,height*.34,64));
  const w=Math.min(width,Math.max(12,width*.67));
  const cap=Math.min(w*.15,h*1.12), trackWidth=w-cap, x=width-w;
  return {x,y:top-h,width:w,height:h,cap,trackWidth,clearX:x+trackWidth*GAUGE_CLEAR,
    targetX:width-cap*.53,targetY:top-h*.48};
}

// Visual easing only. Hidden/seek/reset frames start a fresh ramp; never retain a
// previous song's fill. The live judgement feed and authoritative ratio stay intact.
export function gaugeMotion(previous,ratio,time,epoch){
  const available=Number.isFinite(ratio);
  const target=available?unit(ratio):0;
  const rainbow=target>GAUGE_CLEAR?1:0;
  const reset=!previous||previous.epoch!==epoch||!available||!previous.available||time<previous.time||time-previous.time>.5;
  const level=reset?target:mix(previous.from,previous.target,smooth(unit((time-previous.since)/FILL_TIME)));
  const opacity=!available?0:reset?0:mix(previous.rainbowFrom,previous.rainbowTarget,smooth(unit((time-previous.rainbowSince)/RAINBOW_FADE)));
  const retarget=reset||target!==previous.target, recolor=reset||rainbow!==previous.rainbowTarget;
  return {
    available,epoch,time,level,opacity,target,from:retarget?level:previous.from,since:retarget?time:previous.since,
    rainbowTarget:rainbow,rainbowFrom:recolor?opacity:previous.rainbowFrom,rainbowSince:recolor?time:previous.rainbowSince,
    rainbowTime:reset||(rainbow&&!previous.rainbowTarget&&opacity===0)?time:previous.rainbowTime
  };
}

function silhouette(ctx,x,clearX,right,bottom,h,border,ramp){
  const low=bottom-.5*h, high=bottom-h;
  ctx.beginPath();
  ctx.moveTo(x, bottom-border);
  ctx.lineTo(x, low);
  ctx.lineTo(clearX-ramp,low);
  const bend=high+(low-high)*.5;
  ctx.bezierCurveTo(clearX-ramp*.36,low,clearX-ramp*.22,bend,clearX,bend);
  ctx.bezierCurveTo(clearX+ramp*.22,bend,clearX+ramp*.36,high,clearX+ramp,high);
  ctx.lineTo(right,high);
  ctx.lineTo(right,bottom-border);
  ctx.closePath();
}

function rainbowFill(ctx,x,top,w,elapsed){
  // Periodic gradient, smoothly sampled across an eight-phase / 600ms cycle.
  const phase=((elapsed%RAINBOW_CYCLE)+RAINBOW_CYCLE)%RAINBOW_CYCLE/RAINBOW_CYCLE;
  const span=w*.84,left=x-(1-phase)*span;
  const g=ctx.createLinearGradient(left,top,left+span*3,top);
  for(let i=0;i<=RAINBOW.length*3;i++)g.addColorStop(i/(RAINBOW.length*3),RAINBOW[i%RAINBOW.length]);
  return g;
}

export function drawTaikoGauge(ctx,g,{level=0,opacity=0,time=0,rainbowTime=0}={}){
  const {x,y,width:w,height:h,cap,clearX,targetX,targetY}=g;
  if(w<4||h<4)return;
  const edge=Math.min(2,h*.095,w*.035), bottom=y+h, right=x+w;
  const ramp=Math.min(h*.38,g.trackWidth*.12), ix=x+edge, iw=g.trackWidth-edge, filled=iw*unit(level);
  if(iw<=0)return;
  ctx.save();
  silhouette(ctx,x,clearX,right,bottom,h,0,ramp);
  ctx.fillStyle='#140d11';ctx.fill();
  ctx.save();
  const innerH=h-edge*1.6;
  silhouette(ctx,ix,clearX,right-edge,bottom-edge*.5,innerH,edge*.5,ramp);
  ctx.clip();
  ctx.fillStyle='#680000';ctx.fillRect(ix,y,iw,h);
  ctx.fillStyle='#684900';ctx.fillRect(clearX,y,right-clearX,h);

  if(filled>0){
    const red=Math.min(filled,clearX-ix);
    ctx.fillStyle='#ff3408';ctx.fillRect(ix,y,red,h);
    if(filled>red){ctx.fillStyle='#ffdc18';ctx.fillRect(ix+red,y,filled-red,h);}
    if(opacity>0){
      const alpha=ctx.globalAlpha;
      ctx.globalAlpha=alpha*opacity;
      ctx.fillStyle=rainbowFill(ctx,ix,y,iw,time-rainbowTime);
      ctx.fillRect(ix,y,filled,h);
      ctx.globalAlpha=alpha;
    }
    const sheen=ctx.createLinearGradient(0,y,0,bottom);
    sheen.addColorStop(0,'#ffffffa0');sheen.addColorStop(.32,'#ffffff48');
    sheen.addColorStop(.66,'#ffffff20');sheen.addColorStop(1,'#35100a45');
    ctx.fillStyle=sheen;ctx.fillRect(ix,y,filled,h);
  }
  // Keep fine cell divisions over the fill, without a special CLEAR marker.
  const pitch=iw/SEGMENTS;
  if(pitch>=2){
    ctx.fillStyle='#10040735';
    for(let i=1;i<SEGMENTS;i++)ctx.fillRect(ix+i*pitch-.5,y,Math.min(1.1,pitch*.16),h);
  }
  ctx.restore();
  if(h>=17&&w>=240){
    const labelSize=Math.round(h*.27), labelX=clearX+ramp*.75,labelY=y+h*.34;
    ctx.font=`900 ${labelSize}px MiSans,system-ui,sans-serif`;
    ctx.textAlign='left';ctx.textBaseline='middle';ctx.lineJoin='round';
    ctx.lineWidth=Math.min(3,h*.085);ctx.strokeStyle='#311d05';ctx.fillStyle='#fff5c8';
    ctx.strokeText('CLEAR',labelX,labelY,Math.max(1,right-cap-labelX-2));
    ctx.fillText('CLEAR',labelX,labelY,Math.max(1,right-cap-labelX-2));
  }
  if(h>=11&&cap>=10){
    const r=Math.min(h*.39,cap*.38);
    ctx.beginPath();ctx.arc(targetX,targetY,r,0,Math.PI*2);
    ctx.fillStyle=level>GAUGE_CLEAR?'#ffca46':'#a95b2c';ctx.fill();
    ctx.strokeStyle='#ffe0a2';ctx.lineWidth=edge*.78;ctx.stroke();
    ctx.font=`900 ${Math.max(7,Math.round(r*1.3))}px MiSans,system-ui,sans-serif`;
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#321b12';
    ctx.fillText('魂',targetX,targetY+r*.07);
  }
  ctx.restore();
}
