// Headless balance checks, using the same engine and CSV data as the game.
// Usage (from the search-and-go-rpg folder):  node tools/sim.mjs [runs]
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadDB, DB, CONDITIONS, species } from '../js/data.js';
import { Battle } from '../js/battle.js';
import { createCreature, isFainted, maxHp } from '../js/creature.js';
import { rollEncounter, catchChance } from '../js/formulas.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await loadDB(p => readFile(path.join(root, p), 'utf8'));
const RUNS = Number(process.argv[2]) || 2000;

/* ---- 1. Spawn tables: rolled rates vs the CSV weights ---- */
console.log('Spawn rates (rolled over 100k per condition, % / expected %):');
for (const [route, table] of DB.encounters) {
  for (const cond of CONDITIONS) {
    const counts = {};
    for (let i = 0; i < 100000; i++) {
      const e = rollEncounter(route, cond);
      counts[e.species] = (counts[e.species] || 0) + 1;
    }
    const total = table.reduce((s, e) => s + e.weights[cond], 0);
    const parts = table.filter(e => e.weights[cond] > 0).map(e => {
      const got = (counts[e.species] || 0) / 1000;
      const want = e.weights[cond] / total * 100;
      if (Math.abs(got - want) > 2) console.log(`  !! ${route} ${cond} ${e.species} off by more than 2%`);
      return `${e.species} ${got.toFixed(1)}/${want.toFixed(0)}`;
    });
    console.log(`  ${route} ${cond.padEnd(12)} ${parts.join(', ')}`);
  }
}

/* ---- 2. Catch odds table (plan 7.2) ---- */
const fake = (rarity) => ({ rarity });
console.log('\nCatch odds:');
for (const [label, r, lv] of [['Any Lv3', 1, 3], ['Common Lv5', 1, 5], ['Uncommon Lv5', 2, 5], ['Rare Lv20', 3, 20], ['Legendary Lv50', 5, 50]]) {
  const row = [1, 0.5, 0.1].map(f => (catchChance(fake(r), lv, f * 100, 100) * 100).toFixed(1) + '%');
  console.log(`  ${label.padEnd(15)} full ${row[0]}, half ${row[1]}, 10% ${row[2]}`);
}

/* ---- 3. Gym and trainer battles ---- */
function playerAction(b, bag) {
  const me = b.active('player');
  if (b.isLocked('player')) return { kind: 'auto' };
  if (bag.potion > 0 && me.hp / maxHp(me) < 0.3) { bag.potion--; return { kind: 'item', item: 'potion', target: b.sides.player.index }; }
  const usable = b.usableMoves('player');
  if (!usable.length) return { kind: 'move', index: -1 };
  let best = usable[0], score = -1;
  for (const i of usable) {
    const s = b.expectedDamage('player', b.moveFor('player', i));
    if (s > score) { score = s; best = i; }
  }
  return { kind: 'move', index: best };
}

function fight(teamSpec, trainerId, potions) {
  const t = DB.trainers.get(trainerId);
  const party = teamSpec.map(([n, lv]) => createCreature(n, lv));
  const enemies = t.team.map(m => createCreature(m.species, m.level));
  const b = new Battle({ party, enemies, kind: 'trainer', trainer: t });
  const bag = { potion: potions };
  for (let turn = 0; turn < 300; turn++) {
    b.resolveTurn(playerAction(b, bag));
    if (isFainted(b.active('enemy'))) {
      if (!b.nextEnemy()) return { win: true, turns: turn + 1 };
    }
    if (isFainted(b.active('player'))) {
      const next = party.findIndex(c => !isFainted(c));
      if (next < 0) return { win: false, turns: turn + 1 };
      b.forceSwitch(next);
    }
  }
  return { win: false, turns: 300, stalled: true };
}

const scenarios = [
  ['Bram vs Babybara 11 + Struto 9, 3 Potions', [['Babybara', 11], ['Struto', 9]], 'bram', 3],
  ['Bram vs Babybara 11 + Antheara North 9, 3 Potions', [['Babybara', 11], ['Antheara North', 9]], 'bram', 3],
  ['Bram vs Babybara 12 + Struto 10 + Floonleef 8, 3 Potions', [['Babybara', 12], ['Struto', 10], ['Floonleef', 8]], 'bram', 3],
  ['Bram vs Babybara 9 alone, 0 Potions', [['Babybara', 9]], 'bram', 0],
  ['Tomas vs Babybara 7', [['Babybara', 7]], 'tomas', 0],
  ['Mila vs Babybara 8', [['Babybara', 8]], 'mila', 0],
  ['Joel vs Babybara 9 + Antheara East 6', [['Babybara', 9], ['Antheara East', 6]], 'joel', 1],
  // Route 3 (arrive ~Lv12 after gym 1)
  ['Dale vs Babybara 12 + Struto 10', [['Babybara', 12], ['Struto', 10]], 'dale', 0],
  ['Sora vs Babybara 12 + Struto 10', [['Babybara', 12], ['Struto', 10]], 'sora', 1],
  ['Rhea vs Babybara 13 + Struto 11', [['Babybara', 13], ['Struto', 11]], 'rhea', 1],
  // Route 4 (~Lv14-15)
  ['Pip vs Babybara 14 + Batakaze 12 + Struto 12', [['Babybara', 14], ['Batakaze', 12], ['Struto', 12]], 'pip', 1],
  ['Nel vs Babybara 14 + Batakaze 12 + Struto 12', [['Babybara', 14], ['Batakaze', 12], ['Struto', 12]], 'nel', 1],
  ['Tess vs Babybara 15 + Batakaze 13 + Struto 13', [['Babybara', 15], ['Batakaze', 13], ['Struto', 13]], 'tess', 2],
  // Lumenvale Gym
  ['Lio vs Babybara 16 + Batakaze 15 + Struto 14', [['Babybara', 16], ['Batakaze', 15], ['Struto', 14]], 'lio', 1],
  ['Ivy vs Babybara 16 + Batakaze 15 + Struto 14', [['Babybara', 16], ['Batakaze', 15], ['Struto', 14]], 'ivy', 1],
  ['Lyrae vs Carmibara 19 + Shadowflit 18 + Strutalon 18, 4 Potions', [['Carmibara', 19], ['Shadowflit', 18], ['Strutalon', 18]], 'lyrae', 4],
  ['Lyrae vs Carmibara 20 + Shadowflit 19 + Strutalon 19, 4 Potions', [['Carmibara', 20], ['Shadowflit', 19], ['Strutalon', 19]], 'lyrae', 4],
  ['Lyrae vs Carmibara 18 + Batakaze 17 + Struto 17, 4 Potions', [['Carmibara', 18], ['Batakaze', 17], ['Struto', 17]], 'lyrae', 4]
];
console.log(`\nTrainer battles (${RUNS} runs each):`);
for (const [label, team, id, potions] of scenarios) {
  let wins = 0, turns = 0, stalls = 0;
  for (let i = 0; i < RUNS; i++) {
    const r = fight(team, id, potions);
    if (r.win) wins++;
    if (r.stalled) stalls++;
    turns += r.turns;
  }
  console.log(`  ${label.padEnd(58)} win ${(wins / RUNS * 100).toFixed(1)}%, avg ${(turns / RUNS).toFixed(1)} turns${stalls ? `, ${stalls} stalled` : ''}`);
}

/* ---- 4. Starter stats sanity ---- */
const bb = createCreature('Babybara', 5);
console.log(`\nBabybara Lv5 moves: ${bb.moves.map(m => m.name).join(', ')}; HP ${maxHp(bb)}`);
console.log(`Antheara East Lv7 moves: ${createCreature('Antheara East', 7).moves.map(m => m.name).join(', ')}`);
console.log(`Struto Lv5 moves: ${createCreature('Struto', 5).moves.map(m => m.name).join(', ')}`);
console.log(`Reddybara Lv41 moves: ${createCreature('Reddybara', 41).moves.map(m => m.name).join(', ')} (species type ${species('Reddybara').type})`);
