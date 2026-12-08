/* Mando del móvil: elegir ataque o cambio de Pokémon. */
(() => {
  const { TYPE_COLOR, TYPE_ES, el, poll, post, fmtClock, iconUrl } = PC;
  const $ = (id) => document.getElementById(id);

  let me = null;          // último estado 'you'
  let req = null;         // petición actual (null si no hay que elegir)
  let reqKey = '';        // para no repintar la misma petición en cada consulta
  let skew = 0;
  let endAt = 0;
  let lastId = -1;
  const now = () => Date.now() + skew;

  function view(id) { for (const v of document.querySelectorAll('.view')) v.classList.toggle('on', v.id === id); }
  function msg(title, text) { $('msgTitle').textContent = title; $('msgText').textContent = text || ''; $('msgText').className = 'muted'; view('vMsg'); }

  const MSGS = {
    full: ['¡Ya hay jugadores!', 'Otra persona ha escaneado antes que tú. Mira la pantalla y anímales 👏'],
    none: ['Ahora no hay partida', 'Cuando abramos el siguiente combate, escanea el QR de la pantalla.'],
    expired: ['QR caducado', 'Ese código ya no vale. Escanea el que sale ahora en la pantalla.'],
    kicked: ['No puedes entrar', 'Prueba con el siguiente combate.'],
    noqr: ['Escanea el QR', 'Para sentarte, escanea el código QR de la pantalla.'],
  };

  // ───────────── estado ─────────────
  function onYou(m) {
    me = m;
    if (m.seat == null) { PICK.leave(); const [t, x] = MSGS[m.reason] || MSGS.none; return msg(t, x); }
    if (m.phase === 'countdown') {
      view('vPick');
      PICK.update(m, now);
      return;
    }
    PICK.leave();
    if (m.phase === 'lobby') {
      view('vLobby');
      $('lobbyName').textContent = m.name;
      $('nameForm').classList.toggle('hidden', !m.allowNames);
      $('lobbyText').textContent = m.mode === 'pvp' ? 'Esperando al otro jugador…' : 'Esperando a que empiece…';
      return;
    }
    if (m.phase === 'battle') {
      view('vBattle');
      endAt = m.endAt;
      if (m.board) renderBoard(m.board, m.seat);
      $('opp').textContent = `vs ${m.opponent || ''}`;
      return;
    }
    if (m.phase === 'ended' && m.result) {
      view('vEnd');
      const r = m.result;
      $('endTitle').textContent = r.youWon === true ? '¡HAS GANADO!' : r.youWon === false ? 'Has perdido' : 'Empate';
      $('endText').textContent = r.youWon === true ? '¡Ovación para ti! 🎉' : r.youWon === false ? '¡Buen combate!' : '';
      return;
    }
    msg('¡Gracias por jugar!', 'Nos vemos en el siguiente combate.');
  }

  function renderBoard(board, seat) {
    const mine = board.sides[seat === 0 ? 'p1' : 'p2'];
    const foe = board.sides[seat === 0 ? 'p2' : 'p1'];
    for (const [box, s] of [[$('meBox'), mine], [$('foeBox'), foe]]) {
      const mon = s.active != null ? s.team[s.active] : null;
      box.querySelector('b').textContent = mon ? mon.species : '—';
      const bar = box.querySelector('.hp i');
      const hp = mon ? mon.hp : 0;
      bar.style.width = hp + '%'; bar.className = hp <= 20 ? 'low' : hp <= 50 ? 'mid' : '';
    }
  }

  function renderRequest(r) {
    req = r;
    const moves = $('moves'); moves.innerHTML = '';
    const team = $('team'); team.innerHTML = '';
    const sw = r.kind === 'switch';
    $('prompt').textContent = sw ? 'Elige tu siguiente Pokémon' : '¿Qué hace tu Pokémon?';
    $('prompt').className = 'prompt go';
    $('swToggle').classList.toggle('hidden', sw || !r.canSwitch);
    team.classList.toggle('open', sw);

    if (!sw) {
      for (const m of r.moves) {
        const b = el('button', 'mv'); b.disabled = m.disabled && !r.struggle;
        b.style.setProperty('--c', TYPE_COLOR[m.type] || '#666');
        b.append(el('div', 'n', m.name));
        const t = el('div', 't');
        t.append(el('span', '', TYPE_ES[m.type] || m.type));
        t.append(el('span', '', `PP ${m.pp}/${m.maxpp}`));
        b.append(t);
        b.onclick = () => choose({ kind: 'move', index: m.i });
        moves.append(b);
      }
    }
    for (const p of r.team) {
      const b = el('button', 'sw' + (p.active ? ' cur' : ''));
      b.disabled = p.fainted || p.active || !r.canSwitch;
      const im = el('img');
      im.onerror = () => { if (!im.dataset.f) { im.dataset.f = 1; im.src = PC.spriteUrls(p.species, false)[1]; } else im.style.visibility = 'hidden'; };
      im.src = iconUrl(p.species); b.append(im);
      const info = el('div', 'info'); info.append(el('b', '', p.species + (p.fainted ? ' ✖' : '')));
      const hp = el('div', 'hp'); const bar = el('i'); bar.style.width = p.hp + '%'; bar.className = p.hp <= 20 ? 'low' : p.hp <= 50 ? 'mid' : ''; hp.append(bar);
      info.append(hp); b.append(info);
      b.onclick = () => choose({ kind: 'switch', index: p.i });
      team.append(b);
    }
    renderBag(r);
    if (navigator.vibrate) navigator.vibrate(120);
  }

  // Mochila: primero el objeto, luego a qué Pokémon se le aplica.
  function renderBag(r, item) {
    const bag = $('bag'); bag.innerHTML = '';
    const items = (r.bag || []).filter((it) => it.count > 0);
    $('bagToggle').classList.toggle('hidden', r.kind !== 'move' || !items.some((it) => it.targets.length));
    if (r.kind !== 'move') { bag.classList.remove('open'); return; }
    if (!item) {
      for (const it of items) {
        const b = el('button', 'sw it'); b.disabled = !it.targets.length;
        const info = el('div', 'info');
        info.append(el('b', '', `${it.name} ×${it.count}`));
        info.append(el('small', '', it.desc));
        b.append(info);
        b.onclick = () => renderBag(r, it);
        bag.append(b);
      }
      return;
    }
    const back = el('button', 'sw back', `← ${item.name}: ¿en quién?`);
    back.onclick = () => renderBag(r);
    bag.append(back);
    for (const p of r.team.filter((p) => item.targets.includes(p.i))) {
      const b = el('button', 'sw');
      const im = el('img');
      im.onerror = () => { if (!im.dataset.f) { im.dataset.f = 1; im.src = PC.spriteUrls(p.species, false)[1]; } else im.style.visibility = 'hidden'; };
      im.src = iconUrl(p.species); b.append(im);
      const info = el('div', 'info'); info.append(el('b', '', p.species + (p.fainted ? ' ✖' : '')));
      const hp = el('div', 'hp'); const bar = el('i'); bar.style.width = p.hp + '%'; bar.className = p.hp <= 20 ? 'low' : p.hp <= 50 ? 'mid' : ''; hp.append(bar);
      info.append(hp); b.append(info);
      b.onclick = () => choose({ kind: 'item', index: item.i, target: p.i });
      bag.append(b);
    }
  }

  function waiting(text) {
    req = null;
    $('moves').innerHTML = ''; $('team').innerHTML = ''; $('team').classList.remove('open');
    $('swToggle').classList.add('hidden');
    $('bag').innerHTML = ''; $('bag').classList.remove('open'); $('bagToggle').classList.add('hidden');
    $('prompt').textContent = text || 'Mira la pantalla…'; $('prompt').className = 'prompt';
    $('tbar').style.width = '0';
  }

  async function choose(c) {
    if (!req) return;
    waiting('¡Listo! Esperando al rival…');
    if (navigator.vibrate) navigator.vibrate(40);
    const r = await post('/api/play/choose', c);
    if (!r.ok) reqKey = ''; // no valió: se volverá a mostrar en la siguiente consulta
  }

  // ───────────── eventos de UI ─────────────
  $('swToggle').onclick = () => { $('bag').classList.remove('open'); $('team').classList.toggle('open'); };
  $('bagToggle').onclick = () => { if (req) renderBag(req); $('team').classList.remove('open'); if ($('bag').classList.toggle('open')) $('bagToggle').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  $('nameForm').onsubmit = (e) => { e.preventDefault(); post('/api/play/name', { name: $('nameInput').value }); $('nameInput').blur(); };

  // ───────────── reloj ─────────────
  setInterval(() => {
    if (me && me.phase === 'countdown') $('lobbyCd').textContent = Math.max(0, Math.ceil((me.countdownEnd - now()) / 1000));
    else $('lobbyCd').textContent = '';
    if (!$('vBattle').classList.contains('on')) return;
    const left = endAt - now();
    $('clock').textContent = fmtClock(left);
    $('clock').classList.toggle('warn', left < 90000);
    if (req) {
      const rem = req.deadline - now();
      const total = Math.max(req.deadline - req.receivedAt, 1);
      $('tbar').style.width = Math.max(0, Math.min(100, (rem / total) * 100)) + '%';
      $('tbar').className = rem < 5000 ? 'urgent' : '';
    }
  }, 200);

  // ───────────── red ─────────────
  poll(() => `/api/play?after=${lastId}`, {
    every: 700,
    onFail: () => { if (!me) msg('Conectando…', ''); },
    onData: (d) => {
      skew = d.now - Date.now();
      lastId = d.lastId;
      onYou(d.you);
      const r = d.request;
      const key = r ? `${r.turn}|${r.kind}|${r.deadline}` : '';
      if (r && key !== reqKey) {
        reqKey = key;
        renderRequest({ ...r, receivedAt: now() });
      } else if (!r && req) {
        reqKey = '';
        waiting();
      } else if (!r && d.you.phase === 'battle' && !$('moves').children.length && $('prompt').classList.contains('go')) {
        waiting();
      }
      const last = d.texts[d.texts.length - 1];
      if (last) $('log').textContent = last;
    },
  });
  msg('Conectando…', '');
})();
