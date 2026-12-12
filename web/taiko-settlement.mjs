import {comboClipDuration,comboFlightDuration,drawComboMotion} from './combo-motion.mjs';
import {playFlagIcon} from './songinfo.mjs';
import {taikoGeometry} from './taiko.mjs';

const finishStates = new Set(['idle','preparing','settling','result','disconnected']);
const comboVariants = new Set(['FC','FC+','AP','AP+']);
const exitDuration = 210;
const revealDelay = 135;
const handoffTimeout = comboClipDuration + 5000;

function nativeCombo(snapshot) {
  return comboVariants.has(snapshot.comboCelebration) ? snapshot.comboCelebration : null;
}

export function settlementFlow() {
  let playSession = null;
  let resultSession = null;
  let handoffSince = null;
  let interruptedSince = null;

  function clear() {
    playSession = null;
    handoffSince = null;
    interruptedSince = null;
  }

  return {
    clear,
    get awaitingResult() { return playSession !== null && playSession !== resultSession; },
    observe(snapshot, now) {
      const {state,sessionId,song} = snapshot;
      if (state === 'playing') {
        playSession = typeof sessionId === 'string' && sessionId && sessionId !== resultSession ? sessionId : null;
        handoffSince = null;
        interruptedSince = null;
        return null;
      }
      if (!playSession || sessionId !== playSession || !finishStates.has(state)) {
        clear();
        return null;
      }
      if (state === 'result' && song?.isResult === true) {
        if (resultSession === playSession) return 'result';
        resultSession = playSession;
        return 'reveal';
      }
      handoffSince ??= now;
      interruptedSince = state === 'idle' || state === 'disconnected' ? interruptedSince ?? now : null;
      const interruptedTooLong = interruptedSince !== null && now - interruptedSince > (nativeCombo(snapshot) ? 5000 : 1000);
      if (resultSession === playSession || interruptedTooLong || now - handoffSince > handoffTimeout) {
        clear();
        return null;
      }
      // The game can publish preparation or a result without song data while changing processes.
      return 'hold';
    },
  };
}

function loadCelebrationArt() {
  function load(url) {
    const image = new Image();
    image.src = url;
    return image;
  }
  const labels = [...comboVariants];
  return {
    letters: {
      FC: load('/assets/songinfo/celebration-fc-letters.png'),
      AP: load('/assets/songinfo/celebration-ap-letters.png'),
    },
    // Whole UI_ComboMedal images composited from the native result sprites.
    medals: Object.fromEntries(labels.map(label => {
      const name = label.toLowerCase().replace('+','-plus');
      return [label,load('/assets/songinfo/celebration-' + name + '.png')];
    })),
    badges: Object.fromEntries(labels.map(label => [label,load(playFlagIcon(label,'combo').url)])),
  };
}

export function taikoSettlement(app, section, playingCanvas) {
  const flow = settlementFlow();
  let art, surface, context;
  let outgoing = null;
  let reveal = null;
  let effect = null;

  function clearReveal() {
    if (!reveal) return;
    section.classList.remove('t-panel-slide');
    section.style.removeProperty('transition');
    delete section.dataset.open;
    reveal = null;
  }

  function startReveal(now) {
    reveal = {at: Math.max(now, (outgoing?.at ?? -Infinity) + revealDelay), open: false};
    section.classList.add('t-panel-slide');
    section.style.transition = 'none';
    section.dataset.open = 'false';
  }

  function finishExit() {
    if (!outgoing) return;
    outgoing.animation.cancel();
    outgoing = null;
  }

  function stopEffect() {
    if (!effect) return;
    delete section.dataset.comboFlight;
    if (surface) surface.hidden = true;
    effect = null;
  }

  function resetVisuals() {
    stopEffect();
    delete section.dataset.settlementHold;
    clearReveal();
    finishExit();
  }

  function startTitle(snapshot,now) {
    if (effect) return;
    const variant = nativeCombo(snapshot);
    if (!variant) return;
    const letters = art?.letters[variant.slice(0,2)];
    const medal = art?.medals[variant];
    if (![letters,medal].every(image => image?.complete && image.naturalWidth)) return;
    effect = {variant,letters,medal,session:snapshot.sessionId,at:now,playhead:0,lastTime:null,flight:null};
  }

  function startFlight(flag) {
    if (!effect) return;
    const {label,url} = playFlagIcon(flag,'combo');
    const badge = art?.badges[label];
    const medal = art?.medals[label];
    if (effect.variant.slice(0,2) !== label.slice(0,2) ||
        ![badge,medal].every(image => image?.complete && image.naturalWidth)) {
      stopEffect();
      return;
    }
    // Old bridge builds sent the family only. The result can resolve its precise grade.
    effect.variant = label;
    effect.medal = medal;
    effect.lastTime = null;
    effect.flight = {at:reveal.at,badge,url,slot:null,target:null};
  }

  function drawEffect(snapshot, now, sampleAt, layout) {
    const {width,height,top} = layout;
    const {flight} = effect;
    const measured = snapshot.comboCelebrationTimeMs;
    const age = Number.isFinite(snapshot.ageMs) ? Math.max(0,snapshot.ageMs) : 0;
    const estimate = snapshot.state === 'playing' ? Math.min(150,age + Math.max(0,now - sampleAt)) : 0;
    const elapsed = Number.isFinite(measured) && measured >= 0 ? measured + estimate : now - effect.at;
    const time = Math.min(comboClipDuration,Math.max(effect.playhead,elapsed));
    effect.playhead = time;
    const flightTime = flight && now >= flight.at ? now - flight.at : null;
    if (flightTime != null && flightTime >= comboFlightDuration) {
      stopEffect();
      return;
    }
    if (flight && !flight.slot?.isConnected) {
      const slot = section.querySelector('img.song-flag-combo');
      const rect = slot?.getAttribute('src') === flight.url ? slot.getBoundingClientRect() : null;
      const size = rect ? Math.min(rect.width,rect.height) : 0;
      if (size <= 0) {
        stopEffect();
        return;
      }
      flight.slot = slot;
      flight.target = {
        x: rect.left - app.getBoundingClientRect().left + rect.width / 2,
        y: top + rect.top - section.getBoundingClientRect().top + rect.height / 2,
        width: size,
      };
      section.dataset.comboFlight = '';
    }
    if (!surface) {
      surface = app.ownerDocument.createElement('canvas');
      surface.className = 'settlement-effects';
      surface.setAttribute('aria-hidden','true');
      context = surface.getContext('2d');
      app.append(surface);
    }
    if (!context) {
      stopEffect();
      return;
    }
    const totalHeight = top + height;
    const dpr = Math.min(devicePixelRatio || 1, 2, 4096 / width, 4096 / totalHeight);
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(totalHeight * dpr));
    const resized = surface.width !== pixelWidth || surface.height !== pixelHeight;
    if (resized) {
      surface.width = pixelWidth;
      surface.height = pixelHeight;
      effect.lastTime = null;
    }
    if (effect.width !== width || effect.top !== top) {
      surface.style.width = width + 'px';
      surface.style.height = totalHeight + 'px';
    }
    if (surface.hidden) surface.hidden = false;
    const {judgeX,noteY,ringRadius} = taikoGeometry(snapshot.chart ?? {},0,layout);
    const judgeY = top + noteY;
    if (flightTime == null && effect.lastTime === time && effect.width === width && effect.top === top &&
        effect.judgeX === judgeX && effect.judgeY === judgeY && effect.ringRadius === ringRadius) return;
    effect.lastTime = time;
    effect.width = width;
    effect.top = top;
    effect.judgeX = judgeX;
    effect.judgeY = judgeY;
    effect.ringRadius = ringRadius;
    context.setTransform(pixelWidth / width,0,0,pixelHeight / totalHeight,0,0);
    context.clearRect(0,0,width,totalHeight);
    drawComboMotion(context,time,{variant:effect.variant,letters:effect.letters,medal:effect.medal,width,top,judgeX,judgeY,ringRadius,
      badge:flight?.badge,target:flight?.target,flightTime});
  }

  function startExit(now) {
    if (playingCanvas.hidden || outgoing) return;
    const animation = playingCanvas.animate([{opacity:1},{opacity:0}],{
      duration:exitDuration,easing:'ease-out',fill:'forwards',
    });
    outgoing = {at:now,animation};
  }

  return {
    reset() {
      flow.clear();
      resetVisuals();
    },
    update(snapshot, now, layout, enabled, sampleAt = now) {
      const step = flow.observe(snapshot,now);
      if (enabled) art ??= loadCelebrationArt();
      if (!enabled || (!step && snapshot.state !== 'playing')) {
        resetVisuals();
        const hidden = snapshot.state !== 'playing';
        if (playingCanvas.hidden !== hidden) playingCanvas.hidden = hidden;
        return;
      }
      if (snapshot.state === 'playing') {
        delete section.dataset.settlementHold;
        clearReveal();
        finishExit();
        if (effect && (!flow.awaitingResult || effect.session !== snapshot.sessionId)) stopEffect();
        if (playingCanvas.hidden) playingCanvas.hidden = false;
        if (flow.awaitingResult) startTitle(snapshot,now);
        if (effect) drawEffect(snapshot,now,sampleAt,layout);
        return;
      }

      if (step === 'hold' || step === 'reveal') startTitle(snapshot,now);
      if (step === 'hold') {
        section.dataset.settlementHold = '';
        if (effect) drawEffect(snapshot,now,sampleAt,layout);
        return;
      }
      delete section.dataset.settlementHold;

      if (step === 'reveal') {
        startExit(now);
        startReveal(now);
        startFlight(snapshot.song.combo);
      }
      if (outgoing && now - outgoing.at >= exitDuration) finishExit();
      const hidden = outgoing === null;
      if (playingCanvas.hidden !== hidden) playingCanvas.hidden = hidden;

      if (reveal) {
        // Song info can replace its classes when the result data is polled.
        section.classList.add('t-panel-slide');
        if (!reveal.open && now >= reveal.at) {
          section.getBoundingClientRect();
          section.style.removeProperty('transition');
          section.dataset.open = 'true';
          reveal.open = true;
        } else if (reveal.open && !section.getAnimations().length) {
          clearReveal();
        }
      }
      if (effect) drawEffect(snapshot,now,sampleAt,layout);
    },
  };
}
