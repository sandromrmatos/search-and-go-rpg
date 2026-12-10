/**
 * Game-wide tuning constants. Creature, move, spawn and trainer data lives in
 * the CSV files in /data; this file holds the rules that sit around them.
 */

export const TILE = 16;
export const VIEW_W = 240;
export const VIEW_H = 160;

/* ---- Types ---- */
export const TYPES = ['Neutral', 'Mystic', 'Wind', 'Celestial', 'Mechanic'];
/** Attacking move type -> creature type it hits for ×1.4 (same as Search and Go). */
export const TYPE_ADVANTAGE = { Mystic: 'Wind', Wind: 'Celestial', Celestial: 'Mystic', Mechanic: 'Neutral', Neutral: null };
/** Attacking move type -> creature types that take ×0.7 from it (same as Search and Go). */
export const TYPE_RESISTANCE = { Mechanic: ['Wind', 'Mystic', 'Celestial'], Wind: ['Mechanic'], Mystic: ['Neutral'], Celestial: ['Neutral'], Neutral: [] };
export const SUPER_EFFECTIVE = 1.4;
export const NOT_VERY_EFFECTIVE = 0.7;
export const SAME_TYPE_BONUS = 1.2;

export const TYPE_COLORS = {
  Neutral: '#a8a29a', Mystic: '#9b6bd6', Wind: '#5fc4c9', Celestial: '#e9b949', Mechanic: '#7d8a99', Status: '#c7c7c7'
};

/* ---- Battle ---- */
export const CRIT_CHANCE = 0.05;
export const CRIT_MULT = 1.25;
export const STAT_STAGE_MAX = 2.5;
export const STAT_STAGE_MIN = 0.4;
export const MAX_MOVES = 4;
export const PARTY_SIZE = 6;
export const TRAINER_XP_MULT = 1.5;
export const STRUGGLE = { name: 'Struggle', type: 'Neutral', power: 30, hits: 1, accuracy: 100, pp: 1, priority: 0, effects: [{ kind: 'recoil', value: 0.25 }] };

/* ---- Status conditions (same set as Search and Go) ----
   A move or ability gives one to the opponent. It stays until the creature
   faints or the battle ends (Iced and Loop wear off after `turns`). A creature
   can carry several different ones; the same one twice does nothing. */
export const STATUS_CONDITIONS = {
  Hallucination: { short: 'HALLU', chance: 0.25, blurb: '25% chance each turn that its attack hits itself instead.' },
  Lock:          { short: 'LOCK', blurb: "Can't use moves that raise its own stats." },
  Rust:          { short: 'RUST', blurb: "Can't use moves that lower the opponent's stats." },
  Flux:          { short: 'FLUX', chance: 0.25, blurb: "25% chance each turn that it can't move." },
  Loop:          { short: 'LOOP', turns: 3, blurb: 'Has to repeat the same move for 3 turns.' },
  Iced:          { short: 'ICED', turns: 3, blurb: 'Its Speed counts as 1 for 3 turns.' },
  Disorient:     { short: 'DISOR', blurb: "Can't use its 4th move." }
};
export const STATUS_NAMES = Object.keys(STATUS_CONDITIONS);

/* ---- Buff / debuff caps by learn level (plan 5.3) ---- */
export function buffCapForLevel(level) {
  if (level <= 20) return 0.25;
  if (level <= 40) return 0.40;
  return 0.50;
}

/* ---- Drain caps by learn level ---- */
export function drainCapForLevel(level) {
  if (level <= 20) return 0.30;
  if (level <= 40) return 0.40;
  return 0.50;
}

/* ---- Catching (plan 7.2) ---- */
export const CATCH_RARITY_BASE = { 1: 0.45, 2: 0.35, 3: 0.25, 4: 0.12, 5: 0.04 };
export const CATCH_LOW_LEVEL = 5;   // below this, catching is ~97-100%
export const CATCH_CAP = 0.95;

/* ---- World ---- */
export const ENCOUNTER_RATE = 0.10;      // per step onto tall grass
export const SHINY_CHANCE = 0.005;       // 0.5% of grass spawns are shiny (looks different, same stats)
/** Held item drops: once you've defeated `after` of a species in the wild, every further
    defeat of it has these chances to drop a held item (from data/helditems.csv). */
export const HELD_DROP = { after: 50, permanent: 0.02, consumable: 0.10 };
/** Shiny odds per species rise as you defeat more of that species (highest tier first). */
export const SHINY_TIERS = [{ defeated: 100, chance: 0.02 }, { defeated: 50, chance: 0.01 }];
export const ENCOUNTER_GRACE_STEPS = 3;  // no encounters for this many grass steps after a battle / entering a route
export const DAY_NIGHT_MS = 60 * 60 * 1000;   // switches every hour of play
export const WEATHER_MS = 20 * 60 * 1000;     // re-rolled every 20 minutes of play
export const WEATHER_WEIGHTS = { Sunny: 50, Cloudy: 30, Rain: 20 };

/* ---- Economy ---- */
export const START_COINS = 50;
export const START_DISCS = 5;
export const WILD_LOSS_PCT = 0.20;
export const ITEMS = {
  disc:   { id: 'disc',   name: 'Disc',   price: 10, desc: 'Throw at a wild creature to try to catch it.', catchMult: 1, battle: true },
  ultra_disc: { id: 'ultra_disc', name: 'Ultra Disc', price: 30, desc: 'Twice the catch chance of a Disc. Works in raids too.', catchMult: 2, battle: true },
  potion: { id: 'potion', name: 'Potion', price: 15, desc: 'Heals 20 HP.', heal: 20, battle: true, field: true },
  super_potion: { id: 'super_potion', name: 'Super Potion', price: 35, desc: 'Heals 50 HP.', heal: 50, battle: true, field: true },
  revive: { id: 'revive', name: 'Revive', price: 40, desc: 'Revives a fainted creature at 50% HP.', revive: 0.5, battle: true, field: true }
};
/** What the shops sell. A shop map can list its own `stock`; otherwise it sells this. */
export const SHOP_STOCK = ['disc', 'potion', 'revive'];

/* ---- Growth curves (plan 8.2) ---- */
export const GROWTH = {
  'Medium Fast': n => n ** 3,
  'Medium Slow': n => Math.max(0, Math.floor(1.2 * n ** 3 - 15 * n ** 2 + 100 * n - 140)),
  'Slow': n => Math.floor(1.25 * n ** 3)
};
export const MAX_LEVEL = 100;

export const SAVE_KEY = 'sag-rpg-save-v1';
