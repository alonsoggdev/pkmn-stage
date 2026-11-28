'use strict';
// Rival automático. No es un genio, pero elige ataques razonables:
// daño esperado (potencia × STAB × eficacia × precisión × stat), cura si va
// justo de vida y cambia de Pokémon si el actual no puede hacer nada.
const { Dex } = require('@pkmn/sim');

const typesOf = (details) => {
  const sp = Dex.species.get(String(details).split(',')[0].trim());
  return sp.exists ? sp.types : ['Normal'];
};

function effectiveness(moveType, defTypes) {
  if (!Dex.getImmunity(moveType, defTypes)) return 0;
  return Math.pow(2, Dex.getEffectiveness(moveType, defTypes));
}

const hpFrac = (cond) => {
  if (!cond || cond.endsWith('fnt')) return 0;
  const [c, m] = cond.split(' ')[0].split('/').map(Number);
  return m ? c / m : 1;
};

function scoreMove(m, mon, myTypes, foeTypes, myHp) {
  const mv = Dex.moves.get(m.id);
  if (!mv.exists) return 10;
  if (mv.category === 'Status') {
    if (mv.heal || mv.flags?.heal) return myHp < 0.45 ? 80 : 3;
    if (mv.boosts && mv.target === 'self') return myHp > 0.6 ? 35 : 8;
    if (mv.status || mv.volatileStatus) return 22;
    return 12;
  }
  let bp = mv.basePower || 60; // potencia variable
  if (mv.multihit) bp *= Array.isArray(mv.multihit) ? 3 : mv.multihit;
  const stab = myTypes.includes(mv.type) ? 1.5 : 1;
  const eff = effectiveness(mv.type, foeTypes);
  const acc = mv.accuracy === true ? 1 : (mv.accuracy || 100) / 100;
  const stat = mon?.stats ? (mv.category === 'Physical' ? mon.stats.atk : mon.stats.spa) / 150 : 1;
  let s = bp * stab * eff * acc * Math.max(0.4, stat);
  if (mv.self?.volatileStatus === 'mustrecharge') s *= 0.6;
  if (mv.selfdestruct) s *= myHp < 0.3 ? 1 : 0.25;
  return s;
}

/**
 * @param request  petición del simulador para este lado
 * @param foe      { types:[...], hp:0..1 } del rival activo (puede ser null)
 * @returns choice string, p. ej. "move 2" o "switch 3"
 */
function choose(request, foe) {
  const foeTypes = foe?.types?.length ? foe.types : ['Normal'];
  const team = request.side.pokemon;
  const benchOptions = team
    .map((p, i) => ({ p, i: i + 1 }))
    .filter(({ p }) => !p.active && !p.condition.endsWith('fnt'));

  const matchup = (p) => {
    const myTypes = typesOf(p.details);
    const offense = Math.max(...p.moves.map((id) => {
      const mv = Dex.moves.get(id);
      if (!mv.exists || mv.category === 'Status') return 0;
      return (mv.basePower || 60) * (myTypes.includes(mv.type) ? 1.5 : 1) * effectiveness(mv.type, foeTypes);
    }), 0);
    const defense = Math.max(...foeTypes.map((t) => effectiveness(t, myTypes)), 0.25);
    return (offense / defense) * (0.4 + hpFrac(p.condition));
  };

  const bestSwitch = () => {
    if (!benchOptions.length) return null;
    return benchOptions.map((o) => ({ ...o, s: matchup(o.p) })).sort((a, b) => b.s - a.s)[0];
  };

  if (request.forceSwitch) {
    const b = bestSwitch();
    return b ? `switch ${b.i}` : 'default';
  }
  const act = request.active?.[0];
  if (!act) return 'default';

  const mon = team.find((p) => p.active);
  const myTypes = mon ? typesOf(mon.details) : ['Normal'];
  const myHp = mon ? hpFrac(mon.condition) : 1;
  const usable = act.moves
    .map((m, i) => ({ m, i: i + 1 }))
    .filter(({ m }) => !m.disabled && (m.pp === undefined || m.pp > 0));
  if (!usable.length) return 'move 1';

  const scored = usable
    .map(({ m, i }) => ({ i, s: scoreMove(m, mon, myTypes, foeTypes, myHp) * (0.9 + Math.random() * 0.2) }))
    .sort((a, b) => b.s - a.s);

  // ¿Merece la pena cambiar?
  const canSwitch = !act.trapped && !act.maybeTrapped && benchOptions.length > 0;
  if (canSwitch && scored[0].s < 28 && Math.random() < 0.6) {
    const b = bestSwitch();
    if (b && b.s > matchup(mon) * 1.8) return `switch ${b.i}`;
  }
  return `move ${scored[0].i}`;
}

module.exports = { choose, typesOf };
