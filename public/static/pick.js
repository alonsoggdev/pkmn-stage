/* Elegir equipo en el móvil durante la cuenta atrás.
   Buscador por nombre, tipo y generación, botón de equipo aleatorio y «¡Listo!».
   Lo que no se elija a tiempo lo completa el servidor al azar. */
(() => {
  const { TYPE_COLOR, TYPE_ES, el, post, iconUrl } = PC;
  const $ = (id) => document.getElementById(id);
  const MAX_LIST = 160;

  let dex = null, byId = {};
  let team = [], ready = false, size = 3, active = false, locked = false;
  let deadline = 0, total = 30000, skewFn = () => Date.now();
  let syncTimer = null, lastSent = '';

  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

  async function loadDex() {
    if (dex) return;
    try {
      const r = await fetch('/api/play/dex', { headers: { Accept: 'application/json' } });
      dex = await r.json();
    } catch { dex = null; return; }
    byId = Object.fromEntries(dex.map((p) => [p.id, p]));
    const types = [...new Set(dex.flatMap((p) => p.types))].sort((a, b) => (TYPE_ES[a] || a).localeCompare(TYPE_ES[b] || b));
    for (const t of types) $('pkType').append(new Option(TYPE_ES[t] || t, t));
    for (const g of [...new Set(dex.map((p) => p.gen))].sort((a, b) => a - b)) $('pkGen').append(new Option(`Generación ${g}`, g));
    renderList(); renderSlots();
  }

  function icon(name) {
    const im = el('img'); im.loading = 'lazy'; im.alt = '';
    im.onerror = () => { if (!im.dataset.f) { im.dataset.f = 1; im.src = PC.spriteUrls(name, false)[1]; } else im.style.visibility = 'hidden'; };
    im.src = iconUrl(name);
    return im;
  }

  function renderSlots() {
    const box = $('slots'); box.innerHTML = '';
    box.style.setProperty('--n', size > 3 ? Math.ceil(size / 2) : size);
    box.classList.toggle('two', size > 3);
    for (let i = 0; i < size; i++) {
      const id = team[i];
      const p = id && byId[id];
      const d = el('button', 'slot' + (id ? ' full' : ''));
      if (p) {
        d.append(icon(p.name), el('span', '', p.name));
        if (!locked) d.append(el('b', 'x', '✕'));
        d.onclick = () => { if (!locked) { team.splice(i, 1); changed(); } };
      } else {
        d.append(el('span', '', 'Hueco libre'));
        d.disabled = true;
      }
      box.append(d);
    }
    const full = team.length === size;
    $('pkReady').disabled = !full && !ready;
    $('pkReady').textContent = ready ? '↩ Cambiar' : '✅ ¡Listo!';
    $('pkReady').classList.toggle('go', !ready);
    $('vPick').classList.toggle('locked', locked);
  }

  function renderList() {
    if (!dex) return;
    const q = norm($('pkSearch').value || '');
    const t = $('pkType').value, g = +$('pkGen').value || 0;
    const hits = dex.filter((p) => (!q || norm(p.name).includes(q)) && (!t || p.types.includes(t)) && (!g || p.gen === g));
    const box = $('pkList'); box.innerHTML = '';
    for (const p of hits.slice(0, MAX_LIST)) {
      const b = el('button', 'pk' + (team.includes(p.id) ? ' on' : ''));
      b.dataset.id = p.id;
      const info = el('div', 'i'); info.append(el('b', '', p.name));
      const ty = el('div', 'ty');
      for (const x of p.types) { const s = el('span', '', TYPE_ES[x] || x); s.style.setProperty('--c', TYPE_COLOR[x] || '#666'); ty.append(s); }
      info.append(ty);
      b.append(icon(p.name), info);
      b.onclick = () => toggle(p.id);
      box.append(b);
    }
    if (!hits.length) box.append(el('div', 'pkMore', 'No hay ningún Pokémon así 🤔'));
    else if (hits.length > MAX_LIST) box.append(el('div', 'pkMore', `…y ${hits.length - MAX_LIST} más. Afina la búsqueda.`));
  }

  function markList() {
    for (const b of $('pkList').querySelectorAll('.pk')) b.classList.toggle('on', team.includes(b.dataset.id));
  }

  function toggle(id) {
    if (locked) return;
    const i = team.indexOf(id);
    if (i >= 0) team.splice(i, 1);
    else if (team.length < size) team.push(id);
    else { // lleno: aviso
      if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
      $('slots').animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], { duration: 220 });
      return;
    }
    if (navigator.vibrate) navigator.vibrate(15);
    changed();
  }

  function randomTeam() {
    if (!dex || locked) return;
    const pool = dex.map((p) => p.id);
    for (let i = pool.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [pool[i], pool[j]] = [pool[j], pool[i]]; }
    team = pool.slice(0, size);
    if (navigator.vibrate) navigator.vibrate(30);
    changed();
  }

  function changed() {
    if (team.length < size) ready = false;
    renderSlots(); markList(); sync();
  }

  function sync() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(async () => {
      const body = { team, ready };
      const key = JSON.stringify(body);
      if (key === lastSent) return;
      lastSent = key;
      const r = await post('/api/play/team', body);
      if (!r.ok) lastSent = '';
    }, 120);
  }

  // Lo llama play.js en cada consulta mientras estamos en la cuenta atrás
  function update(me, now) {
    skewFn = now;
    if (!active) {
      active = true;
      size = me.teamSize || 3;
      team = (me.pick || []).slice(0, size);
      ready = !!me.ready;
      lastSent = JSON.stringify({ team, ready });
      total = Math.max(1000, me.countdownEnd - now());
      $('pkSearch').value = ''; $('pkType').value = ''; $('pkGen').value = '';
      loadDex(); renderList();
    }
    deadline = me.countdownEnd;
    $('pkName').textContent = me.name || '';
    $('pkNameForm').classList.toggle('hidden', !me.allowNames || ready);
    const lockNow = ready || !!me.allReady;
    if (lockNow !== locked) { locked = lockNow; renderSlots(); }
    else if (size !== (me.teamSize || 3)) { size = me.teamSize || 3; renderSlots(); }
  }

  function leave() { active = false; locked = false; clearTimeout(syncTimer); }

  setInterval(() => {
    if (!active) return;
    const rem = deadline - skewFn();
    const s = Math.max(0, Math.ceil(rem / 1000));
    $('pkCd').textContent = s;
    $('pkCd').classList.toggle('urgent', s <= 5);
    $('pkBar').style.width = Math.max(0, Math.min(100, (rem / total) * 100)) + '%';
    $('pkBar').className = s <= 5 ? 'urgent' : '';
  }, 200);

  $('pkSearch').oninput = renderList;
  $('pkType').onchange = renderList;
  $('pkGen').onchange = renderList;
  $('pkRandom').onclick = randomTeam;
  $('pkReady').onclick = () => {
    if (!ready && team.length !== size) return;
    ready = !ready; locked = ready;
    if (navigator.vibrate) navigator.vibrate(ready ? 80 : 20);
    renderSlots(); sync();
  };
  $('pkNameForm').onsubmit = (e) => { e.preventDefault(); post('/api/play/name', { name: $('pkNameInput').value }); $('pkNameInput').blur(); };

  window.PICK = { update, leave };
})();
