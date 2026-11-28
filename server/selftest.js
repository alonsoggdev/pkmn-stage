'use strict';
// Prueba rápida del motor: bot contra bot, sin red. `npm run test:sim`
const { BattleStreams, Teams } = require('@pkmn/sim');
const { TeamGenerators } = require('@pkmn/randoms');
const { Board, totalDuration } = require('./protocol');
const bot = require('./bot');
Teams.setGeneratorFactory(TeamGenerators);

async function one(size = 3) {
  const teams = [0, 1].map(() => Teams.generate('gen9randombattle').slice(0, size));
  const board = new Board(['A', 'B'], teams);
  const stream = new BattleStreams.BattleStream();
  const s = BattleStreams.getPlayerStreams(stream);
  const reqs = {};
  let turns = 0, animMs = 0, winner = null, errors = 0;
  const done = new Promise((resolve) => {
    (async () => {
      for await (const chunk of s.omniscient) {
        const ev = board.apply(chunk.split('\n'));
        animMs += totalDuration(ev);
        for (const e of ev) { if (e.k === 'turn') turns = e.n; if (e.k === 'win') { winner = e.winnerName; resolve(); } }
      }
    })();
  });
  for (const id of ['p1', 'p2']) {
    (async () => {
      for await (const chunk of s[id]) {
        for (const line of chunk.split('\n')) {
          if (line.startsWith('|error|')) { errors++; s.omniscient.write(`>${id} default`); }
          if (!line.startsWith('|request|')) continue;
          const req = JSON.parse(line.slice(9));
          if (req.wait) continue;
          const foeId = id === 'p1' ? 'p2' : 'p1';
          const fm = board.activeMon(foeId);
          const foe = fm ? { types: bot.typesOf(fm.species), hp: fm.hp / 100 } : null;
          s.omniscient.write(`>${id} ${bot.choose(req, foe)}`);
        }
      }
    })();
  }
  s.omniscient.write(`>start ${JSON.stringify({ formatid: 'gen9customgame@@@!Team Preview' })}
>player p1 ${JSON.stringify({ name: 'A', team: Teams.pack(teams[0]) })}
>player p2 ${JSON.stringify({ name: 'B', team: Teams.pack(teams[1]) })}`);
  await Promise.race([done, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 20000))]);
  try { stream.destroy(); } catch {}
  return { turns, animSec: Math.round(animMs / 1000), winner, errors };
}

(async () => {
  const N = Number(process.argv[2] || 6);
  const res = [];
  for (let i = 0; i < N; i++) res.push(await one());
  console.table(res);
  const avgTurns = res.reduce((a, r) => a + r.turns, 0) / N;
  const avgAnim = res.reduce((a, r) => a + r.animSec, 0) / N;
  console.log(`turnos medios: ${avgTurns.toFixed(1)} · animación media: ${avgAnim.toFixed(0)}s · errores: ${res.reduce((a, r) => a + r.errors, 0)}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
