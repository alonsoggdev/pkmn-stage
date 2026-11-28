'use strict';
// Traduce el protocolo de texto del simulador de Pokémon Showdown a eventos
// de alto nivel que entiende la pantalla del proyector, y mantiene un modelo
// del tablero (HP, estados, equipos) para poder reconectar a mitad de combate.
const { Dex } = require('@pkmn/sim');

const STATUS_ES = {
  brn: 'quemado', par: 'paralizado', slp: 'dormido', frz: 'congelado',
  psn: 'envenenado', tox: 'gravemente envenenado',
};
const STAT_ES = {
  atk: 'el Ataque', def: 'la Defensa', spa: 'el At. Esp.', spd: 'la Def. Esp.',
  spe: 'la Velocidad', accuracy: 'la Precisión', evasion: 'la Evasión',
};

// Duración (ms) que la pantalla tarda en reproducir cada evento.
const DURATIONS = {
  switch: 1500, move: 1300, damage: 900, heal: 800, faint: 1500,
  status: 900, text: 1000, forme: 900, turn: 200, win: 0,
};
const eventDuration = (ev) => DURATIONS[ev.k] ?? 600;
const totalDuration = (events) => events.reduce((n, e) => n + eventDuration(e), 0);

function parseHp(str) {
  // "123/200", "123/200 par", "0 fnt"
  const [hpPart, status = ''] = String(str || '').trim().split(' ');
  if (hpPart === '0') return { hp: 0, status: 'fnt' };
  const [cur, max] = hpPart.split('/').map(Number);
  if (!max) return { hp: 100, status };
  let pct = Math.round((cur / max) * 100);
  if (cur > 0 && pct < 1) pct = 1;
  return { hp: pct, status };
}

const speciesOf = (details) => String(details).split(',')[0].trim();
const levelOf = (details) => {
  const m = /, L(\d+)/.exec(details);
  return m ? Number(m[1]) : 100;
};
const sideOf = (ident) => String(ident).slice(0, 2); // "p1a: Name" -> "p1"
const nameOf = (ident) => String(ident).replace(/^p\d[a-z]?: /, '');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

class Board {
  constructor(names, teams) {
    this.turn = 0;
    this.weather = '';
    this.sides = {};
    ['p1', 'p2'].forEach((id, i) => {
      this.sides[id] = {
        name: names[i],
        active: null, // índice en team
        team: teams[i].map((p) => ({
          species: p.species || p.name, level: p.level || 100,
          hp: 100, status: '', fainted: false,
        })),
      };
    });
  }

  snapshot() {
    return JSON.parse(JSON.stringify({ turn: this.turn, weather: this.weather, sides: this.sides }));
  }

  activeMon(side) {
    const s = this.sides[side];
    return s && s.active != null ? s.team[s.active] : null;
  }

  _find(side, species) {
    const team = this.sides[side].team;
    let i = team.findIndex((p) => p.species === species);
    if (i < 0) i = team.findIndex((p) => p.species.split('-')[0] === species.split('-')[0]);
    return i;
  }

  _label(ident) {
    const side = sideOf(ident);
    const mon = this.activeMon(side);
    return mon ? mon.species : nameOf(ident);
  }

  /** Aplica líneas del protocolo y devuelve los eventos resultantes. */
  apply(lines) {
    const out = [];
    for (const raw of lines) {
      if (!raw.startsWith('|')) continue;
      const parts = raw.slice(1).split('|');
      const ev = this._line(parts[0], parts);
      if (ev) (Array.isArray(ev) ? ev : [ev]).forEach((e) => out.push(e));
    }
    return out;
  }

  _line(cmd, p) {
    switch (cmd) {
      case 'switch':
      case 'drag': {
        const side = sideOf(p[1]);
        const species = speciesOf(p[2]);
        const { hp, status } = parseHp(p[3]);
        let i = this._find(side, species);
        const s = this.sides[side];
        if (i < 0) { // forma desconocida: la añadimos
          s.team.push({ species, level: levelOf(p[2]), hp, status: '', fainted: false });
          i = s.team.length - 1;
        }
        s.active = i;
        const mon = s.team[i];
        mon.species = species; mon.hp = hp;
        mon.status = status === 'fnt' ? '' : status;
        mon.fainted = hp === 0;
        return {
          k: 'switch', side, species, level: mon.level, hp,
          status: mon.status, trainer: s.name, drag: cmd === 'drag',
        };
      }
      case 'detailschange':
      case '-formechange': {
        const side = sideOf(p[1]);
        const mon = this.activeMon(side);
        const species = speciesOf(p[2]);
        if (mon) mon.species = species;
        return { k: 'forme', side, species, msg: `¡${nameOf(p[1])} cambia a ${species}!` };
      }
      case 'move': {
        const side = sideOf(p[1]);
        const move = Dex.moves.get(p[2]);
        return {
          k: 'move', side, user: this._label(p[1]), move: p[2],
          type: move.exists ? move.type : 'Normal',
          cat: move.exists ? move.category : 'Status',
          msg: `¡${this._label(p[1])} usó ${p[2]}!`,
        };
      }
      case '-damage':
      case '-sethp': {
        const side = sideOf(p[1]);
        const { hp, status } = parseHp(p[2]);
        const mon = this.activeMon(side);
        const prev = mon ? mon.hp : hp;
        if (mon) { mon.hp = hp; if (status && status !== 'fnt') mon.status = status; }
        const from = (p[3] || '').replace('[from] ', '');
        return { k: 'damage', side, hp, prev, from: from.startsWith('[') ? '' : from };
      }
      case '-heal': {
        const side = sideOf(p[1]);
        const { hp } = parseHp(p[2]);
        const mon = this.activeMon(side);
        if (mon) mon.hp = hp;
        return { k: 'heal', side, hp, msg: `${this._label(p[1])} recupera salud.` };
      }
      case 'faint': {
        const side = sideOf(p[1]);
        const mon = this.activeMon(side);
        if (mon) { mon.fainted = true; mon.hp = 0; mon.status = ''; }
        return { k: 'faint', side, msg: `¡${this._label(p[1])} se debilitó!` };
      }
      case '-status': {
        const side = sideOf(p[1]);
        const mon = this.activeMon(side);
        if (mon) mon.status = p[2];
        return { k: 'status', side, status: p[2], msg: `¡${this._label(p[1])} está ${STATUS_ES[p[2]] || p[2]}!` };
      }
      case '-curestatus': {
        const side = sideOf(p[1]);
        const mon = this.activeMon(side);
        if (mon) mon.status = '';
        return { k: 'status', side, status: '', msg: `${this._label(p[1])} ya no está ${STATUS_ES[p[2]] || p[2]}.` };
      }
      case '-supereffective': return { k: 'text', tone: 'good', msg: '¡Es muy eficaz!' };
      case '-resisted': return { k: 'text', tone: 'meh', msg: 'No es muy eficaz...' };
      case '-crit': return { k: 'text', tone: 'good', msg: '¡Golpe crítico!' };
      case '-immune': return { k: 'text', tone: 'meh', msg: `No afecta a ${this._label(p[1])}...` };
      case '-miss': return { k: 'text', tone: 'meh', msg: `¡El ataque de ${this._label(p[1])} falló!` };
      case '-fail': return { k: 'text', tone: 'meh', msg: 'Pero falló...' };
      case '-boost':
      case '-unboost': {
        const n = Number(p[3]) || 1;
        const up = cmd === '-boost';
        const how = n >= 3 ? (up ? 'sube muchísimo' : 'baja muchísimo')
          : n === 2 ? (up ? 'sube mucho' : 'baja mucho') : (up ? 'sube' : 'baja');
        return { k: 'text', tone: up ? 'good' : 'meh', msg: `${cap(STAT_ES[p[2]] || p[2])} de ${this._label(p[1])} ${how}.` };
      }
      case '-weather':
        if ((p[2] || '').includes('[upkeep]')) return null;
        this.weather = p[1] === 'none' ? '' : p[1];
        return { k: 'text', msg: p[1] === 'none' ? 'El clima se calma.' : `Cambia el clima: ${p[1]}.` };
      case 'cant': {
        const why = { par: 'está paralizado', slp: 'está dormido', frz: 'está congelado', flinch: 'se amedrentó' }[p[2]];
        return { k: 'text', tone: 'meh', msg: `¡${this._label(p[1])} ${why || 'no puede moverse'}!` };
      }
      case '-ability':
        return { k: 'text', msg: `${this._label(p[1])}: ${p[2]}` };
      case '-start':
        if (p[2] === 'confusion') return { k: 'text', tone: 'meh', msg: `¡${this._label(p[1])} está confuso!` };
        return null;
      case 'turn':
        this.turn = Number(p[1]);
        return { k: 'turn', n: this.turn };
      case 'win':
        return { k: 'win', winnerName: p[1] };
      case 'tie':
        return { k: 'win', winnerName: null };
      default:
        return null;
    }
  }
}

module.exports = { Board, eventDuration, totalDuration, parseHp, speciesOf, levelOf, STATUS_ES };
