/* Panel de administración (móvil o portátil). */
(() => {
  const { connect, fmtClock, el } = PC;
  const $ = (id) => document.getElementById(id);
  let ws = null; let st = null; let skew = 0;
  const PHASE = { idle: 'Libre', lobby: 'Esperando jugadores', countdown: 'Cuenta atrás', battle: 'En combate', ended: 'Terminado' };

  async function login(e) {
    e.preventDefault();
    $('loginErr').textContent = '';
    const r = await fetch('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: $('pw').value }) });
    if (r.ok) start(); else $('loginErr').textContent = (await r.json().catch(() => ({}))).error || 'Error';
  }

  function start() {
    $('login').classList.add('hidden'); $('panel').classList.remove('hidden');
    if (ws) ws.close();
    ws = connect('/ws/admin', {
      onMessage: (m) => {
        if (m.t === 'info') $('screenLink').href = m.screenUrl;
        else if (m.t === 'state') { st = m; skew = m.now - Date.now(); render(); }
        else if (m.t === 'log') { const pre = $('log'); pre.textContent += '\n' + m.line; pre.scrollTop = pre.scrollHeight; }
      },
      onClose: async () => { // ¿sesión caducada?
        const r = await fetch('/api/admin/login', { method: 'POST', body: '{}' }).catch(() => null);
        if (r && r.status === 401 && !st) { $('panel').classList.add('hidden'); $('login').classList.remove('hidden'); }
      },
    });
  }

  function render() {
    const p = st.phase;
    $('phase').textContent = PHASE[p] || p; $('phase').className = 'pill ' + p;
    $('lobbyCard').classList.toggle('hidden', !['lobby', 'countdown'].includes(p));
    $('battleCard').classList.toggle('hidden', p !== 'battle');
    $('endCard').classList.toggle('hidden', p !== 'ended');

    if (['lobby', 'countdown'].includes(p)) {
      const box = $('seats'); box.innerHTML = '';
      const slots = st.mode === 'pvp' ? 2 : 1;
      for (let i = 0; i < slots; i++) {
        const s = st.seatsDetail.find((x) => x.i === i);
        const d = el('div', 'seat' + (s ? ' taken' : '') + (s && !s.connected ? ' off' : ''));
        d.append(el('span', 'dot'));
        d.append(el('b', '', s ? `${s.name}${s.connected ? '' : ' (sin conexión)'}` : 'Libre — esperando escaneo…'));
        if (s) { const k = el('button', '', 'Expulsar'); k.onclick = () => ws.send({ cmd: 'kick', seat: i }); d.append(k); }
        box.append(d);
      }
      const n = st.seatsDetail.length;
      $('btnStart').textContent = st.mode === 'pvp' && n === 1 ? '▶ Empezar contra el bot' : '▶ Empezar ya';
      $('startHint').textContent = p === 'countdown' ? 'Cuenta atrás en marcha: aún puedes expulsar o cancelar.' : (st.cfgFull.autoStart ? 'Empieza solo al llenarse los asientos.' : 'Pulsa «Empezar» cuando quieras.');
    }
    if (p === 'battle' && st.battle) $('battleNames').textContent = `${st.battle.names[0]}  vs  ${st.battle.names[1]}`;
    if (p === 'ended' && st.result) {
      const r = st.result;
      $('endText').textContent = r.winnerSeat == null ? 'Empate' : `Gana ${r.winnerName}${r.reason === 'time' ? ' (por tiempo)' : ''} · ${r.turns} turnos · ${Math.round(r.durationMs / 1000)}s`;
    }

    // ajustes (no pisar lo que se esté escribiendo)
    if (!$('cfgForm').contains(document.activeElement)) {
      for (const [k, v] of Object.entries(st.cfgFull)) {
        const i = $('cfgForm').elements[k]; if (!i) continue;
        if (i.type === 'checkbox') i.checked = !!v; else i.value = v;
      }
    }
    $('log').textContent = st.log.join('\n'); $('log').scrollTop = 1e9;
    const h = $('history'); h.innerHTML = '';
    st.history.forEach((r) => {
      const d = el('div'); d.innerHTML = '';
      d.append(el('b', '', `${r.players.join(' vs ')}`), document.createTextNode(` → ${r.winner || 'empate'} · ${r.turns}t · ${r.seconds}s${r.reason === 'time' ? ' ⏱' : ''}`));
      h.append(d);
    });
  }

  setInterval(() => {
    if (st && st.phase === 'battle' && st.battle) $('clock').textContent = fmtClock(st.battle.endAt - (Date.now() + skew));
    else $('clock').textContent = '—';
  }, 500);

  // ── eventos ──
  $('loginForm').onsubmit = login;
  document.querySelectorAll('[data-new]').forEach((b) => { b.onclick = () => ws.send({ cmd: 'new', mode: b.dataset.new }); });
  $('btnStart').onclick = () => ws.send({ cmd: 'start' });
  for (const id of ['btnCancel', 'btnCancel2', 'btnCancel3']) {
    $(id).onclick = () => { if (id === 'btnCancel3' || confirm('¿Cancelar la partida?')) ws.send({ cmd: 'cancel' }); };
  }
  $('cfgForm').onsubmit = (e) => {
    e.preventDefault();
    const values = {};
    for (const i of $('cfgForm').elements) {
      if (!i.name) continue;
      values[i.name] = i.type === 'checkbox' ? i.checked : i.value;
    }
    ws.send({ cmd: 'config', values });
    $('cfgHint').textContent = 'Guardado ✔ (afecta a la próxima partida)';
    setTimeout(() => { $('cfgHint').textContent = ''; }, 3000);
  };
  $('logout').onclick = async () => { await fetch('/api/admin/logout', { method: 'POST' }); location.reload(); };

  // ¿ya hay sesión? probamos abrir el socket; si falla, mostramos login
  (async () => {
    const probe = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/admin`);
    probe.onopen = () => { probe.close(); start(); };
    probe.onerror = () => { $('login').classList.remove('hidden'); };
  })();
})();
