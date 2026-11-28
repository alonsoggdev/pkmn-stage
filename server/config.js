'use strict';
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'config.json');

// Valores por defecto pensados para que un combate NUNCA pase de ~8:30:
//  · 3 Pokémon por equipo (≈14 turnos de media)
//  · 20 s por turno (baja sola a 10 s / 6 s al acercarse el final)
//  · tope duro de 8,5 min: si no ha terminado, gana quien tenga más vida
const DEFAULTS = {
  title: 'TU BANDA',
  subtitle: '¿Te atreves a retarnos? Escanea y combate',
  turnSeconds: 20,
  teamSize: 3,
  maxMinutes: 8.5,
  countdownSeconds: 8,
  resultSeconds: 20,
  autoStart: true,
  allowNames: true,
};

const LIMITS = {
  turnSeconds: [8, 60], teamSize: [1, 6], maxMinutes: [2, 20],
  countdownSeconds: [3, 30], resultSeconds: [5, 120],
};

class Config {
  constructor() {
    this.values = { ...DEFAULTS };
    try {
      Object.assign(this.values, JSON.parse(fs.readFileSync(FILE, 'utf8')));
    } catch { /* primera vez */ }
  }

  get(k) { return this.values[k]; }

  all() { return { ...this.values }; }

  update(patch) {
    for (const [k, v] of Object.entries(patch || {})) {
      if (!(k in DEFAULTS)) continue;
      if (typeof DEFAULTS[k] === 'number') {
        let n = Number(v);
        if (!Number.isFinite(n)) continue;
        const [lo, hi] = LIMITS[k];
        n = Math.min(hi, Math.max(lo, n));
        this.values[k] = k === 'teamSize' ? Math.round(n) : n;
      } else if (typeof DEFAULTS[k] === 'boolean') {
        this.values[k] = !!v;
      } else {
        this.values[k] = String(v).slice(0, 80);
      }
    }
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(this.values, null, 2));
    } catch (e) { console.error('No se pudo guardar la config:', e.message); }
    return this.all();
  }
}

module.exports = { Config, DATA_DIR };
