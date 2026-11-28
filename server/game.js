'use strict';
// Cerebro del directo: una única "mesa" que pasa por
//   idle → lobby (QR) → countdown → battle → ended → idle
// Gestiona asientos (primeros en escanear), temporizadores, bot y el motor
// de combate de Pokémon Showdown (@pkmn/sim).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { BattleStreams, Teams, Dex } = require('@pkmn/sim');
const { TeamGenerators } = require('@pkmn/randoms');
const { Board, totalDuration, parseHp, speciesOf } = require('./protocol');
const bot = require('./bot');
const { DATA_DIR } = require('./config');

Teams.setGeneratorFactory(TeamGenerators);

const FORMAT = 'gen9customgame@@@!Team Preview';
const BOT_NAMES = ['Rival Bot', 'Bot Rojo', 'Bot Azul', 'Dr. Bot', 'Capitán Bot'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

class GameManager {
  constructor(config) {
    this.cfg = config;
    this.hub = { screens() {}, admins() {}, player() {}, hasPlayer: () => false, allPids: () => [] };
    this.phase = 'idle';
    this.mode = 'bot';
    this.token = null;
    this.joinUrl = null;
    this.qrSvg = null;
    this.seats = [];
    this.banned = new Set();
    this.countdownEnd = 0;
    this.battle = null;
    this.result = null;
    this.history = [];
    this.logLines = [];
    this.timers = { countdown: null, idle: null };
  }

  setHub(hub) { this.hub = hub; }

  // ───────────────────────── utilidades ─────────────────────────
  log(msg) {
    const line = `${new Date().toLocaleTimeString('es-ES')}  ${msg}`;
    this.logLines.push(line);
    if (this.logLines.length > 60) this.logLines.shift();
    console.log(line);
    this.hub.admins({ t: 'log', line });
  }

  need() { return this.mode === 'pvp' ? 2 : this.mode === 'demo' ? 0 : 1; }

  seatIndexByPid(pid) { return pid ? this.seats.findIndex((s) => s.pid === pid) : -1; }

  seatsPublic() {
    const n = Math.max(this.need(), 1);
    const out = [];
    for (let i = 0; i < Math.max(2, n); i++) {
      const s = this.seats[i];
      out.push(s ? { taken: true, name: s.name, bot: !!s.bot } : { taken: false });
    }
    if (this.mode === 'bot') out[1] = { taken: true, name: 'Bot', bot: true, auto: true };
    return out;
  }

  // ───────────────────────── snapshots ─────────────────────────
  screenSnap() {
    const b = this.battle;
    return {
      t: 'snap',
      phase: this.phase,
      mode: this.mode,
      cfg: { title: this.cfg.get('title'), subtitle: this.cfg.get('subtitle') },
      joinUrl: this.phase === 'lobby' || this.phase === 'countdown' ? this.joinUrl : null,
      qrSvg: this.phase === 'lobby' || this.phase === 'countdown' ? this.qrSvg : null,
      seats: this.seatsPublic(),
      countdownEnd: this.phase === 'countdown' ? this.countdownEnd : 0,
      battle: b ? {
        endAt: b.endAt, startedAt: b.startedAt, board: b.board.snapshot(),
        timer: this.timerInfo(b), names: b.names,
      } : null,
      result: this.result,
      now: Date.now(),
    };
  }

  adminSnap() {
    return {
      ...this.screenSnap(),
      t: 'state',
      cfgFull: this.cfg.all(),
      joinUrl: this.joinUrl,
      seatsDetail: this.seats.map((s, i) => ({
        i, name: s.name, bot: !!s.bot, autopilot: !!s.autopilot,
        connected: s.bot ? true : this.hub.hasPlayer(s.pid),
      })),
      history: this.history.slice(-8).reverse(),
      log: this.logLines.slice(-25),
    };
  }

  playerSnap(pid) {
    const i = this.seatIndexByPid(pid);
    const b = this.battle;
    const msg = {
      t: 'you', phase: this.phase, mode: this.mode,
      seat: i >= 0 ? i : null,
      name: i >= 0 ? this.seats[i].name : null,
      allowNames: this.cfg.get('allowNames'),
      countdownEnd: this.phase === 'countdown' ? this.countdownEnd : 0,
      opponent: i >= 0 && b ? b.names[i === 0 ? 1 : 0] : null,
      board: b ? b.board.snapshot() : null,
      endAt: b ? b.endAt : 0,
      result: this.result && i >= 0 ? {
        ...this.result, youWon: this.result.winnerSeat === i ? true : this.result.winnerSeat == null ? null : false,
      } : null,
    };
    if (i < 0) {
      msg.reason = this.banned.has(pid) ? 'kicked'
        : this.phase === 'lobby' ? 'noqr'
          : ['battle', 'countdown'].includes(this.phase) ? 'full' : 'none';
    }
    return msg;
  }

  broadcast() {
    this.hub.screens(this.screenSnap());
    this.hub.admins(this.adminSnap());
    for (const pid of this.hub.allPids()) this.hub.player(pid, this.playerSnap(pid));
    // reenviar petición pendiente a quien se haya reconectado
    const b = this.battle;
    if (b && !b.ended) for (const side of ['p1', 'p2']) this.sendRequest(b, side, true);
  }

  timerInfo(b) {
    const out = { p1: null, p2: null };
    for (const side of ['p1', 'p2']) {
      const p = b.pending[side];
      if (p) out[side] = { deadline: p.deadline, chosen: p.chosen, human: !p.seat.bot && !p.seat.autopilot, kind: p.kind };
    }
    return out;
  }

  pushTimer(b) { this.hub.screens({ t: 'timer', timer: this.timerInfo(b), now: Date.now() }); }

  // ───────────────────────── ciclo del lobby ─────────────────────────
  _clearTimers() {
    clearTimeout(this.timers.countdown); clearTimeout(this.timers.idle);
    this.timers.countdown = this.timers.idle = null;
  }

  destroyBattle() {
    const b = this.battle;
    if (!b) return;
    b.dead = true; b.ended = true;
    b.timers.forEach((t) => clearTimeout(t)); b.timers.clear();
    try { b.stream.destroy(); } catch { /* ya terminado */ }
    this.battle = null;
  }

  reset(silent) {
    this._clearTimers();
    this.destroyBattle();
    this.phase = 'idle';
    this.token = this.joinUrl = this.qrSvg = null;
    this.seats = [];
    this.banned = new Set();
    this.result = null;
    this.countdownEnd = 0;
    if (!silent) this.broadcast();
  }

  async create(mode, origin) {
    this.reset(true);
    this.mode = ['pvp', 'demo'].includes(mode) ? mode : 'bot';
    const base = (process.env.PUBLIC_URL || origin || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
    this.token = crypto.randomBytes(5).toString('hex');
    this.joinUrl = `${base}/j/${this.token}`;
    this.qrSvg = await QRCode.toString(this.joinUrl, {
      type: 'svg', margin: 1, errorCorrectionLevel: 'M',
      color: { dark: '#0b0b1a', light: '#ffffff' },
    });
    this.log(`Nueva partida (${this.mode}). Token ${this.token}`);
    if (this.mode === 'demo') {
      this.seats = [this._botSeat(), this._botSeat()];
      this.phase = 'lobby';
      return this.startBattle();
    }
    this.phase = 'lobby';
    this.broadcast();
  }

  _botSeat() { return { bot: true, name: BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)] }; }

  /** El primero (o los dos primeros) que escanea se queda el asiento. */
  claim(token, pid) {
    const existing = this.seatIndexByPid(pid);
    if (existing >= 0) return { ok: true, seat: existing };
    if (this.banned.has(pid)) return { ok: false, reason: 'kicked' };
    if (!this.token || token !== this.token) return { ok: false, reason: 'expired' };
    if (this.phase !== 'lobby') return { ok: false, reason: 'full' };
    if (this.seats.length >= this.need()) return { ok: false, reason: 'full' };
    const n = this.seats.length + 1;
    this.seats.push({ pid, name: `Entrenador ${n}`, timeouts: 0, autopilot: false });
    this.log(`Asiento ${n} reclamado (${pid.slice(0, 6)})`);
    if (this.seats.length >= this.need() && this.cfg.get('autoStart')) this.beginCountdown();
    else this.broadcast();
    return { ok: true, seat: n - 1 };
  }

  setName(pid, raw) {
    const i = this.seatIndexByPid(pid);
    if (i < 0 || !this.cfg.get('allowNames') || this.phase === 'battle') return;
    const name = String(raw || '').replace(/[^\p{L}\p{N} _.\-!]/gu, '').trim().slice(0, 14);
    if (name) { this.seats[i].name = name; this.broadcast(); }
  }

  beginCountdown() {
    this.phase = 'countdown';
    this.countdownEnd = Date.now() + this.cfg.get('countdownSeconds') * 1000;
    clearTimeout(this.timers.countdown);
    this.timers.countdown = setTimeout(() => this.startBattle(), this.cfg.get('countdownSeconds') * 1000);
    this.broadcast();
  }

  kick(i) {
    if (!['lobby', 'countdown'].includes(this.phase)) return;
    const s = this.seats[i];
    if (!s) return;
    clearTimeout(this.timers.countdown);
    this.seats.splice(i, 1);
    if (s.pid) this.banned.add(s.pid);
    this.phase = 'lobby';
    this.countdownEnd = 0;
    this.seats.forEach((x, n) => { if (/^Entrenador \d$/.test(x.name)) x.name = `Entrenador ${n + 1}`; });
    this.log(`Asiento expulsado: ${s.name}`);
    if (s.pid) this.hub.player(s.pid, this.playerSnap(s.pid));
    this.broadcast();
  }

  startNow() {
    if (!['lobby', 'countdown'].includes(this.phase)) return;
    if (this.seats.length === 0 && this.mode !== 'demo') return this.log('No hay nadie sentado todavía.');
    this.startBattle();
  }

  cancel() {
    this.log('Partida cancelada por el admin');
    this.reset();
  }

  // ───────────────────────── el combate ─────────────────────────
  async startBattle() {
    if (this.battle) return;
    clearTimeout(this.timers.countdown);
    while (this.seats.length < 2) this.seats.push(this._botSeat());
    this.phase = 'battle';
    this.result = null;

    const size = this.cfg.get('teamSize');
    const teams = [0, 1].map(() => Teams.generate('gen9randombattle').slice(0, size));
    const names = this.seats.map((s) => s.name);
    if (names[0] === names[1]) names[1] += ' II';
    const now = Date.now();
    const stream = new BattleStreams.BattleStream();
    const streams = BattleStreams.getPlayerStreams(stream);
    const b = this.battle = {
      stream, streams, teams, names,
      board: new Board(names, teams),
      startedAt: now,
      endAt: now + this.cfg.get('maxMinutes') * 60 * 1000,
      animUntil: now,
      pending: { p1: null, p2: null },
      turn: 0, ended: false, dead: false, timers: new Set(), overtime: false,
    };
    this.log(`¡Combate! ${names[0]} vs ${names[1]} (${size}v${size})`);

    this._later(b, b.endAt - now, () => this.adjudicate(b));
    this._later(b, b.endAt - now - 90000, () => {
      if (b.ended) return;
      b.overtime = true;
      this.emit(b, [{ k: 'text', tone: 'warn', msg: '¡Últimos 90 segundos! Los turnos se acortan.' }]);
    });

    this.readOmni(b);
    this.readSide(b, 'p1');
    this.readSide(b, 'p2');
    streams.omniscient.write(
      `>start ${JSON.stringify({ formatid: FORMAT })}\n` +
      `>player p1 ${JSON.stringify({ name: names[0], team: Teams.pack(teams[0]) })}\n` +
      `>player p2 ${JSON.stringify({ name: names[1], team: Teams.pack(teams[1]) })}`,
    );
    this.broadcast();
  }

  _later(b, ms, fn) {
    const t = setTimeout(() => { b.timers.delete(t); if (!b.dead) fn(); }, Math.max(0, ms));
    b.timers.add(t);
    return t;
  }

  /** Envía eventos a la pantalla y reserva el tiempo que tardará en animarlos. */
  emit(b, events) {
    if (!events.length) return;
    const dur = totalDuration(events);
    b.animUntil = Math.max(Date.now(), b.animUntil) + dur;
    this.hub.screens({ t: 'events', events, now: Date.now() });
    const texts = events.filter((e) => e.msg).map((e) => e.msg);
    const board = b.board.snapshot();
    for (const [i, s] of this.seats.entries()) {
      if (s.pid) this.hub.player(s.pid, { t: 'board', board, texts, seat: i, endAt: b.endAt });
    }
  }

  async readOmni(b) {
    try {
      for await (const chunk of b.streams.omniscient) {
        if (b.dead) break;
        const events = b.board.apply(chunk.split('\n'));
        const win = events.find((e) => e.k === 'win');
        this.emit(b, events);
        if (win && !b.ended) {
          const seat = win.winnerName == null ? null : b.names.indexOf(win.winnerName);
          this.finish(b, seat >= 0 ? seat : null, win.winnerName == null ? 'tie' : 'ko');
        }
      }
    } catch (e) { this.log(`Error en el combate: ${e.message}`); }
  }

  async readSide(b, side) {
    try {
      for await (const chunk of b.streams[side]) {
        if (b.dead) break;
        for (const line of chunk.split('\n')) {
          if (line.startsWith('|request|')) this.onRequest(b, side, JSON.parse(line.slice(9)));
          else if (line.startsWith('|error|')) {
            this.log(`Elección inválida (${side}): ${line.slice(7, 70)}`);
            b.streams.omniscient.write(`>${side} default`);
          }
        }
      }
    } catch (e) { this.log(`Error de stream ${side}: ${e.message}`); }
  }

  turnSeconds(b, kind) {
    const left = b.endAt - Date.now();
    let s = this.cfg.get('turnSeconds');
    if (kind === 'switch') s = Math.min(s, 15);
    if (left < 120000) s = Math.min(s, 10);
    if (left < 45000) s = Math.min(s, 6);
    return s;
  }

  async onRequest(b, side, req) {
    if (b.ended) return;
    if (req.wait) { b.pending[side] = null; this.pushTimer(b); return; }
    if (req.teamPreview) { b.streams.omniscient.write(`>${side} default`); return; }
    await sleep(60); // deja que los eventos del turno entren primero
    if (b.ended || b.dead) return;

    const seat = this.seats[side === 'p1' ? 0 : 1];
    const kind = req.forceSwitch ? 'switch' : 'move';
    const humanPlays = !seat.bot && !seat.autopilot;
    const base = Math.max(Date.now(), b.animUntil);
    const p = b.pending[side] = {
      req, kind, seat, chosen: false,
      deadline: base + this.turnSeconds(b, kind) * 1000, timer: null,
    };

    if (humanPlays) {
      this.sendRequest(b, side);
      p.timer = this._later(b, p.deadline - Date.now() + 400, () => this.timeout(b, side));
    } else {
      p.timer = this._later(b, base - Date.now() + rand(1800, 4200), () => {
        const foeId = side === 'p1' ? 'p2' : 'p1';
        const fm = b.board.activeMon(foeId);
        const foe = fm ? { types: bot.typesOf(fm.species), hp: fm.hp / 100 } : null;
        let choice;
        try { choice = bot.choose(req, foe); } catch (e) { this.log(`bot: ${e.message}`); choice = 'default'; }
        this.submit(b, side, choice);
      });
    }
    this.pushTimer(b);
  }

  timeout(b, side) {
    const p = b.pending[side];
    if (!p || p.chosen || b.ended) return;
    p.seat.timeouts = (p.seat.timeouts || 0) + 1;
    this.log(`${p.seat.name} no eligió a tiempo (${p.seat.timeouts})`);
    if (p.seat.timeouts >= 2 && !p.seat.autopilot) {
      p.seat.autopilot = true; // el bot toma el mando si el jugador se ha dormido
      this.emit(b, [{ k: 'text', tone: 'warn', msg: `${p.seat.name} no responde: ¡el piloto automático toma el mando!` }]);
      this.hub.admins(this.adminSnap());
    }
    // en un forceSwitch "default" elige el primero vivo; en turno normal, el primer movimiento útil
    this.submit(b, side, p.seat.autopilot
      ? bot.choose(p.req, this._foeOf(b, side))
      : 'default', true);
  }

  _foeOf(b, side) {
    const fm = b.board.activeMon(side === 'p1' ? 'p2' : 'p1');
    return fm ? { types: bot.typesOf(fm.species), hp: fm.hp / 100 } : null;
  }

  submit(b, side, choice, timedOut) {
    const p = b.pending[side];
    if (!p || p.chosen || b.ended || b.dead) return;
    p.chosen = true;
    clearTimeout(p.timer);
    if (!timedOut && !p.seat.bot) p.seat.timeouts = 0;
    b.streams.omniscient.write(`>${side} ${choice}`);
    if (p.seat.pid) this.hub.player(p.seat.pid, { t: 'waiting' });
    this.pushTimer(b);
  }

  /** Mensaje del móvil: elige ataque o cambio. */
  onChoose(pid, msg) {
    const b = this.battle;
    const i = this.seatIndexByPid(pid);
    if (!b || b.ended || i < 0) return;
    const side = i === 0 ? 'p1' : 'p2';
    const p = b.pending[side];
    if (!p || p.chosen) return;
    const idx = Number(msg.index);
    let choice = null;
    if (msg.kind === 'move' && p.kind === 'move') {
      const m = p.req.active?.[0]?.moves?.[idx - 1];
      if (m && !m.disabled && (m.pp === undefined || m.pp > 0)) choice = `move ${idx}`;
    } else if (msg.kind === 'switch') {
      const mon = p.req.side.pokemon[idx - 1];
      const trapped = p.kind === 'move' && p.req.active?.[0]?.trapped;
      if (mon && !mon.active && !mon.condition.endsWith('fnt') && !trapped) choice = `switch ${idx}`;
    }
    if (!choice) return this.hub.player(pid, { t: 'invalid' });
    this.submit(b, side, choice);
  }

  sendRequest(b, side, resend) {
    const p = b.pending[side];
    if (!p || p.chosen || p.seat.bot || p.seat.autopilot || !p.seat.pid) return;
    if (resend && !this.hub.hasPlayer(p.seat.pid)) return;
    const req = p.req;
    const team = req.side.pokemon.map((m, i) => {
      const { hp } = parseHp(m.condition);
      return {
        i: i + 1, species: speciesOf(m.details), active: m.active,
        fainted: m.condition.endsWith('fnt'), hp,
        status: (m.condition.split(' ')[1] || '').replace('fnt', ''),
      };
    });
    const act = req.active?.[0];
    const moves = p.kind === 'move' && act ? act.moves.map((m, i) => {
      const mv = Dex.moves.get(m.id);
      return {
        i: i + 1, name: mv.exists ? mv.name : m.move, type: mv.exists ? mv.type : 'Normal',
        cat: mv.exists ? mv.category : 'Status', bp: mv.exists ? mv.basePower : 0,
        pp: m.pp, maxpp: m.maxpp, disabled: !!m.disabled || (m.pp !== undefined && m.pp <= 0),
      };
    }) : [];
    this.hub.player(p.seat.pid, {
      t: 'request', kind: p.kind, moves, team,
      canSwitch: p.kind === 'switch' || !(act && act.trapped),
      deadline: p.deadline, now: Date.now(), turn: b.board.turn,
    });
  }

  // ───────────────────────── final ─────────────────────────
  adjudicate(b) {
    if (b.ended) return;
    const score = (id) => b.board.sides[id].team.reduce((n, m) => n + (m.fainted ? 0 : m.hp), 0);
    const a = score('p1'), c = score('p2');
    let seat = a === c ? Math.round(Math.random()) : a > c ? 0 : 1;
    this.log(`Tiempo agotado. Vida restante ${a} vs ${c} → gana asiento ${seat + 1}`);
    this.emit(b, [{ k: 'text', tone: 'warn', msg: '¡Se acabó el tiempo! Gana quien conserva más vida.' }]);
    this.finish(b, seat, 'time');
    try { b.stream.destroy(); } catch { /* */ }
  }

  finish(b, seat, reason) {
    if (b.ended) return;
    b.ended = true;
    Object.values(b.pending).forEach((p) => p && clearTimeout(p.timer));
    const wait = Math.max(0, b.animUntil - Date.now()) + 1200;
    this._later(b, wait, () => this.endGame(b, seat, reason));
  }

  endGame(b, seat, reason) {
    this.phase = 'ended';
    const winnerName = seat == null ? null : b.names[seat];
    this.result = {
      winnerSeat: seat, winnerName, reason, mode: this.mode,
      humanWon: seat != null && !this.seats[seat].bot && !this.seats[seat].autopilot,
      names: b.names, turns: b.board.turn, durationMs: Date.now() - b.startedAt,
      teams: [b.board.sides.p1.team, b.board.sides.p2.team],
    };
    this.log(`Fin: ${winnerName || 'empate'} (${reason}) en ${b.board.turn} turnos, ${Math.round(this.result.durationMs / 1000)}s`);
    const rec = {
      at: new Date().toISOString(), mode: this.mode, players: b.names, winner: winnerName,
      reason, turns: b.board.turn, seconds: Math.round(this.result.durationMs / 1000),
    };
    this.history.push(rec);
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.appendFileSync(path.join(DATA_DIR, 'history.jsonl'), JSON.stringify(rec) + '\n');
    } catch { /* no es crítico */ }
    this.destroyBattle();
    this.broadcast();
    clearTimeout(this.timers.idle);
    this.timers.idle = setTimeout(() => this.reset(), this.cfg.get('resultSeconds') * 1000);
  }

  // ───────────────────────── conexiones ─────────────────────────
  playerConnected(pid) {
    this.hub.player(pid, this.playerSnap(pid));
    const b = this.battle;
    if (b && !b.ended) for (const side of ['p1', 'p2']) this.sendRequest(b, side, true);
    this.hub.admins(this.adminSnap());
  }

  playerGone() { this.hub.admins(this.adminSnap()); }
}

module.exports = { GameManager };
