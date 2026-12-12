import {comboLetterTracks} from './combo-letter-tracks.mjs';

export const comboClipDuration = Math.max(...Object.values(comboLetterTracks).map(clip => clip.duration * 1000));
export const comboFlightDuration = 600;
export const comboOutroStart = variant => comboLetterTracks[variant.slice(0,2)].outroStart * 1000;
const letterCell = 184;
const letterColumns = 6;
// All four 136 × 118 sprites contain the same centered, 110 px circular base.
const medalBaseDiameter = 110;

// Keep the medal, pulse and particles from the original two-column preview.
const stageThemes = {
  FC: {impact: 320, exit: 1200,
       rgb: '160,255,86', bright: '#e9ffb3', shades: ['#a9f443', '#e9ffb3', '#56eda6']},
  AP: {impact: 440, exit: 1500,
       rgb: '255,190,83', bright: '#fff4cf', shades: ['#ffbc45', '#fff3bd', '#ff8073']},
};
const tau = Math.PI * 2;
const clamp = x => Math.min(1, Math.max(0, x));
const section = (time, from, to) => clamp((time - from) / (to - from));
const easeOut = p => 1 - (1 - p) ** 3;
const easeInOut = p => p * p * (3 - 2 * p);
const mix = (start, end, p) => start + (end - start) * p;
const fade = (time, last, span) => 1 - section(time, last - span, last);
const sample = seed => {
  const value = Math.sin(seed * 19.19 + 1.28) * 53812.721;
  return value - Math.floor(value);
};
function point(ctx, x, y, size, color, alpha, diamond = false) {
  if (alpha <= 0 || size <= 0) return;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  if (diamond) {
    ctx.moveTo(x, y - size * 1.6);
    ctx.quadraticCurveTo(x + size * .13, y - size * .15, x + size, y);
    ctx.quadraticCurveTo(x + size * .13, y + size * .15, x, y + size * 1.6);
    ctx.quadraticCurveTo(x - size * .13, y + size * .15, x - size, y);
    ctx.quadraticCurveTo(x - size * .13, y - size * .15, x, y - size * 1.6);
  } else {
    ctx.arc(x, y, size, 0, tau);
  }
  ctx.fill();
  ctx.globalAlpha = 1;
}

function arc(ctx, x, y, rx, ry, rotation, start, sweep, width, color) {
  if (sweep <= 0) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, start, start + sweep);
  ctx.stroke();
}

function glow(ctx, x, y, radius, rgb, opacity) {
  if (opacity <= 0) return;
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, 'rgba(' + rgb + ',' + opacity + ')');
  light.addColorStop(.35, 'rgba(' + rgb + ',' + opacity * .44 + ')');
  light.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function sprite(ctx, img, x, y, width, opacity = 1, rotation = 0) {
  if (opacity <= 0) return;
  const height = width * img.naturalHeight / img.naturalWidth;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.globalAlpha = opacity;
  ctx.drawImage(img, -width / 2, -height / 2, width, height);
  ctx.restore();
}

function drawFC(ctx, x, y, t, theme) {
  const hold = fade(t, theme.exit + 150, 410);
  const shock = section(t, theme.impact, 890);
  glow(ctx, x, y, 130, theme.rgb, .18 * hold * easeOut(section(t, 0, 430)));
  for (let i = 0; i < 8; i++) {
    const angle = -Math.PI / 2 + (i + .5) * tau / 8;
    const charge = easeOut(section(t, 25 + i * 34, 99 + i * 34));
    const flare = charge * (1 - .55 * shock);
    arc(ctx, x, y, 59, 59, 0, angle - .29, .58, 1, 'rgba(170,216,157,' + .20 * hold + ')');
    arc(ctx, x, y, 59, 59, 0, angle - .29, .58 * charge, 2.6,
        'rgba(' + theme.rgb + ',' + hold * flare + ')');
    arc(ctx, x, y, 68, 68, 0, angle - .035, .07, 1.4,
        'rgba(' + theme.rgb + ',' + hold * (.24 + .46 * flare) + ')');
    point(ctx, x + 59 * Math.cos(angle), y + 59 * Math.sin(angle), 2.25,
          theme.bright, hold * flare);
  }
  if (t >= theme.impact) {
    const r = 59 + easeOut(shock) * 52;
    arc(ctx, x, y, r, r, 0, 0, tau, 1.5, 'rgba(' + theme.rgb + ',' + .62 * (1 - shock) ** 2 + ')');
  }
}

function drawAP(ctx, x, y, t, theme) {
  const post = section(t, theme.impact, 1050);
  const hold = fade(t, theme.exit + 200, 510);
  const warm = .22 * easeOut(section(t, 40, 530)) * hold;
  glow(ctx, x, y, 142, theme.rgb, warm + .38 * post * fade(t, 810, 360));
  for (let i = 0; i < 8; i++) {
    const start = i * 19;
    const end = theme.impact - 27 + (i % 3) * 12;
    if (t < start || t > end) continue;
    const p = section(t, start, end);
    const angle = tau * i / 8 + .2 + p * (i % 2 ? .49 : -.48);
    const r = mix(112 + sample(i + 5) * 36, 14, easeInOut(p));
    const opacity = Math.sin(Math.PI * p) ** .65;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r * .70;
    const tx = px + Math.cos(angle - .18) * (14 + p * 19);
    const ty = py + Math.sin(angle - .18) * (14 + p * 19) * .70;
    const tail = ctx.createLinearGradient(px, py, tx, ty);
    tail.addColorStop(0, 'rgba(' + theme.rgb + ',' + opacity * .73 + ')');
    tail.addColorStop(1, 'rgba(' + theme.rgb + ',0)');
    ctx.strokeStyle = tail;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    point(ctx, px, py, 4 + p * 2, theme.shades[i % 3], opacity, true);
  }
  if (t < theme.impact) return;
  const r = mix(23, 89, easeOut(post));
  arc(ctx, x, y, r, r * .73, -.31, -.9 + post * 1.2, tau * .75, 1.7,
      'rgba(' + theme.rgb + ',' + .85 * (1 - post) + ')');
  arc(ctx, x, y, r + 12, r * .78 + 9, .29, 2.2 + post, tau * .7, 1,
      'rgba(255,126,112,' + .58 * (1 - post) + ')');
  const track = fade(t, theme.exit + 55, 420) * section(t, 500, 950);
  arc(ctx, x, y, 65, 65, 0, -.8, 2.1, 1, 'rgba(' + theme.rgb + ',' + track * .42 + ')');
  arc(ctx, x, y, 65, 65, 0, 2.34, 2.1, 1, 'rgba(' + theme.rgb + ',' + track * .42 + ')');
  for (const [dx, dy, size] of [[56, -35, 5.2], [-55, 40, 4.2], [62, 44, 3]]) {
    point(ctx, x + dx, y + dy, size, theme.bright, track, true);
  }
}

function drawBurst(ctx, x, y, t, theme, mode) {
  const count = mode === 'AP' ? 30 : 18;
  for (let i = 0; i < count; i++) {
    const onset = theme.impact + sample(i + 71) * 135;
    const p = section(t, onset, onset + 260 + sample(i + 13) * 450);
    if (p <= 0 || p >= 1) continue;
    const angle = i / count * tau + sample(i + 4) * .48;
    const r = 27 + (46 + sample(i + 3) * 86) * easeOut(p);
    point(ctx, x + Math.cos(angle) * r, y + Math.sin(angle) * r * .74 + p * p * 7,
          (1.2 + sample(i + 29) * 3.6) * (1 - p * .52),
          theme.shades[i % 3], Math.min(1, p * 8) * (1 - p) ** 1.15,
          mode === 'AP' || i % 5 === 0);
  }
}


// Each Unity streamed key contains a cubic polynomial relative to its own time.
export function sampleComboCurve(curve, seconds) {
  if (typeof curve === 'number') return curve;
  const time = Math.min(seconds,curve.at(-1)[0]);
  const [start,a,b,c,value] = curve.findLast(key => key[0] <= time) ?? curve[0];
  const delta = Math.max(0,time - start);
  return ((a * delta + b) * delta + c) * delta + value;
}

function drawLetterNode(ctx, node, letters, seconds, plus) {
  if (node.plus && !plus) return;
  const opacity = clamp(sampleComboCurve(node.alpha,seconds));
  if (opacity <= 0) return;
  ctx.save();
  ctx.translate(sampleComboCurve(node.x,seconds),-sampleComboCurve(node.y,seconds));
  if (node.rotation != null) ctx.rotate(-sampleComboCurve(node.rotation,seconds) * Math.PI / 180);
  ctx.scale(sampleComboCurve(node.sx,seconds),sampleComboCurve(node.sy,seconds));
  ctx.globalAlpha *= opacity;
  if (node.cell != null) {
    const column = node.cell % letterColumns;
    const row = Math.floor(node.cell / letterColumns);
    ctx.drawImage(letters,column * letterCell,row * letterCell,letterCell,letterCell,
      -letterCell / 2,-letterCell / 2,letterCell,letterCell);
  }
  for (const child of node.children ?? []) drawLetterNode(ctx,child,letters,seconds,plus);
  ctx.restore();
}

function drawNativeTitle(ctx, time, family, plus, letters, opacity, halfWidth) {
  if (opacity <= 0) return;
  const clip = comboLetterTracks[family];
  const [left,right] = clip.xBounds;
  const centerX = plus ? (clip.plusCenterX ?? clip.center[0]) : clip.center[0];
  const offset = (centerX - clip.center[0]) * clip.scale;
  const size = Math.min(2,Math.max(1,halfWidth - 8) / Math.max(offset - left,right - offset));
  ctx.save();
  ctx.translate(0,1);
  ctx.scale(clip.scale * size,clip.scale * size);
  ctx.translate(-centerX,-clip.center[1]);
  ctx.globalAlpha *= opacity;
  drawLetterNode(ctx,clip.root,letters,Math.min(time / 1000,clip.duration),plus);
  ctx.restore();
}

export function drawComboMotion(ctx, time, {variant,width,top,judgeX,judgeY,ringRadius,letters,medal,badge,target,flightTime}) {
  if (flightTime != null && flightTime >= comboFlightDuration) return;
  const family = variant.slice(0,2);
  const theme = stageThemes[family];
  const scale = Math.min(1.16,width / 360,top / 197);
  const medalX = judgeX ?? (width / 2 - 94 * scale);
  const medalY = judgeY ?? (top / 2 + scale);
  const airborne = flightTime != null && target;
  const stageTime = Math.min(time,theme.exit) + (airborne ? flightTime : 0);
  const titleOpacity = airborne ? 1 - easeInOut(section(flightTime,0,185)) : 1;

  ctx.save();
  ctx.translate(medalX,medalY);
  ctx.scale(scale,scale);
  if (family === 'FC') drawFC(ctx,0,0,stageTime,theme);
  else drawAP(ctx,0,0,stageTime,theme);
  drawBurst(ctx,0,0,stageTime,theme,family);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(0,0,width,top);
  ctx.clip();
  ctx.translate(width / 2,top / 2);
  ctx.scale(scale,scale);
  drawNativeTitle(ctx,time,family,variant.endsWith('+'),letters,titleOpacity,width / (2 * scale));
  ctx.restore();

  if (!airborne && time < theme.impact - 28) return;
  const entry = airborne ? 1 : section(time,theme.impact - 28,theme.impact + 126);
  const angle = mix(family === 'AP' ? -.21 : .11,0,easeOut(entry));
  // Older callers supply the upper reserve height, which is 1.5 × the note band container.
  const diameter = 2 * (ringRadius ?? Math.min(top / 6, Math.max(1, (width - 8) / 2)));
  // Scale the circular base; the sprite also includes transparent margins and the plus glyph.
  const medalScale = medal.naturalWidth / medalBaseDiameter;
  if (!airborne) {
    sprite(ctx,medal,medalX,medalY,diameter * medalScale,easeOut(entry),angle);
    return;
  }

  const trip = easeInOut(section(flightTime,120,comboFlightDuration));
  const swap = easeInOut(section(flightTime,30,205));
  const badgeX = mix(medalX,target.x,trip);
  const lift = 53 * scale;
  const flightY = progress => mix(medalY,target.y,progress) - 4 * lift * progress * (1 - progress);
  const badgeY = flightY(trip);
  const size = mix(diameter,target.width,trip);
  const trail = Math.sin(Math.PI * trip);
  if (trip > 0 && trip < 1) {
    glow(ctx,badgeX,badgeY,57 * scale,theme.rgb,.24 * trail);
    for (let i = 1; i <= 5; i++) {
      const earlier = Math.max(0,trip - i * .034);
      const x = mix(medalX,target.x,earlier);
      const y = flightY(earlier);
      point(ctx,x,y,(5 - i * .63) * scale,theme.bright,trail * (.8 - i * .09),family === 'AP');
    }
  }
  sprite(ctx,medal,badgeX,badgeY,size * medalScale,1 - swap);
  sprite(ctx,badge,badgeX,badgeY,size,swap);
}
