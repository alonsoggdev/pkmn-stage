// Efectos especiales de los ataques en el proyector.
// Un canvas encima del campo con partículas; cada tipo tiene su propia receta.
//   FX.attack({ from:{x,y}, to:{x,y}, type, cat, missed })
//   FX.aura({ at:{x,y}, type })
(() => {
  const W = 1920, H = 1080;
  let cv, cx, parts = [], emitters = [], bolts = [], tints = [], last = 0, running = false;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[(Math.random() * a.length) | 0];
  const lerp = (a, b, t) => a + (b - a) * t;

  // Paleta y forma de las partículas de cada tipo
  const T = {
    Fire:     { c: ['#ffdf5e', '#ff9a1f', '#ff4d1a', '#ff2a00'], shape: 'flame', glow: 1 },
    Water:    { c: ['#bfe9ff', '#4fb4ff', '#1d6fff'], shape: 'drop', glow: .6, grav: 900 },
    Electric: { c: ['#fff7a8', '#ffe500', '#fff'], shape: 'spark', glow: 1, bolts: true },
    Grass:    { c: ['#9cff6b', '#3fcf3f', '#1e9a3a'], shape: 'leaf', glow: .3 },
    Ice:      { c: ['#ffffff', '#c9f6ff', '#79e2ff'], shape: 'shard', glow: .8 },
    Psychic:  { c: ['#ff8fd1', '#ff4fa8', '#d64fff'], shape: 'ring', glow: .9 },
    Ghost:    { c: ['#b58cff', '#6a3fd1', '#2b1650'], shape: 'orb', glow: .8, swirl: true },
    Dark:     { c: ['#5a4a6e', '#2d2238', '#a07cff'], shape: 'orb', glow: .4, swirl: true },
    Poison:   { c: ['#d48bff', '#a03fe0', '#6e1fa8'], shape: 'bubble', glow: .5 },
    Ground:   { c: ['#e0b56a', '#b5833c', '#7a5426'], shape: 'rock', glow: 0, from: 'below' },
    Rock:     { c: ['#cdb68a', '#9c8457', '#6b5a3a'], shape: 'rock', glow: 0, from: 'above' },
    Flying:   { c: ['#ffffff', '#d8ecff', '#a9cfff'], shape: 'streak', glow: .5 },
    Bug:      { c: ['#d4f55a', '#9fcf1f', '#6c9a10'], shape: 'dot', glow: .4, swirl: true },
    Dragon:   { c: ['#a98bff', '#6f5bff', '#ff5bd1', '#5bd8ff'], shape: 'spark', glow: 1, beam: true },
    Fairy:    { c: ['#fff0fa', '#ffb3e6', '#ff7ad1'], shape: 'star', glow: 1 },
    Steel:    { c: ['#ffffff', '#d5dde8', '#8fa0b5'], shape: 'spark', glow: .8 },
    Fighting: { c: ['#ffd27a', '#ff8a3d', '#e0451f'], shape: 'spark', glow: .7 },
    Normal:   { c: ['#ffffff', '#fff4d6', '#ffd98a'], shape: 'spark', glow: .6 },
  };
  const style = (type) => T[type] || T.Normal;

  function init() {
    if (cv) return true;
    cv = document.getElementById('fxc');
    if (!cv) return false;
    cx = cv.getContext('2d');
    return true;
  }

  function loop(ts) {
    const dt = Math.min(0.05, (ts - (last || ts)) / 1000);
    last = ts;
    cx.clearRect(0, 0, W, H);

    for (const e of emitters) e.step(dt);
    emitters = emitters.filter((e) => !e.done);

    // Destellos de color de pantalla completa
    for (const t of tints) {
      t.age += dt;
      const a = t.alpha * Math.max(0, 1 - t.age / t.life);
      cx.fillStyle = t.color; cx.globalAlpha = a; cx.fillRect(0, 0, W, H);
    }
    tints = tints.filter((t) => t.age < t.life);
    cx.globalAlpha = 1;

    cx.globalCompositeOperation = 'lighter';
    for (const b of bolts) drawBolt(b, dt);
    bolts = bolts.filter((b) => b.age < b.life);

    for (const p of parts) {
      p.age += dt;
      p.vx += (p.ax || 0) * dt; p.vy += (p.ay || 0) * dt;
      if (p.drag) { p.vx *= 1 - p.drag * dt; p.vy *= 1 - p.drag * dt; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.rot += (p.vr || 0) * dt;
      draw(p);
    }
    parts = parts.filter((p) => p.age < p.life);
    cx.globalCompositeOperation = 'source-over';

    if (parts.length || emitters.length || bolts.length || tints.length) requestAnimationFrame(loop);
    else { running = false; last = 0; cx.clearRect(0, 0, W, H); }
  }

  function kick() { if (!running) { running = true; requestAnimationFrame(loop); } }

  function add(p) {
    parts.push({ rot: 0, age: 0, glow: 0, grow: 0, ...p });
    if (parts.length > 1400) parts.splice(0, parts.length - 1400);
  }

  function draw(p) {
    const k = p.age / p.life;
    const a = (p.fadeIn && k < .15 ? k / .15 : 1) * Math.max(0, 1 - k) ** (p.fadePow || 1);
    const s = Math.max(0.1, p.size * (1 + p.grow * k));
    cx.save();
    cx.globalAlpha = a;
    cx.translate(p.x, p.y);
    cx.rotate(p.rot);
    if (p.glow) { cx.shadowColor = p.color; cx.shadowBlur = 24 * p.glow; }
    cx.fillStyle = p.color; cx.strokeStyle = p.color;
    switch (p.shape) {
      case 'flame': {
        const g = cx.createRadialGradient(0, 0, 0, 0, 0, s);
        g.addColorStop(0, '#fff6c8'); g.addColorStop(.35, p.color); g.addColorStop(1, 'rgba(255,40,0,0)');
        cx.fillStyle = g; cx.beginPath(); cx.arc(0, 0, s, 0, 7); cx.fill();
        break;
      }
      case 'drop':
        cx.rotate(Math.atan2(p.vy, p.vx) - p.rot + Math.PI / 2);
        cx.beginPath(); cx.moveTo(0, -s * 1.6); cx.quadraticCurveTo(s, 0, 0, s); cx.quadraticCurveTo(-s, 0, 0, -s * 1.6); cx.fill();
        break;
      case 'spark':
        cx.rotate(Math.atan2(p.vy, p.vx) - p.rot);
        cx.fillRect(-s * 2, -s / 4, s * 4, s / 2);
        break;
      case 'leaf':
        cx.beginPath(); cx.ellipse(0, 0, s * 1.4, s * .6, 0, 0, 7); cx.fill();
        cx.strokeStyle = 'rgba(0,60,0,.5)'; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(-s * 1.3, 0); cx.lineTo(s * 1.3, 0); cx.stroke();
        break;
      case 'shard':
        cx.beginPath(); cx.moveTo(0, -s * 1.8); cx.lineTo(s * .55, 0); cx.lineTo(0, s * 1.8); cx.lineTo(-s * .55, 0); cx.closePath(); cx.fill();
        break;
      case 'ring':
        cx.lineWidth = Math.max(2, 10 * (1 - k)); cx.beginPath(); cx.arc(0, 0, s, 0, 7); cx.stroke();
        break;
      case 'orb': {
        const g = cx.createRadialGradient(0, 0, 0, 0, 0, s);
        g.addColorStop(0, p.color); g.addColorStop(1, 'rgba(0,0,0,0)');
        cx.fillStyle = g; cx.beginPath(); cx.arc(0, 0, s, 0, 7); cx.fill();
        break;
      }
      case 'bubble':
        cx.lineWidth = 4; cx.globalAlpha = a * .9; cx.beginPath(); cx.arc(0, 0, s, 0, 7); cx.stroke();
        cx.globalAlpha = a * .35; cx.fill();
        cx.globalAlpha = a; cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(-s * .35, -s * .35, s * .2, 0, 7); cx.fill();
        break;
      case 'rock':
        cx.beginPath();
        for (let i = 0; i < 7; i++) { const an = (i / 7) * Math.PI * 2, r = s * (0.75 + ((i * 37) % 5) / 10); cx.lineTo(Math.cos(an) * r, Math.sin(an) * r); }
        cx.closePath(); cx.fill();
        cx.strokeStyle = 'rgba(0,0,0,.35)'; cx.lineWidth = 3; cx.stroke();
        break;
      case 'streak':
        cx.rotate(Math.atan2(p.vy, p.vx) - p.rot);
        cx.lineWidth = s / 3; cx.lineCap = 'round';
        cx.beginPath(); cx.moveTo(-s * 3, 0); cx.quadraticCurveTo(0, -s * .8, s * 3, 0); cx.stroke();
        break;
      case 'star':
        cx.beginPath();
        for (let i = 0; i < 10; i++) { const an = (i / 10) * Math.PI * 2, r = i % 2 ? s * .4 : s; cx.lineTo(Math.cos(an) * r, Math.sin(an) * r); }
        cx.closePath(); cx.fill();
        break;
      case 'burst': {
        // Estrella de impacto
        cx.beginPath();
        for (let i = 0; i < 16; i++) { const an = (i / 16) * Math.PI * 2, r = i % 2 ? s * .45 : s; cx.lineTo(Math.cos(an) * r, Math.sin(an) * r); }
        cx.closePath(); cx.fill();
        break;
      }
      case 'slash':
        cx.lineWidth = 14 * (1 - k) + 2; cx.lineCap = 'round';
        cx.beginPath(); cx.moveTo(-s, -s * .2); cx.quadraticCurveTo(0, s * .25, s, -s * .2); cx.stroke();
        break;
      default:
        cx.beginPath(); cx.arc(0, 0, s, 0, 7); cx.fill();
    }
    cx.restore();
  }

  // Rayo en zigzag que se redibuja cada pocos frames
  function bolt(a, b, color, life = .45, width = 8) {
    bolts.push({ a, b, color, life, width, age: 0, pts: null, t: 0 });
  }
  function drawBolt(b, dt) {
    b.age += dt; b.t -= dt;
    if (!b.pts || b.t <= 0) {
      b.t = .05; b.pts = [b.a];
      const n = 12;
      const dx = b.b.x - b.a.x, dy = b.b.y - b.a.y, len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
      for (let i = 1; i < n; i++) { const o = rnd(-1, 1) * len * .06; b.pts.push({ x: b.a.x + dx * i / n + nx * o, y: b.a.y + dy * i / n + ny * o }); }
      b.pts.push(b.b);
    }
    const a = Math.max(0, 1 - b.age / b.life);
    cx.save();
    cx.shadowColor = b.color; cx.shadowBlur = 40; cx.lineJoin = 'round';
    for (const [w, col] of [[b.width * 2.5, b.color], [b.width, '#fff']]) {
      cx.globalAlpha = a; cx.strokeStyle = col; cx.lineWidth = w;
      cx.beginPath(); b.pts.forEach((p, i) => (i ? cx.lineTo(p.x, p.y) : cx.moveTo(p.x, p.y))); cx.stroke();
    }
    cx.restore();
  }

  function tint(color, alpha = .22, life = .35) { tints.push({ color, alpha, life, age: 0 }); }

  // Programa una función a los `ms` milisegundos, dentro del bucle
  function at(ms, fn) {
    let t = 0;
    emitters.push({ step(dt) { t += dt * 1000; if (!this.done && t >= ms) { this.done = true; fn(); } } });
  }
  // Ejecuta fn(progreso, dt) cada frame entre t0 y t1 ms
  function during(t0, t1, fn) {
    let t = 0;
    emitters.push({ step(dt) { t += dt * 1000; if (t >= t0) fn(Math.min(1, (t - t0) / (t1 - t0)), dt); if (t >= t1) this.done = true; } });
  }

  // Una partícula del tipo, con velocidad dada
  function particle(S, x, y, vx, vy, extra = {}) {
    const shape = extra.shape || S.shape;
    const base = { Fire: 34, Water: 12, Electric: 9, Grass: 14, Ice: 14, Psychic: 20, Ghost: 34, Dark: 38, Poison: 14, Ground: 18, Rock: 22, Flying: 16, Bug: 7, Dragon: 10, Fairy: 14, Steel: 9, Fighting: 10, Normal: 10 };
    add({
      x, y, vx, vy, color: pick(S.c), shape, glow: S.glow,
      size: extra.size ?? (base[S.name] || 12) * rnd(.7, 1.3),
      life: extra.life ?? rnd(.45, .8),
      ay: extra.ay ?? (S.grav && shape === 'drop' ? S.grav : 0),
      vr: extra.vr ?? (['leaf', 'shard', 'rock', 'star'].includes(shape) ? rnd(-10, 10) : 0),
      rot: rnd(0, 6.3), grow: extra.grow ?? (shape === 'flame' ? -.6 : shape === 'orb' ? .6 : 0),
      drag: extra.drag ?? 0, fadeIn: extra.fadeIn, fadePow: extra.fadePow,
    });
  }

  // Explosión en el objetivo
  function burst(S, to, power = 1) {
    const n = Math.round(46 * power);
    for (let i = 0; i < n; i++) {
      const an = rnd(0, Math.PI * 2), sp = rnd(220, 900) * power;
      let vx = Math.cos(an) * sp, vy = Math.sin(an) * sp;
      if (S.name === 'Fire') vy -= 300;
      if (S.name === 'Poison') { vx *= .4; vy = -rnd(150, 450); }
      particle(S, to.x + rnd(-20, 20), to.y + rnd(-20, 20), vx, vy, { drag: 2.2 });
    }
    // Estrella de impacto y onda
    add({ x: to.x, y: to.y, vx: 0, vy: 0, shape: 'burst', color: '#fff', size: 120 * power, grow: .5, life: .22, glow: 1, rot: rnd(0, 1) });
    add({ x: to.x, y: to.y, vx: 0, vy: 0, shape: 'ring', color: S.c[1], size: 40, grow: 6 * power, life: .45, glow: 1 });
    if (S.name === 'Psychic') for (let i = 0; i < 4; i++) at(i * 90, () => add({ x: to.x, y: to.y, vx: 0, vy: 0, shape: 'ring', color: pick(S.c), size: 30, grow: 9, life: .6, glow: 1 }));
    if (S.bolts) for (let i = 0; i < 4; i++) bolt(to, { x: to.x + rnd(-260, 260), y: to.y + rnd(-220, 220) }, '#ffe500', .3, 5);
    tint(S.c[1], .18 * power, .35);
  }

  // Ataque especial: proyectil/chorro desde el atacante
  function projectile(S, from, to) {
    const dur = 560;
    if (S.bolts) { // rayo directo
      at(120, () => { bolt(from, to, '#ffe500', .5, 10); bolt(from, to, '#fff8a0', .4, 5); });
      during(120, 560, () => { if (Math.random() < .6) particle(S, lerp(from.x, to.x, Math.random()), lerp(from.y, to.y, Math.random()), rnd(-300, 300), rnd(-300, 300), { life: .3 }); });
      return dur;
    }
    if (S.beam) { // rayo gordo
      during(0, 620, (k) => {
        const head = Math.min(1, k * 1.8);
        for (let i = 0; i < 10; i++) {
          const t = Math.random() * head;
          particle(S, lerp(from.x, to.x, t) + rnd(-14, 14), lerp(from.y, to.y, t) + rnd(-14, 14), rnd(-60, 60), rnd(-60, 60), { shape: 'orb', size: rnd(20, 44), life: .28, grow: -.3 });
        }
      });
      return 600;
    }
    if (S.from === 'above' || S.from === 'below') return 0; // rocas: van directas al objetivo
    // Chorro de partículas que viaja del atacante al objetivo
    const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy);
    const speed = len / (dur / 1000), T = dur / 1000, G = 840;
    during(0, dur - 80, (k) => {
      const n = S.name === 'Fire' ? 5 : S.name === 'Water' ? 4 : 3;
      for (let i = 0; i < n; i++) {
        let vx = dx / len * speed * rnd(.9, 1.15), vy = dy / len * speed * rnd(.9, 1.15) - (S.grav ? G * T / 2 : 0);
        if (S.swirl) { vx += rnd(-160, 160); vy += rnd(-160, 160); }
        particle(S, from.x + rnd(-16, 16), from.y + rnd(-16, 16), vx, vy, { life: len / speed * rnd(.95, 1.05), ay: S.grav ? G : 0, fadePow: .3 });
      }
    });
    return dur;
  }

  // Ataque físico: golpe/zarpazo en el objetivo
  function strike(S, to) {
    const n = S.name === 'Flying' ? 4 : 3;
    for (let i = 0; i < n; i++) {
      at(i * 70, () => add({ x: to.x + rnd(-40, 40), y: to.y + rnd(-40, 40), vx: 0, vy: 0, shape: S.name === 'Flying' ? 'streak' : 'slash', color: i % 2 ? '#fff' : S.c[1], size: rnd(110, 160), life: .3, glow: 1, rot: rnd(-1.2, 1.2) + (i - 1) * .5 }));
    }
    if (S.name === 'Electric') at(0, () => bolt({ x: to.x + rnd(-80, 80), y: 0 }, to, '#ffe500', .45, 10));
    return 260;
  }

  function rocks(S, to) {
    const above = S.from === 'above';
    for (let i = 0; i < 12; i++) {
      at(i * 35, () => {
        const x = to.x + rnd(-170, 170);
        if (above) particle(S, x, to.y - rnd(500, 700), rnd(-40, 40), rnd(1300, 1600), { life: .42, size: rnd(18, 34) });
        else particle(S, x, to.y + 180, rnd(-200, 200), -rnd(900, 1400), { ay: 2600, life: .7, size: rnd(14, 30) });
      });
    }
    return 380;
  }

  function attack({ from, to, type, cat, missed }) {
    if (!init()) return;
    const S = { ...style(type), name: T[type] ? type : 'Normal' };
    let hitAt;
    if (S.from && cat !== 'Status') hitAt = rocks(S, to);
    else if (cat === 'Physical') hitAt = strike(S, to);
    else hitAt = projectile(S, from, to);
    if (!missed) at(hitAt, () => burst(S, to, cat === 'Physical' ? .85 : 1));
    else at(hitAt, () => { for (let i = 0; i < 12; i++) particle(S, to.x + rnd(-60, 60), to.y + rnd(-60, 60), rnd(-200, 200), rnd(-200, 200), { life: .3 }); });
    kick();
  }

  // Movimientos de estado sobre uno mismo: aura que sube
  function aura({ at: p, type }) {
    if (!init()) return;
    const S = { ...style(type), name: T[type] ? type : 'Normal' };
    add({ x: p.x, y: p.y, vx: 0, vy: 0, shape: 'ring', color: S.c[0], size: 60, grow: 4, life: .6, glow: 1 });
    during(0, 700, () => {
      for (let i = 0; i < 3; i++) {
        const an = rnd(0, Math.PI * 2), r = rnd(80, 170);
        particle(S, p.x + Math.cos(an) * r, p.y + 120 + Math.sin(an) * r * .3, 0, -rnd(250, 520), { shape: S.shape === 'flame' ? 'flame' : 'star', size: rnd(8, 16), life: rnd(.5, .8), fadeIn: true });
      }
    });
    tint(S.c[1], .1, .5);
    kick();
  }

  window.FX = { attack, aura };
})();
