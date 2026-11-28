'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Config } = require('./config');
const { GameManager } = require('./game');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  ADMIN_PASSWORD = crypto.randomBytes(6).toString('hex');
  console.warn(`\n⚠  No hay ADMIN_PASSWORD definida. Contraseña temporal de esta sesión: ${ADMIN_PASSWORD}\n`);
}
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(24).toString('hex');
const adminToken = crypto.createHmac('sha256', SECRET).update('admin:' + ADMIN_PASSWORD).digest('hex');
// Clave de la pantalla del proyector: evita que alguien abra /screen desde casa,
// vea el enlace del QR y se cuele en el asiento. Estable mientras no cambies la contraseña.
const SCREEN_KEY = process.env.SCREEN_KEY
  || crypto.createHmac('sha256', 'screen-key').update(ADMIN_PASSWORD).digest('hex').slice(0, 12);

const config = new Config();
const game = new GameManager(config);

// ───────────────────────── utilidades HTTP ─────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.woff2': 'font/woff2',
};

const parseCookies = (req) => Object.fromEntries(
  String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((c) => c[0])
    .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]),
);

const isSecure = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted;
const originOf = (req) => `${isSecure(req) ? 'https' : 'http'}://${req.headers.host}`;

function setCookie(res, req, name, value, { maxAge = 60 * 60 * 24 * 30 } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (isSecure(req)) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [].concat(prev, parts.join('; ')));
}

const safeEq = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const isAdmin = (req) => safeEq(parseCookies(req).admin || '', adminToken);

function getPid(req, res) {
  let pid = parseCookies(req).pid;
  if (!/^[a-f0-9]{24}$/.test(pid || '')) {
    pid = crypto.randomBytes(12).toString('hex');
    if (res) setCookie(res, req, 'pid', pid);
  }
  return pid;
}

function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('No encontrado'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    res.end(buf);
  });
}

const failures = new Map(); // ip → {n, until}
const readBody = (req) => new Promise((resolve) => {
  let s = '';
  req.on('data', (c) => { s += c; if (s.length > 4096) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { resolve({}); } });
});

// ───────────────────────── servidor HTTP ─────────────────────────
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (p === '/healthz') { res.writeHead(200); return res.end('ok'); }

  if (p === '/api/admin/login' && req.method === 'POST') {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const f = failures.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) { res.writeHead(429); return res.end('{"ok":false,"error":"Demasiados intentos"}'); }
    const body = await readBody(req);
    if (safeEq(body.password || '', ADMIN_PASSWORD)) {
      failures.delete(ip);
      setCookie(res, req, 'admin', adminToken, { maxAge: 60 * 60 * 24 });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{"ok":true}');
    }
    f.n += 1; if (f.n >= 5) { f.until = Date.now() + 60000; f.n = 0; }
    failures.set(ip, f);
    await new Promise((r) => setTimeout(r, 600));
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end('{"ok":false,"error":"Contraseña incorrecta"}');
  }
  if (p === '/api/admin/logout' && req.method === 'POST') {
    setCookie(res, req, 'admin', '', { maxAge: 0 });
    res.writeHead(200); return res.end('{"ok":true}');
  }

  // el QR apunta aquí: el primero que llega se queda el asiento
  const j = /^\/j\/([a-f0-9]{6,32})$/.exec(p);
  if (j) {
    const pid = getPid(req, res);
    const r = game.claim(j[1], pid);
    if (!r.ok) game.log(`Intento rechazado (${r.reason}) ${pid.slice(0, 6)}`);
    res.writeHead(302, { Location: '/play', 'Cache-Control': 'no-store' });
    return res.end();
  }

  const pages = { '/': 'index.html', '/screen': 'screen.html', '/admin': 'admin.html', '/play': 'play.html' };
  if (pages[p]) {
    if (p === '/play') getPid(req, res);
    return sendFile(res, path.join(PUBLIC_DIR, pages[p]));
  }
  if (p.startsWith('/static/')) {
    const file = path.normalize(path.join(PUBLIC_DIR, p.slice(8)));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
    return sendFile(res, file);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('No encontrado');
});

// ───────────────────────── WebSockets ─────────────────────────
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
const screens = new Set();
const admins = new Set();
const players = new Map(); // pid → Set<ws>

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

game.setHub({
  screens: (m) => screens.forEach((ws) => send(ws, m)),
  admins: (m) => admins.forEach((ws) => send(ws, m)),
  player: (pid, m) => (players.get(pid) || []).forEach((ws) => send(ws, m)),
  hasPlayer: (pid) => (players.get(pid)?.size || 0) > 0,
  allPids: () => [...players.keys()],
});

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  // evita secuestro de WebSocket desde otras webs
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) { socket.destroy(); return; }

  if (url.pathname === '/ws/screen') {
    if (!isAdmin(req) && !safeEq(url.searchParams.get('key') || '', SCREEN_KEY)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      screens.add(ws);
      send(ws, game.screenSnap());
      ws.on('close', () => screens.delete(ws));
      ws.on('error', () => {});
    });
  } else if (url.pathname === '/ws/admin') {
    if (!isAdmin(req)) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      admins.add(ws);
      send(ws, { t: 'info', screenUrl: `${process.env.PUBLIC_URL || originOf(req)}/screen?key=${SCREEN_KEY}` });
      send(ws, game.adminSnap());
      ws.on('message', (raw) => onAdminMessage(ws, req, raw));
      ws.on('close', () => admins.delete(ws));
      ws.on('error', () => {});
    });
  } else if (url.pathname === '/ws/play') {
    const pid = getPid(req, null);
    if (!/^[a-f0-9]{24}$/.test(parseCookies(req).pid || '')) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (!players.has(pid)) players.set(pid, new Set());
      players.get(pid).add(ws);
      game.playerConnected(pid);
      ws.on('message', (raw) => onPlayerMessage(pid, raw));
      ws.on('close', () => {
        const set = players.get(pid);
        set.delete(ws);
        if (!set.size) players.delete(pid);
        game.playerGone(pid);
      });
      ws.on('error', () => {});
    });
  } else socket.destroy();
});

const parse = (raw) => { try { return JSON.parse(raw.toString()); } catch { return {}; } };

function onPlayerMessage(pid, raw) {
  const m = parse(raw);
  if (m.t === 'choose') game.onChoose(pid, m);
  else if (m.t === 'name') game.setName(pid, m.name);
}

async function onAdminMessage(ws, req, raw) {
  const m = parse(raw);
  try {
    switch (m.cmd) {
      case 'new': await game.create(m.mode, originOf(req)); break;
      case 'start': game.startNow(); break;
      case 'cancel': game.cancel(); break;
      case 'kick': game.kick(Number(m.seat)); break;
      case 'config': config.update(m.values); game.broadcast(); break;
      default: break;
    }
  } catch (e) { game.log(`Error de admin: ${e.message}`); }
}

// los WebSockets detrás de proxies se caen si están mudos
setInterval(() => wss.clients.forEach((ws) => send(ws, { t: 'ping' })), 25000).unref();

server.listen(PORT, () => {
  console.log(`\n🎤  PokéConcert escuchando en http://localhost:${PORT}`);
  console.log(`    Proyector: http://localhost:${PORT}/screen?key=${SCREEN_KEY}`);
  console.log(`    Panel:     http://localhost:${PORT}/admin\n`);
});
