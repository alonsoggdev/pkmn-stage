/* Panel de administración (móvil o portátil). */
(() => {
  const { poll, post, fmtClock, el } = PC;
  const $ = (id) => document.getElementById(id);
  let st = null; let skew = 0; let poller = null;
  const PHASE = { idle: 'Libre', lobby: 'Esperando jugadores', countdown: 'Eligiendo equipo', battle: 'En combate', ended: 'Terminado' };

  function showLogin() {
    if (poller) { poller.stop(); poller = null; }
    $('panel').classList.add('hidden'); $('login').classList.remove('hidden');
  }

  async function login(e) {
    e.preventDefault();
    $('loginErr').textContent = '';
    const r = await post('/api/admin/login', { password: $('pw').value });
    if (r.ok) location.reload(); // la sesión se regenera: recargamos para tener el token CSRF nuevo
    else $('loginErr').textContent = r.data.error || (r.status === 419 ? 'Sesión caducada, recarga la página' : 'Error');
  }

  function start() {
    $('login').classList.add('hidden'); $('panel').classList.remove('hidden');
    poller = poll(() => '/api/admin/state', {
      every: 1000,
      onData: (m) => { st = m; skew = m.now - Date.now(); render(); },
      onFail: (err) => { if (err.status === 401) showLogin(); },
    });
  }

  async function cmd(body) {
    const r = await post('/api/admin/cmd', body);
    if (r.status === 401) return showLogin();
    if (r.ok) { st = r.data; skew = st.now - Date.now(); render(); }
  }

  function render() {
    const p = st.phase;
    $('phase').textContent = PHASE[p] || p; $('phase').className = 'pill ' + p;
    $('screenLink').href = st.screenUrl;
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
        if (s) { const k = el('button', '', 'Expulsar'); k.onclick = () => cmd({ cmd: 'kick', seat: i }); d.append(k); }
        box.append(d);
      }
      const n = st.seatsDetail.length;
      $('btnStart').textContent = st.mode === 'pvp' && n === 1 ? '▶ Empezar contra el bot' : '▶ Empezar ya';
      $('startHint').textContent = p === 'countdown' ? 'Están eligiendo equipo: «Empezar» lo completa al azar y arranca ya.' : (st.cfgFull.autoStart ? 'Empieza solo al llenarse los asientos.' : 'Pulsa «Empezar» cuando quieras.');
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
    const logText = st.log.join('\n');
    if ($('log').textContent !== logText) { $('log').textContent = logText; $('log').scrollTop = 1e9; }
    const h = $('history'); h.innerHTML = '';
    st.history.forEach((r) => {
      const d = el('div');
      d.append(el('b', '', r.players.join(' vs ')), document.createTextNode(` → ${r.winner || 'empate'} · ${r.turns}t · ${r.seconds}s${r.reason === 'time' ? ' ⏱' : ''}`));
      h.append(d);
    });
  }

  setInterval(() => {
    if (st && st.phase === 'battle' && st.battle) $('clock').textContent = fmtClock(st.battle.endAt - (Date.now() + skew));
    else $('clock').textContent = '—';
  }, 500);

  // ── eventos ──
  $('loginForm').onsubmit = login;
  document.querySelectorAll('[data-new]').forEach((b) => { b.onclick = () => cmd({ cmd: 'new', mode: b.dataset.new }); });
  $('btnStart').onclick = () => cmd({ cmd: 'start' });
  for (const id of ['btnCancel', 'btnCancel2', 'btnCancel3']) {
    $(id).onclick = () => { if (id === 'btnCancel3' || confirm('¿Cancelar la partida?')) cmd({ cmd: 'cancel' }); };
  }
  $('cfgForm').onsubmit = (e) => {
    e.preventDefault();
    const values = {};
    for (const i of $('cfgForm').elements) {
      if (!i.name) continue;
      values[i.name] = i.type === 'checkbox' ? i.checked : i.value;
    }
    cmd({ cmd: 'config', values });
    $('cfgHint').textContent = 'Guardado ✔ (afecta a la próxima partida)';
    setTimeout(() => { $('cfgHint').textContent = ''; }, 3000);
  };
  $('logout').onclick = async () => { await post('/api/admin/logout'); location.reload(); };

  // ¿ya hay sesión de admin?
  fetch('/api/admin/state', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? start() : showLogin()))
    .catch(showLogin);
})();
