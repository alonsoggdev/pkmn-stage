/* Pantalla del proyector: recibe snapshots y eventos del servidor y los anima. */
(() => {
  const { TYPE_COLOR, TYPE_ES, STATUS_LABEL, STATUS_COLOR, el, sleep, poll, fmtClock, loadSprite, iconUrl } = PC;
  const $ = (id) => document.getElementById(id);
  const stage = $('stage');

  // Duraciones: deben coincidir con App\Pkmn\Table::DUR
  const DUR = { switch: 1500, move: 1300, damage: 900, heal: 800, item: 1100, revive: 1300, faint: 1500, status: 900, text: 1000, forme: 900, turn: 200, win: 0 };

  // ── escalado 1920×1080 ──
  function fit() {
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.setProperty('--s', s);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  }
  addEventListener('resize', fit); fit();

  // ── estado ──
  let skew = 0;                 // reloj servidor − reloj local
  let phase = 'idle';
  let battleId = null;          // startedAt del combate actual
  let endAt = 0;
  let timer = { p1: null, p2: null };
  let names = { p1: '', p2: '' };
  let board = null;
  let countdownEnd = 0;
  const queue = [];
  let playing = false;
  const now = () => Date.now() + skew;

  const SIDE = { p1: 'Left', p2: 'Right' }; // p1 a la izquierda (de espaldas), p2 a la derecha

  function show(view) {
    for (const v of document.querySelectorAll('.view')) v.classList.toggle('on', v.id === view);
  }

  // ───────────── snapshots ─────────────
  // Se llama en cada consulta (~2 veces por segundo): solo repinta lo que cambia.
  function onSnap(m) {
    skew = m.now - Date.now();
    document.title = m.cfg.title;
    $('idleTitle').textContent = m.cfg.title;
    $('lobbyTitle').textContent = m.cfg.title;
    $('lobbySub').textContent = m.cfg.subtitle;
    const prev = phase;
    phase = m.phase;
    const events = m.events || [];

    if (phase === 'idle') { resetBattle(); show('idle'); }
    else if (phase === 'lobby' || phase === 'countdown') {
      resetBattle();
      show('lobby');
      if (m.token && $('qr').dataset.token !== m.token) {
        $('qr').dataset.token = m.token;
        $('qr').innerHTML = '';
        const img = el('img'); img.alt = 'QR';
        img.src = `/screen/qr.svg${location.search}${location.search ? '&' : '?'}t=${m.token}`;
        $('qr').append(img);
      }
      renderSeats(m.seats, m.mode, phase === 'countdown' ? m.teamSize : 0);
      countdownEnd = m.countdownEnd;
      $('countdown').classList.toggle('on', phase === 'countdown');
      $('cdLabel').textContent = m.allReady ? 'EL COMBATE EMPIEZA EN' : 'ELIGIENDO EQUIPO…';
      $('lobbyRule').textContent = m.mode === 'pvp'
        ? '⚡ Los DOS primeros en escanear se enfrentan'
        : '⚡ Solo el PRIMERO en escanear juega contra el bot';
    } else if (phase === 'battle') {
      const b = m.battle;
      if (battleId !== b.startedAt) { // combate nuevo (o recarga de la página)
        battleId = b.startedAt;
        queue.length = 0;
        names = { p1: b.names[0], p2: b.names[1] };
        board = b.board;
        // Si vemos el combate desde el principio, partimos del tablero vacío y animamos la salida.
        const fromStart = b.board.turn <= 1 && events.some((e) => e.k === 'switch');
        if (fromStart) {
          for (const s of Object.values(board.sides)) {
            s.active = null;
            s.team.forEach((p) => { p.hp = 100; p.status = ''; p.fainted = false; });
          }
          board.turn = 0;
        }
        buildBattle();
        if (fromStart) { queue.push(...events); pump(); }
      } else if (events.length) {
        queue.push(...events); pump();
      }
      endAt = b.endAt;
      timer = b.timer;
      show('battle');
    } else if (phase === 'ended') {
      showResult(m.result);
    }
    if (prev !== phase && phase !== 'battle') queue.length = 0;
  }

  let seatsKey = '';
  function renderSeats(seats, mode, teamSize) {
    const key = JSON.stringify([seats, mode, teamSize]);
    if (key === seatsKey) return;
    seatsKey = key;
    const box = $('seats'); box.innerHTML = '';
    seats.forEach((s, i) => {
      const d = el('div', 'seat' + (s.taken ? ' taken' : '') + (s.bot ? ' bot' : ''));
      d.append(el('span', 'dot'));
      d.append(el('span', '', s.taken ? (s.bot ? `${s.name || 'Bot'} · rival` : s.name) : (mode === 'pvp' || i === 0 ? 'Esperando jugador…' : 'Bot')));
      if (teamSize && s.taken && !s.bot) d.append(el('span', 'pickst' + (s.ready ? ' ok' : ''), s.ready ? '✔ ¡LISTO!' : `${s.picked}/${teamSize}`));
      box.append(d);
    });
  }

  function resetBattle() { battleId = null; board = null; queue.length = 0; playing = false; timer = { p1: null, p2: null }; }

  // ───────────── construcción del combate ─────────────
  function buildBattle() {
    for (const side of ['p1', 'p2']) {
      const S = SIDE[side];
      $('t' + S).querySelector('.tname').textContent = names[side];
      renderPips(side);
      const mon = board.sides[side].team[board.sides[side].active];
      if (mon) setMon(side, mon, false); else clearMon(side);
    }
    $('turnNo').textContent = `TURNO ${board.turn}`;
    caption(board.turn ? '' : '¡Que empiece el combate!');
  }

  function renderPips(side) {
    const box = $('t' + SIDE[side]).querySelector('.pips'); box.innerHTML = '';
    const s = board.sides[side];
    s.team.forEach((m, i) => box.append(el('div', 'pip' + (m.fainted ? ' dead' : '') + (i === s.active && !m.fainted ? ' act' : ''))));
  }

  function clearMon(side) {
    const S = SIDE[side];
    $('mon' + S).classList.add('empty');
    $('hp' + S).style.visibility = 'hidden';
  }

  function setMon(side, mon, animate = true) {
    const S = SIDE[side];
    const wrap = $('mon' + S);
    const img = wrap.querySelector('img');
    wrap.classList.remove('empty', 'out', 'hit');
    img.style.opacity = '';
    loadSprite(img, mon.species, side === 'p1');
    img.onload = () => fitSprite(img, side);
    const hp = $('hp' + S);
    hp.style.visibility = 'visible';
    hp.querySelector('.nm').textContent = mon.species;
    hp.querySelector('.lv').textContent = `Nv ${mon.level}`;
    setHp(side, mon.hp, true);
    setStatus(side, mon.status);
    if (animate) { wrap.classList.remove('in'); void wrap.offsetWidth; wrap.classList.add('in'); }
  }

  // Escala cada sprite para que ocupe su caja sin salirse, sea un Diglett o un Wailord
  function fitSprite(img, side) {
    const box = side === 'p1' ? { w: 540, h: 380 } : { w: 440, h: 300 };
    const k = Math.max(1.5, Math.min(box.w / img.naturalWidth, box.h / img.naturalHeight, 5));
    img.parentElement.style.setProperty('--k', k.toFixed(2));
  }

  function setHp(side, pct, instant) {
    const hp = $('hp' + SIDE[side]);
    const bar = hp.querySelector('.bar i');
    if (instant) bar.style.transition = 'none';
    bar.style.width = pct + '%';
    bar.className = pct <= 20 ? 'low' : pct <= 50 ? 'mid' : '';
    if (instant) { void bar.offsetWidth; bar.style.transition = ''; }
    hp.querySelector('.pct').textContent = pct + '%';
  }

  function setStatus(side, st) {
    const tag = $('hp' + SIDE[side]).querySelector('.st');
    tag.style.display = st ? 'inline-block' : 'none';
    tag.textContent = STATUS_LABEL[st] || st;
    tag.style.background = STATUS_COLOR[st] || '#888';
  }

  function caption(text, tone) {
    const c = $('caption');
    c.className = 'caption' + (tone ? ' ' + tone : '');
    c.innerHTML = ''; c.append(el('span', '', text));
  }

  function anim(side, cls, ms = 700) {
    const w = $('mon' + SIDE[side]);
    w.classList.remove(cls); void w.offsetWidth; w.classList.add(cls);
    setTimeout(() => w.classList.remove(cls), ms);
  }

  function floater(side, text, cls) {
    const w = $('mon' + SIDE[side]).getBoundingClientRect();
    const st = stage.getBoundingClientRect();
    const k = st.width / 1920;
    const f = el('div', 'floater' + (cls ? ' ' + cls : ''), text);
    f.style.left = ((w.left - st.left) / k + w.width / 2 - 70) + 'px';
    f.style.top = ((w.top - st.top) / k + 20) + 'px';
    $('floaters').append(f);
    setTimeout(() => f.remove(), 1300);
  }

  function banner(move, type) {
    const b = $('banner');
    b.style.setProperty('--c', TYPE_COLOR[type] || '#ff3d81');
    b.querySelector('span').textContent = move;
    b.classList.remove('go'); void b.offsetWidth; b.classList.add('go');
  }

  // Centro del Pokémon de un lado, en coordenadas del campo (1920×1080)
  function monCenter(side) {
    const cv = $('fxc').getBoundingClientRect();
    const r = $('mon' + SIDE[side]).getBoundingClientRect();
    const k = cv.width / 1920;
    return { x: (r.left - cv.left + r.width / 2) / k, y: (r.top - cv.top + r.height * .62) / k };
  }

  // Efectos especiales del ataque. Mira los eventos siguientes para saber si falló o era sobre sí mismo.
  function moveFx(e) {
    if (!window.FX) return;
    const foe = e.side === 'p1' ? 'p2' : 'p1';
    const next = [];
    for (const x of queue) { if (x.k === 'move' || x.k === 'turn') break; next.push(x); }
    const missed = next.length > 0 && next[0].k === 'text' && /falló|protegi|no afecta|no había/i.test(next[0].msg);
    const hitsFoe = next.some((x) => x.k === 'damage' && x.side === foe) || (next.some((x) => x.k === 'status' && x.side === foe));
    if (e.cat === 'Status' && !hitsFoe) {
      anim(e.side, 'buff');
      FX.aura({ at: monCenter(e.side), type: e.type });
      return;
    }
    FX.attack({ from: monCenter(e.side), to: monCenter(foe), type: e.type, cat: e.cat, missed });
  }

  function bump(cls) { stage.classList.remove(cls); void stage.offsetWidth; stage.classList.add(cls); setTimeout(() => stage.classList.remove(cls), 500); }

  // ───────────── reproducción de eventos ─────────────
  async function play(e) {
    switch (e.k) {
      case 'switch': {
        const mon = { species: e.species, level: e.level, hp: e.hp, status: e.status };
        board.sides[e.side].team.forEach((m) => { if (m.species === e.species) Object.assign(m, mon); });
        setMon(e.side, mon);
        board.sides[e.side].active = board.sides[e.side].team.findIndex((m) => m.species === e.species);
        renderPips(e.side);
        caption(e.drag ? `¡${e.species} fue arrastrado al combate!` : `¡${e.trainer} saca a ${e.species}!`);
        break;
      }
      case 'move': {
        caption(e.msg);
        banner(e.move, e.type);
        anim(e.side, e.side === 'p1' ? 'lunge-l' : 'lunge-r');
        moveFx(e);
        break;
      }
      case 'damage': {
        const diff = e.prev - e.hp;
        setHp(e.side, e.hp);
        anim(e.side, 'hit', 600);
        if (diff > 0) floater(e.side, `-${diff}%`);
        if (diff >= 30) bump('shake');
        if (e.from && !/^(move|\[)/.test(e.from)) caption(`${e.from.replace(/^(item|ability): /, '')} le hace daño`, 'meh');
        break;
      }
      case 'item':
        caption(e.msg, 'good');
        if (window.FX && board.sides[e.side].active === e.slot) FX.aura({ at: monCenter(e.side), type: 'Fairy' });
        break;
      case 'revive': {
        const mon = board.sides[e.side].team[e.slot];
        if (mon) { mon.fainted = false; mon.hp = e.hp; }
        renderPips(e.side);
        caption(e.msg, 'good');
        break;
      }
      case 'heal': setHp(e.side, e.hp); floater(e.side, '+', 'heal'); caption(e.msg); break;
      case 'faint': {
        caption(e.msg, 'meh');
        const w = $('mon' + SIDE[e.side]);
        w.classList.remove('in'); void w.offsetWidth; w.classList.add('out');
        board.sides[e.side].team[board.sides[e.side].active].fainted = true;
        renderPips(e.side);
        $('hp' + SIDE[e.side]).style.visibility = 'hidden';
        bump('flash');
        break;
      }
      case 'status': setStatus(e.side, e.status); caption(e.msg, e.status ? 'meh' : 'good'); break;
      case 'forme': {
        const mon = board.sides[e.side].team[board.sides[e.side].active];
        if (mon) { mon.species = e.species; const fi = $('mon' + SIDE[e.side]).querySelector('img'); loadSprite(fi, e.species, e.side === 'p1'); fi.onload = () => fitSprite(fi, e.side); $('hp' + SIDE[e.side]).querySelector('.nm').textContent = e.species; }
        caption(e.msg);
        break;
      }
      case 'text':
        caption(e.msg, e.tone);
        if (e.tone === 'good' && /eficaz|crítico/i.test(e.msg)) { bump('shake'); }
        break;
      case 'turn': board.turn = e.n; $('turnNo').textContent = `TURNO ${e.n}`; break;
      default: break;
    }
    await sleep(DUR[e.k] ?? 600);
  }

  async function pump() {
    if (playing) return;
    playing = true;
    while (queue.length) {
      const e = queue.shift();
      try { await play(e); } catch (err) { console.error(err); }
    }
    playing = false;
  }

  // ───────────── relojes y temporizadores ─────────────
  function tick() {
    if (phase === 'battle') {
      const left = endAt - now();
      $('clock').textContent = fmtClock(left);
      $('clock').parentElement.classList.toggle('warn', left < 90000);
      const idle = !playing && !queue.length;
      for (const side of ['p1', 'p2']) {
        const box = $('tm' + SIDE[side]);
        const t = timer[side];
        const label = box.querySelector('small'); const val = box.querySelector('b');
        label.textContent = names[side];
        box.className = 'tm';
        if (!t) { val.textContent = '—'; continue; }
        if (!t.human) { box.classList.add('bot'); val.textContent = t.chosen ? '✔' : 'BOT…'; if (t.chosen) box.classList.add('ready'); continue; }
        if (t.chosen) { box.classList.add('ready'); val.textContent = '¡LISTO!'; continue; }
        const secs = Math.max(0, Math.ceil((t.deadline - now()) / 1000));
        box.classList.add('think');
        if (!idle) { val.textContent = '…'; continue; }
        if (secs <= 5) box.classList.add('urgent');
        val.textContent = secs + 's';
      }
    } else if (phase === 'countdown') {
      $('cdNum').textContent = Math.max(0, Math.ceil((countdownEnd - now()) / 1000));
    }
  }

  // ───────────── resultado ─────────────
  let resultKey = '';
  function showResult(r) {
    show('result');
    queue.length = 0;
    const key = JSON.stringify(r);
    if (key === resultKey) return; // ya pintado: no reiniciar el confeti
    resultKey = key;
    const tie = r.winnerSeat == null;
    $('resKicker').textContent = r.reason === 'time' ? '¡TIEMPO AGOTADO!' : 'FIN DEL COMBATE';
    $('resWinner').textContent = tie ? '¡EMPATE!' : r.winnerName;
    $('resSub').textContent = tie || r.mode === 'demo' ? ''
      : r.reason === 'time' ? 'gana por vida restante'
        : r.humanWon ? '¡el público gana!' : 'gana el rival… ¡la próxima será!';
    const box = $('resTeams'); box.innerHTML = '';
    r.names.forEach((n, i) => {
      const t = el('div', 'resTeam'); t.append(el('h4', '', n));
      const icons = el('div', 'icons');
      r.teams[i].forEach((m) => {
        const im = el('img', m.fainted ? 'dead' : '');
        im.onerror = () => { // algunos Pokémon no tienen icono "dex": probamos el sprite estático
          if (!im.dataset.f) { im.dataset.f = 1; im.src = PC.spriteUrls(m.species, false)[1]; } else im.style.visibility = 'hidden';
        };
        im.src = iconUrl(m.species); icons.append(im);
      });
      t.append(icons); box.append(t);
    });
    confetti(!tie && r.humanWon);
  }

  function confetti(on) {
    const c = $('confetti'); c.innerHTML = '';
    if (!on) return;
    const colors = ['#ff3d81', '#28e0ff', '#ffd23f', '#3ddc84', '#fff'];
    for (let i = 0; i < 90; i++) {
      const p = el('i');
      p.style.left = Math.random() * 100 + '%';
      p.style.background = colors[i % colors.length];
      p.style.animationDuration = 2.5 + Math.random() * 3 + 's';
      p.style.animationDelay = -Math.random() * 5 + 's';
      c.append(p);
    }
  }

  // ───────────── red ─────────────
  let lastId = -1; // -1: recién llegados, no queremos eventos viejos
  poll(() => `/api/screen${location.search}${location.search ? '&' : '?'}after=${lastId}`, {
    every: 450,
    onOk: () => $('conn').classList.remove('on'),
    onFail: (err) => {
      $('conn').textContent = err.status === 401 ? 'Falta la clave: abre la URL desde el panel' : 'Reconectando…';
      $('conn').classList.add('on');
    },
    onData: (m) => { onSnap(m); lastId = m.lastId; },
  });
  show('idle');
  setInterval(tick, 150); // setInterval (no rAF) para que siga vivo aunque la pestaña quede en segundo plano
})();
