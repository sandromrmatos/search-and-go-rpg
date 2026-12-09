/**
 * Checks the learnsets against the design rules in the plan (section 5).
 * Breaking a rule never stops the game from loading: the game lists the
 * problems on the title screen and in the console, and `node tools/validate.mjs`
 * prints them and exits with an error code.
 */
import { DB, CONDITIONS } from './data.js';
import { buffCapForLevel, drainCapForLevel } from './config.js';

const DRAWBACKS = new Set(['recoil', 'cooldown', 'recharge', 'charge', 'self_debuff']);

const strength = m => m.power * m.hits;
const isDamaging = m => m.type !== 'Status' && m.power > 0;
const hasDrawback = m => m.accuracy < 100 || m.effects.some(e => DRAWBACKS.has(e.kind));
function upsides(m) {
  const u = new Set();
  if (m.priority > 0) u.add('priority');
  if (m.hits > 1) u.add('multi-hit');
  for (const e of m.effects) {
    if (e.kind === 'drain') u.add('drain');
    if (e.kind === 'high_crit') u.add('high crit');
    if (e.kind === 'debuff_target' && isDamaging(m)) u.add('debuff chance');
    if (e.kind === 'buff_self' && isDamaging(m)) u.add('self buff');
    if (e.kind === 'inflict' && isDamaging(m)) u.add('status chance');
  }
  return u;
}

function ceilingFor(fam) {
  const stages = Math.max(...fam.members.map(m => m.stage));
  const rarity = Math.max(...fam.members.map(m => m.rarity || 1));
  const finalForm = fam.members.reduce((a, b) => (b.stage > a.stage ? b : a));
  if (rarity >= 4) return 160;
  if (stages >= 3 || finalForm.bst >= 300) return 150;
  if (stages === 2) return 120;
  return 100;
}

export function validateData() {
  const issues = [];
  const add = (fam, msg) => issues.push(`${fam}: ${msg}`);

  for (const fam of DB.families.values()) {
    const ls = fam.learnset;
    if (!ls.length) continue;
    const ownType = (fam.members.find(m => m.stage === 1) || fam.members[0]).type;

    // Lv1 move: always a Neutral damaging move.
    const first = ls.find(m => m.level === 1 && isDamaging(m));
    if (!first) add(fam.name, 'has no damaging move at Lv1');
    else if (first.type !== 'Neutral') add(fam.name, `Lv1 move ${first.name} must be Neutral (is ${first.type})`);

    // Learnset size.
    if (ls.length < 10 || ls.length > 14) add(fam.name, `has ${ls.length} moves (rule: 10-14)`);

    // 40-60% own-type damaging moves.
    const own = ls.filter(m => isDamaging(m) && m.type === ownType).length;
    const share = own / ls.length;
    if (share < 0.4 || share > 0.6) add(fam.name, `${own}/${ls.length} moves (${Math.round(share * 100)}%) are ${ownType} damaging moves (rule: 40-60%)`);

    const ceiling = ceilingFor(fam);
    ls.forEach((m, i) => {
      // Buff / debuff caps by learn level.
      for (const e of m.effects) {
        if ((e.kind === 'buff_self' || e.kind === 'debuff_target') && e.value > buffCapForLevel(m.level) + 1e-9) {
          add(fam.name, `${m.name} (Lv${m.level}) changes ${e.stat} by ${Math.round(e.value * 100)}%; the cap at this level is ${Math.round(buffCapForLevel(m.level) * 100)}%`);
        }
        if (e.kind === 'drain' && e.value > drainCapForLevel(m.level) + 1e-9) {
          add(fam.name, `${m.name} (Lv${m.level}) drains ${Math.round(e.value * 100)}%; the drain cap at this level is ${Math.round(drainCapForLevel(m.level) * 100)}%`);
        }
      }
      if (m.minLevel && m.level < m.minLevel) add(fam.name, `${m.name} is learned at Lv${m.level}, below its Min Level ${m.minLevel}`);
      if (isDamaging(m) && m.power > ceiling) add(fam.name, `${m.name} has power ${m.power}, above this line's ceiling of ${ceiling}`);

      // No dead moves (5.5).
      if (!isDamaging(m) || m.level === 1) return;
      const earlier = ls.slice(0, i).filter(isDamaging);
      const stronger = earlier.filter(e => strength(e) > strength(m));
      if (!stronger.length) return;
      const topOfType = ls.filter(x => isDamaging(x) && x.type === m.type).every(x => strength(x) <= strength(m));
      if (topOfType) return;                                  // (a) adds type coverage
      if (stronger.every(hasDrawback)) return;                // (b) the stronger ones all have a drawback
      const mine = upsides(m);
      if ([...mine].some(u => stronger.every(s => !upsides(s).has(u)))) return; // (c) has an upside they don't
      add(fam.name, `${m.name} (Lv${m.level}, ${m.type} ${strength(m)}) is a dead move: weaker than ${stronger.map(s => s.name).join(', ')} with no coverage, drawback or upside to justify it`);
    });
  }

  for (const [route, table] of DB.encounters) {
    for (const c of CONDITIONS) {
      if (!table.some(e => e.weights[c] > 0)) issues.push(`encounters ${route}: nothing can spawn in "${c}"`);
    }
  }
  return issues;
}
