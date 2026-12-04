(() => {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const shell = document.getElementById('canvasShell');
  const $ = (id) => document.getElementById(id);
  const ui = {
    mode: $('modeSelect'), score: $('scoreValue'), best: $('bestValue'),
    top: $('topValue'), topOrb: $('topOrb'), merges: $('mergeValue'),
    combo: $('comboValue'), next: $('nextValue'), nextOrb: $('nextOrb'),
    modeCaption: $('modeCaption'), overlay: $('overlay'), overlayTitle: $('overlayTitle'),
    overlayMessage: $('overlayMessage'), overlayKicker: $('overlayKicker'),
    overlayButton: $('overlayButton'), pause: $('pauseButton'), sound: $('soundButton'),
    ambient: $('ambientButton'), volume: $('volumeSlider')
  };

  const PALETTE = [
    { hue: 190, a: '#c8ffff', b: '#4bd8fa', c: '#1385b8' },
    { hue: 218, a: '#d8e5ff', b: '#6f9dff', c: '#3753d4' },
    { hue: 255, a: '#f0d7ff', b: '#a47aff', c: '#6544d5' },
    { hue: 292, a: '#ffe0ff', b: '#e577fa', c: '#a832c2' },
    { hue: 327, a: '#ffe1ef', b: '#ff75b6', c: '#cb387b' },
    { hue: 15, a: '#ffecd4', b: '#ff9a61', c: '#d4573e' },
    { hue: 43, a: '#fff8d5', b: '#ffd369', c: '#d99a32' },
    { hue: 77, a: '#f0ffc9', b: '#b7ed72', c: '#63ad50' },
    { hue: 150, a: '#d5fff2', b: '#61e6bb', c: '#28a38a' }
  ];

  const state = {
    mode: 'alphabet', bodies: [], particles: [], stars: [], score: 0, merges: 0,
    best: 0, highest: 0, nextLevel: 0, running: true, gameOver: false,
    combo: 1, lastMerge: 0, time: 0, frame: 0, dangerTime: 0,
    autoDropElapsed: 0, speed: 1,
    width: 0, height: 0, dpr: 1, cx: 0, cy: 0, chamberR: 0, tunnelHalf: 0,
    ambient: false
  };

  let audioContext = null;
  let masterGain = null;
  let ambientNodes = null;
  let soundEnabled = false;
  let lastAttractionSound = 0;
  let lastFrameTime = 0;
  let idCounter = 0;

  function labelFor(level) {
    if (state.mode === 'alphabet') return String.fromCharCode(65 + Math.max(0, Math.min(25, level)));
    return String(Math.max(1, Math.min(10000, level)));
  }

  function paletteFor(level) {
    if (state.mode === 'alphabet') return PALETTE[Math.max(0, level) % PALETTE.length];
    const hue = (level * 31 + 188) % 360;
    return {
      hue,
      a: `hsl(${hue} 96% 90%)`,
      b: `hsl(${hue} 88% 65%)`,
      c: `hsl(${hue} 72% 38%)`
    };
  }

  function radiusFor(level) {
    return 12 + Math.min(22, Math.log2(Math.max(1, level) + 1) * 1.7);
  }

  function maxLevel() {
    return state.mode === 'alphabet' ? 25 : 10000;
  }

  function ensureAudio() {
    if (audioContext) {
      if (audioContext.state === 'suspended') audioContext.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    audioContext = new AudioCtx();
    masterGain = audioContext.createGain();
    masterGain.gain.value = Number(ui.volume.value) / 100 * 0.32;
    masterGain.connect(audioContext.destination);
  }

  function tone(frequency, duration, type, volume, endFrequency, delay) {
    if (!soundEnabled || !audioContext || !masterGain) return;
    const start = audioContext.currentTime + (delay || 0);
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(Math.max(30, frequency), start);
    if (endFrequency) osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFrequency), start + duration);
    gain.gain.setValueAtTime(Math.max(0.0001, volume), start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(masterGain);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  function playSound(kind, level) {
    if (!soundEnabled) return;
    ensureAudio();
    const intensity = Math.min(1, 0.48 + Math.min(level || 0, 20) * 0.025);
    if (kind === 'drop') tone(540, .09, 'sine', .035, 260);
    if (kind === 'bounce') tone(175 + Math.random() * 65, .055, 'sine', .012, 105);
    if (kind === 'attract') {
      const now = performance.now();
      if (now - lastAttractionSound > 450) {
        lastAttractionSound = now;
        tone(330, .18, 'sine', .012, 520);
      }
    }
    if (kind === 'merge') {
      tone(360 * intensity, .22, 'sine', .07, 760 * intensity);
      tone(540 * intensity, .28, 'triangle', .025, 980 * intensity, .035);
      if (level >= (state.mode === 'alphabet' ? 25 : 10000)) {
        tone(660, .7, 'sine', .08, 1320, .12);
        tone(880, .75, 'triangle', .06, 1760, .23);
      }
    }
  }

  function setVolume() {
    if (masterGain) masterGain.gain.setTargetAtTime(Number(ui.volume.value) / 100 * 0.32, audioContext.currentTime, .04);
  }

  function startAmbient() {
    if (!audioContext || !masterGain || ambientNodes) return;
    const low = audioContext.createOscillator();
    const high = audioContext.createOscillator();
    const filter = audioContext.createBiquadFilter();
    const gain = audioContext.createGain();
    low.type = 'sine';
    high.type = 'sine';
    low.frequency.value = 55;
    high.frequency.value = 82.4;
    filter.type = 'lowpass';
    filter.frequency.value = 190;
    gain.gain.value = .018;
    low.connect(filter);
    high.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);
    low.start();
    high.start();
    ambientNodes = { low, high, gain };
  }

  function stopAmbient() {
    if (!ambientNodes) return;
    const nodes = ambientNodes;
    ambientNodes = null;
    nodes.gain.gain.setTargetAtTime(.0001, audioContext.currentTime, .08);
    window.setTimeout(() => {
      try { nodes.low.stop(); nodes.high.stop(); } catch (_) { /* Already stopped. */ }
    }, 500);
  }

  function geometry() {
    const scale = Math.min(state.width / 380, state.height / 500);
    state.cx = state.width / 2;
    state.chamberR = Math.min(state.width * .46, state.height * .41, 280 * scale);
    state.chamberR = Math.max(95, state.chamberR);
    state.cy = Math.min(state.height * .66, state.height - state.chamberR - 12);
    state.tunnelHalf = Math.max(21, Math.min(33, state.chamberR * .15));
  }

  function resize() {
    const rect = shell.getBoundingClientRect();
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = rect.width;
    state.height = rect.height;
    canvas.width = Math.round(rect.width * state.dpr);
    canvas.height = Math.round(rect.height * state.dpr);
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    geometry();
    if (!state.stars.length) {
      for (let i = 0; i < 65; i++) state.stars.push({
        x: Math.random(), y: Math.random(), radius: Math.random() * 1.15 + .25,
        alpha: Math.random() * .45 + .12, phase: Math.random() * Math.PI * 2
      });
    }
    for (const body of state.bodies) {
      body.x = Math.min(state.width - body.r, Math.max(body.r, body.x));
      body.y = Math.min(state.height - body.r, body.y);
    }
  }

  function createBody(level, x, y, vx, vy) {
    const r = radiusFor(level);
    return {
      id: ++idCounter, level, r, x, y, vx: vx || 0, vy: vy || 0,
      spin: (Math.random() - .5) * 2, rotation: Math.random() * Math.PI,
      merging: false, mergeT: 0, mergeX: 0, mergeY: 0,
      born: .28, flash: 0
    };
  }

  function getBest() {
    const key = `neonGravityBest_${state.mode}`;
    const value = Number(localStorage.getItem(key) || 0);
    return Number.isFinite(value) ? value : 0;
  }

  function saveBest() {
    try { localStorage.setItem(`neonGravityBest_${state.mode}`, String(state.best)); }
    catch (error) { console.warn('Could not save the high score.', error); }
  }

  function resetGame() {
    state.bodies = [];
    state.particles = [];
    state.score = 0;
    state.merges = 0;
    state.highest = state.mode === 'alphabet' ? 0 : 1;
    state.combo = 1;
    state.lastMerge = 0;
    state.dangerTime = 0;
    state.autoDropElapsed = 0;
    state.gameOver = false;
    state.running = true;
    state.best = getBest();
    state.nextLevel = nextDropLevel();
    ui.pause.classList.remove('is-paused');
    ui.pause.setAttribute('aria-label', 'Pause game');
    ui.overlay.classList.add('hidden');
    updateUI();
  }

  function randomDropLevel() {
    const top = state.mode === 'alphabet' ? 3 : 3;
    return Math.floor(Math.random() * (top + 1)) + (state.mode === 'alphabet' ? 0 : 1);
  }

  function progressionDropLevel() {
    const threshold = state.mode === 'alphabet' ? 9 : 10;
    return state.highest >= threshold ? Math.min(maxLevel(), state.highest - 9) : null;
  }

  function nextDropLevel() {
    return progressionDropLevel() ?? randomDropLevel();
  }

  function updateUI() {
    ui.score.textContent = Math.floor(state.score).toLocaleString();
    ui.best.textContent = Math.floor(state.best).toLocaleString();
    ui.merges.textContent = String(state.merges);
    ui.combo.textContent = `×${state.combo}`;
    ui.top.textContent = state.merges === 0 ? '—' : labelFor(state.highest);
    ui.topOrb.textContent = labelFor(state.highest);
    const colors = paletteFor(state.nextLevel);
    ui.next.textContent = labelFor(state.nextLevel);
    ui.nextOrb.style.background = `radial-gradient(circle at 34% 25%, ${colors.a}, ${colors.b} 48%, ${colors.c})`;
    ui.nextOrb.style.boxShadow = `0 0 20px hsla(${colors.hue}, 95%, 65%, .36), inset -5px -7px 12px rgba(15,5,60,.32)`;
    ui.modeCaption.textContent = state.mode === 'alphabet' ? 'ALPHABET MODE' : 'NUMBER MODE';
  }

  function dropAt(clientX) {
    if (!state.running || state.gameOver) return;
    if (soundEnabled) ensureAudio();
    const rect = canvas.getBoundingClientRect();
    const localX = clientX === undefined ? state.cx : clientX - rect.left;
    const minX = state.cx - state.tunnelHalf + 10;
    const maxX = state.cx + state.tunnelHalf - 10;
    const x = Math.max(minX, Math.min(maxX, localX));
    const body = createBody(state.nextLevel, x, 20, (Math.random() - .5) * 13, 16);
    state.bodies.push(body);
    playSound('drop', body.level);
    state.nextLevel = nextDropLevel();
    updateUI();
  }

  function togglePause(force) {
    if (state.gameOver) return;
    state.running = typeof force === 'boolean' ? !force : !state.running;
    ui.pause.classList.toggle('is-paused', !state.running);
    ui.pause.setAttribute('aria-label', state.running ? 'Pause game' : 'Resume game');
    ui.overlay.classList.toggle('hidden', state.running);
    ui.overlayTitle.textContent = 'Paused';
    ui.overlayMessage.textContent = 'The cosmos can wait.';
    ui.overlayKicker.textContent = 'TAKE A BREATHER';
    ui.overlayButton.innerHTML = 'KEEP PLAYING <span>→</span>';
  }

  function endGame() {
    if (state.gameOver) return;
    state.gameOver = true;
    state.running = false;
    ui.pause.classList.add('is-paused');
    ui.pause.setAttribute('aria-label', 'Game over');
    ui.overlayTitle.textContent = 'A little crowded.';
    ui.overlayMessage.textContent = `You scored ${Math.floor(state.score).toLocaleString()}. Ready for another orbit?`;
    ui.overlayKicker.textContent = 'END OF THIS ORBIT';
    ui.overlayButton.innerHTML = 'PLAY AGAIN <span>↻</span>';
    ui.overlay.classList.remove('hidden');
  }

  function restartFromOverlay() {
    if (state.gameOver) resetGame();
    else togglePause(false);
  }

  function emitParticles(x, y, hue, count, power) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (Math.random() * .75 + .25) * power;
      state.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: .35 + Math.random() * .45, maxLife: .8,
        size: 1 + Math.random() * 2.7, hue: hue + (Math.random() - .5) * 28
      });
    }
  }

  function beginMerge(a, b) {
    if (a.merging || b.merging || a.level !== b.level || a.level >= maxLevel()) return;
    a.merging = true;
    b.merging = true;
    const total = a.r + b.r;
    const x = (a.x * b.r + b.x * a.r) / total;
    const y = (a.y * b.r + b.y * a.r) / total;
    a.mergeX = b.mergeX = x;
    a.mergeY = b.mergeY = y;
    a.mergeT = b.mergeT = .12;
    a.mergeDuration = b.mergeDuration = .12;
    a.mergeMate = b.id;
    b.mergeMate = a.id;
    a.mergeResult = b.mergeResult = a.level + 1;
    const color = paletteFor(a.level);
    emitParticles(x, y, color.hue, 7, 42);
    playSound('attract', a.level);
  }

  function completeMerge(body) {
    const mate = state.bodies.find((item) => item.id === body.mergeMate);
    if (!mate) {
      body.merging = false;
      return;
    }
    const level = body.mergeResult;
    const x = (body.x + mate.x) / 2;
    const y = (body.y + mate.y) / 2;
    const hue = paletteFor(level).hue;
    state.bodies = state.bodies.filter((item) => item !== body && item !== mate);
    const merged = createBody(level, x, y, (body.vx + mate.vx) * .22, Math.min(-45, (body.vy + mate.vy) * .15));
    merged.flash = .35;
    state.bodies.push(merged);
    const now = performance.now();
    state.combo = now - state.lastMerge < 2600 ? Math.min(9, state.combo + 1) : 1;
    state.lastMerge = now;
    state.merges++;
    state.score += Math.round((level + (state.mode === 'alphabet' ? 1 : 0)) * 10 * state.combo);
    state.highest = Math.max(state.highest, level);
    const progressingDropLevel = progressionDropLevel();
    if (progressingDropLevel !== null) state.nextLevel = progressingDropLevel;
    if (state.score > state.best) {
      state.best = state.score;
      saveBest();
    }
    emitParticles(x, y, hue, 22 + Math.min(24, level), 100 + Math.min(level, 25) * 2);
    playSound('merge', level);
    updateUI();
    if (state.mode === 'alphabet' && level === 25 || state.mode === 'number' && level === 10000) {
      ui.overlayTitle.textContent = 'You made it.';
      ui.overlayMessage.textContent = `A perfect ${labelFor(level)}. Keep playing or start a fresh orbit.`;
      ui.overlayKicker.textContent = 'COSMIC ACHIEVEMENT';
      ui.overlayButton.innerHTML = 'KEEP PLAYING <span>→</span>';
      ui.overlay.classList.remove('hidden');
      state.running = false;
      ui.pause.classList.add('is-paused');
      ui.pause.setAttribute('aria-label', 'Resume game');
    }
  }

  function applyAttraction(dt) {
    const bodies = state.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      if (a.merging) continue;
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        if (b.merging || a.level !== b.level || a.level >= maxLevel()) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distanceSq = dx * dx + dy * dy;
        const contact = a.r + b.r;
        const attractRange = contact + 47;
        if (distanceSq > attractRange * attractRange || distanceSq < .0001) continue;
        const distance = Math.sqrt(distanceSq);
        const strength = Math.max(0, 1 - (distance - contact) / 47);
        const force = (10 + strength * 55) * strength * dt;
        const nx = dx / distance;
        const ny = dy / distance;
        a.vx += nx * force;
        a.vy += ny * force;
        b.vx -= nx * force;
        b.vy -= ny * force;
        if (distance <= contact + 1.5) beginMerge(a, b);
        else if (strength > .75) playSound('attract', a.level);
      }
    }
  }

  function collideBodies() {
    const bodies = state.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      if (a.merging) continue;
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        if (b.merging) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distance = Math.sqrt(dx * dx + dy * dy);
        const minDistance = a.r + b.r;
        if (distance >= minDistance) continue;
        if (distance < .001) {
          dx = .01;
          dy = 0;
          distance = .01;
        }
        if (a.level === b.level && a.level < maxLevel()) {
          beginMerge(a, b);
          continue;
        }
        const nx = dx / distance;
        const ny = dy / distance;
        const overlap = minDistance - distance;
        const invA = 1 / Math.max(1, a.r * a.r);
        const invB = 1 / Math.max(1, b.r * b.r);
        const invSum = invA + invB;
        const correction = Math.max(0, overlap - .2) * .82 / invSum;
        a.x -= nx * correction * invA;
        a.y -= ny * correction * invA;
        b.x += nx * correction * invB;
        b.y += ny * correction * invB;
        const relative = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (relative < 0) {
          const impulse = -(1 + .43) * relative / invSum;
          a.vx -= impulse * invA * nx;
          a.vy -= impulse * invA * ny;
          b.vx += impulse * invB * nx;
          b.vy += impulse * invB * ny;
          if (Math.abs(relative) > 65) playSound('bounce', a.level);
        }
        const tangentV = (b.vx - a.vx) * -ny + (b.vy - a.vy) * nx;
        const friction = Math.min(.055, Math.abs(tangentV) * .0014);
        a.vx += -ny * tangentV * friction * invA / invSum;
        a.vy += nx * tangentV * friction * invA / invSum;
        b.vx += ny * tangentV * friction * invB / invSum;
        b.vy += -nx * tangentV * friction * invB / invSum;
      }
    }
  }

  function constrainBody(body) {
    const r = body.r;
    const topOfChamber = state.cy - state.chamberR;
    const tunnelEnd = topOfChamber + Math.max(26, state.chamberR * .19);
    if (body.y < tunnelEnd) {
      const left = state.cx - state.tunnelHalf + r;
      const right = state.cx + state.tunnelHalf - r;
      if (body.x < left) {
        body.x = left;
        body.vx = Math.abs(body.vx) * .35;
      } else if (body.x > right) {
        body.x = right;
        body.vx = -Math.abs(body.vx) * .35;
      }
    }

    const dx = body.x - state.cx;
    const dy = body.y - state.cy;
    const distance = Math.sqrt(dx * dx + dy * dy);
    const limit = state.chamberR - r;
    const angle = Math.atan2(dy, dx);
    const topOpening = Math.abs(angle + Math.PI / 2) < .24;
    const withinTunnel = Math.abs(dx) < state.tunnelHalf - r * .08;
    if (distance > limit && !(topOpening && withinTunnel && body.y < topOfChamber + 12)) {
      const nx = dx / distance;
      const ny = dy / distance;
      body.x = state.cx + nx * limit;
      body.y = state.cy + ny * limit;
      const outward = body.vx * nx + body.vy * ny;
      if (outward > 0) {
        body.vx -= 1.52 * outward * nx;
        body.vy -= 1.52 * outward * ny;
        const tangentX = -ny;
        const tangentY = nx;
        const tangent = body.vx * tangentX + body.vy * tangentY;
        body.vx -= tangentX * tangent * .035;
        body.vy -= tangentY * tangent * .035;
        if (outward > 95) playSound('bounce', body.level);
      }
    }
    if (body.x < r) { body.x = r; body.vx = Math.abs(body.vx) * .4; }
    if (body.x > state.width - r) { body.x = state.width - r; body.vx = -Math.abs(body.vx) * .4; }
    if (body.y > state.height - r) { body.y = state.height - r; body.vy = -Math.abs(body.vy) * .35; }
  }

  function update(dt) {
    state.time += dt;
    state.frame++;
    const step = Math.min(dt, .04);
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.life -= step;
      if (p.life <= 0) { state.particles.splice(i, 1); continue; }
      p.vy += 28 * step;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.vx *= .985;
      p.vy *= .985;
    }
    if (!state.running) return;

    state.autoDropElapsed += step;
    if (state.autoDropElapsed >= 1) {
      state.autoDropElapsed %= 1;
      dropAt();
    }

    applyAttraction(step);
    for (const body of state.bodies) {
      if (body.merging) {
        body.mergeT -= step;
        const progress = 1 - Math.max(0, body.mergeT) / body.mergeDuration;
        const ease = progress * progress * (3 - 2 * progress);
        body.x += (body.mergeX - body.x) * ease * .38;
        body.y += (body.mergeY - body.y) * ease * .38;
        body.r *= 1 - step * 2.7;
        continue;
      }
      body.born = Math.max(0, body.born - step);
      body.flash = Math.max(0, body.flash - step);
      const dx = body.x - state.cx;
      const dy = body.y - state.cy;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > 0.01) {
        const radialX = dx / distance;
        const radialY = dy / distance;
        const gravity = 175 * Math.min(1, distance / 85);
        body.vx -= radialX * gravity * step;
        body.vy -= radialY * gravity * step;
        const topOfChamber = state.cy - state.chamberR;
        if (distance < state.chamberR && body.y > topOfChamber + 4) {
          const tangentX = -radialY;
          const tangentY = radialX;
          const targetSpeed = Math.sqrt(gravity * distance);
          const tangentSpeed = body.vx * tangentX + body.vy * tangentY;
          const orbitResponse = 1 - Math.exp(-1.25 * step);
          body.vx += tangentX * (targetSpeed - tangentSpeed) * orbitResponse;
          body.vy += tangentY * (targetSpeed - tangentSpeed) * orbitResponse;
          const radialSpeed = body.vx * radialX + body.vy * radialY;
          body.vx -= radialX * radialSpeed * .22 * step;
          body.vy -= radialY * radialSpeed * .22 * step;
          body.rotation += tangentSpeed / body.r * step * .12;
        }
      }
      body.vx *= Math.pow(.998, step * 60);
      body.vy *= Math.pow(.998, step * 60);
      const maxSpeed = 690;
      body.vx = Math.max(-maxSpeed, Math.min(maxSpeed, body.vx));
      body.vy = Math.max(-maxSpeed, Math.min(maxSpeed, body.vy));
      body.x += body.vx * step;
      body.y += body.vy * step;
      body.rotation += body.spin * step * Math.min(3, Math.abs(body.vx) * .02 + .3);
      constrainBody(body);
    }
    collideBodies();
    const completed = state.bodies.filter((body) => body.merging && body.mergeT <= 0);
    if (completed.length) completeMerge(completed[0]);

    const chamberTop = state.cy - state.chamberR;
    const dangerY = state.cy - state.chamberR * .55;
    let occupiedArea = 0;
    let nearOverflow = false;
    for (const body of state.bodies) {
      if (body.merging) continue;
      const dx = body.x - state.cx;
      const dy = body.y - state.cy;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (body.y <= chamberTop + body.r || distance + body.r > state.chamberR) continue;
      occupiedArea += body.r * body.r;
      if (body.y - body.r < dangerY) nearOverflow = true;
    }
    const crowded = occupiedArea / (state.chamberR * state.chamberR) >= .42 && nearOverflow;
    state.dangerTime = crowded ? state.dangerTime + step : Math.max(0, state.dangerTime - step * 2);
    if (state.dangerTime > 2.3) endGame();
    state.combo = performance.now() - state.lastMerge > 2600 && state.combo !== 1 ? 1 : state.combo;
  }

  function drawBackground() {
    ctx.clearRect(0, 0, state.width, state.height);
    const glow = ctx.createRadialGradient(state.cx, state.cy, 2, state.cx, state.cy, state.chamberR * 1.3);
    glow.addColorStop(0, 'rgba(42, 48, 113, .22)');
    glow.addColorStop(.7, 'rgba(21, 28, 69, .1)');
    glow.addColorStop(1, 'rgba(5, 8, 20, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, state.width, state.height);
    for (const star of state.stars) {
      const twinkle = .7 + Math.sin(state.time * 1.4 + star.phase) * .3;
      ctx.globalAlpha = star.alpha * twinkle;
      ctx.fillStyle = '#d7eaff';
      ctx.beginPath();
      ctx.arc(star.x * state.width, star.y * state.height, star.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawArena() {
    const cx = state.cx, cy = state.cy, r = state.chamberR;
    const opening = .245;
    const topAngle = -Math.PI / 2;
    const gradient = ctx.createLinearGradient(cx - r, cy + r * .15, cx + r, cy - r * .72);
    gradient.addColorStop(0, '#46eaff');
    gradient.addColorStop(.19, '#648aff');
    gradient.addColorStop(.36, '#bc73ff');
    gradient.addColorStop(.55, '#ff72d6');
    gradient.addColorStop(.7, '#ff9b72');
    gradient.addColorStop(.83, '#ffe16f');
    gradient.addColorStop(1, '#8af6bd');
    ctx.save();
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.shadowBlur = 18;
    ctx.shadowColor = '#a874ff';
    ctx.strokeStyle = gradient;
    ctx.beginPath();
    ctx.arc(cx, cy, r, topAngle + opening, topAngle - opening + Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 8;
    ctx.lineWidth = .7;
    ctx.strokeStyle = 'rgba(181, 178, 255, .34)';
    ctx.beginPath();
    ctx.arc(cx, cy, r - 6, topAngle + opening + .015, topAngle - opening - .015 + Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const openingX = Math.sqrt(Math.max(0, r * r - state.tunnelHalf * state.tunnelHalf));
    const openingY = cy - openingX;
    const tunnelTop = 13;
    const tunnelGradient = ctx.createLinearGradient(cx - state.tunnelHalf, 0, cx + state.tunnelHalf, 0);
    tunnelGradient.addColorStop(0, '#61eaff');
    tunnelGradient.addColorStop(.5, '#aa78ff');
    tunnelGradient.addColorStop(1, '#ff83e3');
    ctx.save();
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = tunnelGradient;
    ctx.shadowColor = '#8c7dff';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(cx - state.tunnelHalf, tunnelTop);
    ctx.lineTo(cx - state.tunnelHalf, openingY + 1);
    ctx.moveTo(cx + state.tunnelHalf, tunnelTop);
    ctx.lineTo(cx + state.tunnelHalf, openingY + 1);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    const floorGlow = ctx.createRadialGradient(cx, cy + r * .76, 2, cx, cy + r * .76, r * .82);
    floorGlow.addColorStop(0, 'rgba(90, 80, 175, .15)');
    floorGlow.addColorStop(1, 'rgba(10, 12, 31, 0)');
    ctx.fillStyle = floorGlow;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawBody(body) {
    const palette = paletteFor(body.level);
    let scale = 1;
    if (body.born > 0) scale = 1 - body.born / .28 * .13;
    if (body.merging) scale = Math.max(.18, body.r / radiusFor(body.level));
    const r = body.r * scale;
    ctx.save();
    ctx.translate(body.x, body.y);
    ctx.rotate(body.rotation);
    ctx.shadowColor = `hsla(${palette.hue}, 95%, 65%, .62)`;
    ctx.shadowBlur = body.flash ? 27 : 13;
    const gradient = ctx.createRadialGradient(-r * .33, -r * .4, r * .04, 0, 0, r * 1.18);
    gradient.addColorStop(0, palette.a);
    gradient.addColorStop(.24, palette.b);
    gradient.addColorStop(.73, palette.c);
    gradient.addColorStop(1, `hsl(${palette.hue} 75% 21%)`);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = `hsla(${palette.hue}, 100%, 92%, .75)`;
    ctx.lineWidth = Math.max(.7, r * .045);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(-r * .22, -r * .46, r * .34, r * .13, -.45, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    ctx.fill();
    const text = labelFor(body.level);
    const fontSize = text.length >= 5 ? r * .43 : text.length >= 3 ? r * .54 : r * .76;
    ctx.rotate(-body.rotation);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.max(9, fontSize)}px "Space Grotesk", sans-serif`;
    ctx.lineWidth = Math.max(1.4, r * .12);
    ctx.strokeStyle = 'rgba(30, 18, 75, .48)';
    ctx.strokeText(text, 0, .5);
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(255,255,255,.5)';
    ctx.shadowBlur = 5;
    ctx.fillText(text, 0, .5);
    ctx.restore();
  }

  function drawParticles() {
    for (const p of state.particles) {
      const alpha = Math.min(1, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = `hsl(${p.hue} 100% 74%)`;
      ctx.shadowColor = `hsl(${p.hue} 100% 70%)`;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  function render(now) {
    const dt = (lastFrameTime ? Math.min((now - lastFrameTime) / 1000, .04) : 1 / 60) * state.speed;
    lastFrameTime = now;
    update(dt);
    drawBackground();
    drawArena();
    for (const body of state.bodies) drawBody(body);
    drawParticles();
    requestAnimationFrame(render);
  }

  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    if (x >= state.cx - state.tunnelHalf - 16 && x <= state.cx + state.tunnelHalf + 16) dropAt(event.clientX);
  });
  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if (event.code === 'Space') { event.preventDefault(); dropAt(); }
    if (event.key.toLowerCase() === 'r') resetGame();
    if (event.key.toLowerCase() === 'p') togglePause();
  });
  window.addEventListener('resize', resize);
  $('restartButton').addEventListener('click', resetGame);
  ui.pause.addEventListener('click', () => togglePause());
  ui.overlayButton.addEventListener('click', restartFromOverlay);
  ui.mode.addEventListener('change', () => {
    state.mode = ui.mode.value;
    resetGame();
  });
  ui.sound.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    ui.sound.classList.toggle('active', soundEnabled);
    ui.sound.setAttribute('aria-label', soundEnabled ? 'Turn sound off' : 'Turn sound on');
    if (soundEnabled) ensureAudio();
    else stopAmbient();
    if (state.ambient && soundEnabled) startAmbient();
  });
  ui.ambient.addEventListener('click', () => {
    ensureAudio();
    state.ambient = !state.ambient;
    ui.ambient.classList.toggle('active', state.ambient);
    ui.ambient.setAttribute('aria-label', state.ambient ? 'Turn ambient sound off' : 'Turn ambient sound on');
    if (state.ambient && soundEnabled) startAmbient();
    else stopAmbient();
  });
  ui.volume.addEventListener('input', setVolume);
  for (const button of document.querySelectorAll('.speed-button')) {
    button.addEventListener('click', () => {
      state.speed = Number(button.dataset.speed);
      for (const option of document.querySelectorAll('.speed-button')) {
        option.setAttribute('aria-pressed', String(option === button));
      }
    });
  }

  resize();
  state.best = getBest();
  state.highest = state.mode === 'alphabet' ? 0 : 1;
  state.nextLevel = nextDropLevel();
  updateUI();
  requestAnimationFrame(render);
})();
