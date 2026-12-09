/**
 * Pure game formulas (plan sections 4, 6, 7, 8 and 10). No DOM, no state, so
 * they run in the browser and in the Node tools alike.
 */
import {
  TYPE_ADVANTAGE, TYPE_RESISTANCE, SUPER_EFFECTIVE, NOT_VERY_EFFECTIVE, SAME_TYPE_BONUS,
  CRIT_MULT, CATCH_RARITY_BASE, CATCH_LOW_LEVEL, CATCH_CAP, GROWTH, MAX_LEVEL, TRAINER_XP_MULT
} from './config.js';
import { DB, CONDITIONS } from './data.js';

/* ---- Stats (4.2) ---- */
export function statsAt(sp, level, mod = null) {
  const m = k => (mod && mod[k]) || 1;
  const b = sp.base;
  return {
    hp: Math.max(1, Math.floor((Math.floor(2 * b.hp * level / 100) + level + 10) * m('hp'))),
    attack: Math.max(1, Math.floor((Math.floor(2 * b.attack * level / 100) + 5) * m('attack'))),
    defence: Math.max(1, Math.floor((Math.floor(2 * b.defence * level / 100) + 5) * m('defence'))),
    speed: Math.max(1, Math.floor((Math.floor(2 * b.speed * level / 100) + 5) * m('speed')))
  };
}

export function randomStatMod(rng = Math.random) {
  const r = () => Math.round((0.9 + rng() * 0.2) * 100) / 100;
  return { hp: r(), attack: r(), defence: r(), speed: r() };
}

/* ---- Experience (8) ---- */
export function xpForLevel(growth, n) {
  if (n <= 1) return 0;
  const f = GROWTH[growth] || GROWTH['Medium Fast'];
  return f(Math.min(n, MAX_LEVEL));
}

export function levelForXp(growth, xp) {
  let lv = 1;
  while (lv < MAX_LEVEL && xp >= xpForLevel(growth, lv + 1)) lv++;
  return lv;
}

export function baseYield(sp) {
  const stageMult = sp.stage === 3 ? 2 : sp.stage === 2 ? 1.5 : 1;
  return Math.round(sp.bst / 4 * stageMult * (1 + 0.1 * ((sp.rarity || 1) - 1)));
}

export function xpGain(sp, level, isTrainer) {
  return Math.floor(baseYield(sp) * level / 7 * (isTrainer ? TRAINER_XP_MULT : 1));
}

/* ---- Type effectiveness (4.1) ---- */
export function effectiveness(moveType, defenderType) {
  if (!moveType || moveType === 'Status') return 1;
  if (TYPE_ADVANTAGE[moveType] === defenderType) return SUPER_EFFECTIVE;
  if ((TYPE_RESISTANCE[moveType] || []).includes(defenderType)) return NOT_VERY_EFFECTIVE;
  return 1;
}

/* ---- Damage (6.2) ---- */
/**
 * One hit of a damaging move. `crit` and `roll` are passed in so the battle
 * controls the random numbers (and the sim can make them deterministic).
 */
export function damageOf({ level, power, attack, defence, moveType, userType, defenderType, crit = false, roll = 1, critMult = CRIT_MULT, extra = 1 }) {
  if (power <= 0) return 0;
  const base = Math.floor(Math.floor((2 * level / 5 + 2) * power * attack / Math.max(1, defence)) / 50) + 2;
  // `extra` is the abilities' combined multiplier; `critMult` can be raised by an ability.
  const mult = effectiveness(moveType, defenderType)
    * (moveType === userType ? SAME_TYPE_BONUS : 1)
    * (crit ? critMult : 1)
    * extra
    * roll;
  return Math.max(1, Math.floor(base * mult));
}

/* ---- Catching (7.2) ---- */
export function catchChance(sp, level, hp, maxHp) {
  const missing = 1 - Math.max(0, hp) / Math.max(1, maxHp);
  if (level < CATCH_LOW_LEVEL) return Math.min(1, 0.97 + 0.03 * missing);
  const rarityBase = CATCH_RARITY_BASE[sp.rarity || 1] ?? 0.45;
  const hpFactor = 1 + 2 * missing;
  const levelFactor = level <= 10 ? 1 : Math.max(0.25, 1 - 0.015 * (level - 10));
  return Math.min(CATCH_CAP, rarityBase * hpFactor * levelFactor);
}

/** 0-3 wobbles before the result; closer odds wobble more. */
export function catchWobbles(chance, caught, rng = Math.random) {
  if (caught) return 3;
  return Math.min(2, Math.floor(chance * 3 + rng()));
}

/* ---- Spawns (10) ---- */
export function conditionKey(isNight, weather) {
  if (isNight) return weather === 'Sunny' ? 'Night Clear' : `Night ${weather}`;
  return `Day ${weather}`;
}

export function weightedPick(items, weightOf, rng = Math.random) {
  const total = items.reduce((s, it) => s + weightOf(it), 0);
  if (total <= 0) return null;
  let r = rng() * total;
  for (const it of items) {
    r -= weightOf(it);
    if (r < 0) return it;
  }
  return items[items.length - 1];
}

/** Picks a species and level for a grass encounter on `route`, or null if nothing can spawn. */
export function rollEncounter(route, cond, rng = Math.random) {
  if (!CONDITIONS.includes(cond)) return null;
  const table = DB.encounters.get(route) || [];
  const entry = weightedPick(table, e => e.weights[cond] || 0, rng);
  if (!entry) return null;
  const lv = weightedPick(entry.levels, l => l.weight, rng);
  return { species: entry.species, level: lv.level };
}

/* ---- Seeded RNG for weather ---- */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
