/**
 * The whole mutable game: party, storage, bag, coins, flags, position and the
 * play-time clock. Kept as plain data under `G.save` so persist.js can write
 * it straight to JSON.
 */
import { START_COINS, START_DISCS, PARTY_SIZE, WILD_LOSS_PCT, SHINY_CHANCE, SHINY_TIERS } from './config.js';
import { createCreature, healFull, clampPp, isFainted } from './creature.js';
import { conditionKey } from './formulas.js';
import { isNight, timeOfDay, displayWeather, weatherAt } from './clock.js';

export const G = {
  save: null,
  _playStart: 0   // performance.now() at the last clock resume
};

export function newGame(playerName) {
  G.save = {
    version: 1,
    playerName: playerName || 'Red',
    coins: START_COINS,
    badges: [],
    flags: {},               // story flags: talkedToMum, hasStarter, badge1 ...
    bag: {},                 // the 5 starting Discs come from Prof. Laurel
    party: [],
    storage: [],
    map: 'player_house_up',
    x: 4, y: 5, dir: 'down',
    respawn: { map: 'mossbrook', x: 4, y: 6 },
    playMs: 0,
    weatherSeed: Math.floor(Math.random() * 1e9),
    seen: {}, caught: {},      // creature log
    shinyCaught: {},
    defeated: {}               // species -> number knocked out (drives shiny odds)
  };
}

/** Brings older saves up to date. */
export function migrateSave(s) {
  s.defeated = s.defeated || {};
  s.shinyCaught = s.shinyCaught || {};
  s.storage = s.storage || [];
  s.badges = s.badges || [];
  if (s.flags.badge1) s.flags.badge_colony = true;
  return s;
}

/* ---- defeats and shiny odds ---- */
export function recordDefeat(name) { G.save.defeated[name] = (G.save.defeated[name] || 0) + 1; }
export const defeatedCount = name => (G.save.defeated && G.save.defeated[name]) || 0;
export function shinyChanceFor(name) {
  const n = defeatedCount(name);
  for (const t of SHINY_TIERS) if (n >= t.defeated) return t.chance;
  return SHINY_CHANCE;
}

/** Species currently in the party or the Teleport Machine. */
export function ownedSpecies() {
  return new Set([...G.save.party, ...G.save.storage].map(c => c.species));
}

/* ---- clock ---- */
export function resumeClock() { G._playStart = performance.now(); }
export function pauseClock() { if (G._playStart) { G.save.playMs += performance.now() - G._playStart; G._playStart = 0; } }
export function nowMs() { return G.save.playMs + (G._playStart ? performance.now() - G._playStart : 0); }

export const isNightNow = () => isNight(nowMs());
export const timeOfDayNow = () => timeOfDay(nowMs());
export const weatherNow = () => weatherAt(nowMs(), G.save.weatherSeed);
export const displayWeatherNow = () => displayWeather(nowMs(), G.save.weatherSeed);
export const conditionNow = () => conditionKey(isNightNow(), weatherNow());

/* ---- flags ---- */
export const flag = k => !!G.save.flags[k];
export function setFlag(k, v = true) { G.save.flags[k] = v; }

/* ---- party ---- */
export const party = () => G.save.party;
export const partyAlive = () => G.save.party.some(c => !isFainted(c));
export function firstAliveIndex() { return G.save.party.findIndex(c => !isFainted(c)); }

export function giveCreature(speciesName, level) {
  const c = createCreature(speciesName, level);
  logSeen(speciesName); logCaught(speciesName);
  if (G.save.party.length < PARTY_SIZE) { G.save.party.push(c); return { to: 'party', creature: c }; }
  G.save.storage.push(c);
  return { to: 'storage', creature: c };
}

export function addCaught(creature) {
  logCaught(creature.species);
  if (creature.shiny) { G.save.shinyCaught = G.save.shinyCaught || {}; G.save.shinyCaught[creature.species] = true; }
  if (G.save.party.length < PARTY_SIZE) { G.save.party.push(creature); return 'party'; }
  G.save.storage.push(creature);
  return 'storage';
}

export function healParty() { G.save.party.forEach(healFull); }
export function reclampParty() { [...G.save.party, ...G.save.storage].forEach(clampPp); }

/* ---- bag ---- */
export const bagCount = id => G.save.bag[id] || 0;
export function addItem(id, n = 1) { G.save.bag[id] = bagCount(id) + n; }
export function useItem(id, n = 1) {
  if (bagCount(id) < n) return false;
  G.save.bag[id] -= n;
  if (G.save.bag[id] <= 0) delete G.save.bag[id];
  return true;
}

/* ---- coins ---- */
export function addCoins(n) { G.save.coins = Math.max(0, G.save.coins + n); }
/** Pay up to `amount`; returns what was actually paid (all coins if short). */
export function payCoins(amount) { const paid = Math.min(G.save.coins, amount); G.save.coins -= paid; return paid; }
export function loseWildPenalty() { const lost = Math.floor(G.save.coins * WILD_LOSS_PCT); G.save.coins -= lost; return lost; }

/* ---- creature log ---- */
export function logSeen(name) { G.save.seen[name] = true; }
export function logCaught(name) { G.save.seen[name] = true; G.save.caught[name] = true; }
export const seenCount = () => Object.keys(G.save.seen).length;
export const caughtCount = () => Object.keys(G.save.caught).length;

/* ---- blackout (plan 6.5) ---- */
export function blackout() {
  healParty();
  const r = G.save.respawn;
  G.save.map = r.map; G.save.x = r.x; G.save.y = r.y; G.save.dir = 'down';
}
export function setRespawn(map, x, y) { G.save.respawn = { map, x, y }; }
