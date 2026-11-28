'use strict';
// Prueba de extremo a extremo (necesita el servidor en marcha):
//   ADMIN_PASSWORD=test PORT=3999 node server/index.js
//   BASE=http://localhost:3999 ADMIN_PASSWORD=test node server/e2e.js [pvp|silent]
const WebSocket = require('ws');
const base = process.env.BASE || 'http://localhost:3999';
const pass = process.env.ADMIN_PASSWORD || 'test';
const mode = process.argv[2] || 'pvp';
const wsBase = base.replace('http', 'ws');
const assert = (c, m) => { if (!c) { console.error('✖ FALLO:', m); process.exit(1); } console.log('✔', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function admin() {
  const r = await fetch(base + '/api/admin/login', { method: 'POST', body: JSON.stringify({ password: pass }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const ws = new WebSocket(wsBase + '/ws/admin', { headers: { cookie } });
  const a = { ws, state: null, send: (m) => ws.send(JSON.stringify(m)) };
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'state') a.state = m; });
  await new Promise((r2) => ws.on('open', r2));
  return a;
}

// Un "móvil": pide /j/<token>, recibe su cookie pid y se conecta al WS.
async function phone(token, name, { silent = false } = {}) {
  const r = await fetch(`${base}/j/${token}`, { redirect: 'manual' });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const p = { name, you: null, requests: 0, ended: null, texts: [], cookie };
  if (!cookie) { return p; }
  const ws = new WebSocket(wsBase + '/ws/play', { headers: { cookie } });
  p.ws = ws;
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.t === 'you') { p.you = m; if (m.result) p.ended = m.result; }
    if (m.t === 'board') p.texts.push(...m.texts);
    if (m.t === 'request' && !silent) {
      p.requests += 1;
      setTimeout(() => {
        if (m.kind === 'switch') {
          const t = m.team.find((x) => !x.fainted && !x.active);
          ws.send(JSON.stringify({ t: 'choose', kind: 'switch', index: t.i }));
        } else {
          const mv = m.moves.filter((x) => !x.disabled).sort((x, y) => (y.bp || 0) - (x.bp || 0))[0];
          ws.send(JSON.stringify({ t: 'choose', kind: 'move', index: mv.i }));
        }
      }, 50);
    }
  });
  await new Promise((r2) => ws.on('open', r2));
  await sleep(200);
  return p;
}

(async () => {
  const a = await admin();
  a.send({ cmd: 'config', values: { turnSeconds: mode === 'silent' ? 8 : 20, countdownSeconds: 3, autoStart: true } });
  a.send({ cmd: 'new', mode: 'pvp' });
  await sleep(500);
  const token = a.state.joinUrl.split('/').pop();
  assert(a.state.phase === 'lobby', 'lobby abierto');

  const p1 = await phone(token, 'A');
  assert(p1.you && p1.you.seat === 0, 'el primero que escanea ocupa el asiento 1');
  const p2 = await phone(token, 'B', { silent: mode === 'silent' });
  assert(p2.you && p2.you.seat === 1, 'el segundo ocupa el asiento 2');
  const p3 = await phone(token, 'C');
  assert(p3.you && p3.you.seat == null && p3.you.reason === 'full', 'el tercero es rechazado (full)');
  // el primero que recarga conserva su sitio
  const again = await fetch(`${base}/j/${token}`, { redirect: 'manual', headers: { cookie: p1.cookie } });
  assert(again.status === 302, 'reescanear no rompe nada');
  const bad = await phone('deadbeef00', 'D');
  assert(bad.you && bad.you.seat == null, 'token incorrecto rechazado');

  const t0 = Date.now();
  const deadline = t0 + (mode === 'silent' ? 200000 : 120000);
  while (Date.now() < deadline) {
    if (a.state && a.state.phase === 'ended') break;
    await sleep(500);
  }
  assert(a.state.phase === 'ended', `combate terminado en ${Math.round((Date.now() - t0) / 1000)}s`);
  const r = a.state.result;
  console.log('   resultado:', r.winnerName, r.reason, r.turns, 'turnos', Math.round(r.durationMs / 1000) + 's');
  assert(p1.requests > 0, `jugador A recibió ${p1.requests} peticiones`);
  if (mode === 'silent') {
    assert(a.state.log.some((l) => /piloto automático|no eligió/.test(l)), 'el jugador mudo pasó a piloto automático');
  }
  assert(p1.ended && typeof p1.ended.youWon !== 'undefined', 'el móvil recibe el resultado');
  await sleep(500);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
