/**
 * Creature instances. A creature is a plain object so it saves straight to
 * JSON. Move power, PP, effects etc. are always read from the CSV (moveDef),
 * so editing learnsets.csv changes creatures already in a save.
 */
import { species, moveDef, movesAtLevel, movesLearnedAt, familyOf, canLearn } from './data.js';
import { statsAt, randomStatMod, xpForLevel } from './formulas.js';
import { MAX_LEVEL, MAX_MOVES } from './config.js';

let uidCounter = 0;
const newUid = () => `${Date.now().toString(36)}-${(uidCounter++).toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

/** `shiny` only changes the sprite; stats, moves and catch odds are identical. It survives evolution. */
export function createCreature(speciesName, level, rng = Math.random, { shiny = false } = {}) {
  const sp = species(speciesName);
  if (!sp) throw new Error(`Unknown species ${speciesName}`);
  const c = {
    uid: newUid(),
    species: speciesName,
    shiny: !!shiny,
    level,
    xp: xpForLevel(sp.growth, level),
    statMod: randomStatMod(rng),
    hp: 0,
    moves: movesAtLevel(speciesName, level).map(name => ({ name, pp: moveDef(speciesName, name)?.pp ?? 1 }))
  };
  c.hp = stats(c).hp;
  return c;
}

export const speciesOf = c => species(c.species);
export const stats = c => {
  const s = statsAt(speciesOf(c), c.level, c.statMod);
  if (c.hpMult) s.hp = Math.round(s.hp * c.hpMult);   // raid bosses
  return s;
};

/** A raid boss: the species at `level` with HP multiplied and set moves. */
export function createRaidBoss(raid) {
  const c = createCreature(raid.species, raid.level);
  c.hpMult = raid.hpMult;
  if (raid.moves.length) c.moves = raid.moves.slice(0, MAX_MOVES).map(name => ({ name, pp: moveDef(raid.species, name)?.pp ?? 1 }));
  c.hp = stats(c).hp;
  return c;
}
export const maxHp = c => stats(c).hp;
export const isFainted = c => c.hp <= 0;
export const displayName = c => c.species;
/** Name with a star for shinies, for lists and info boxes. */
export const labelName = c => (c.shiny ? '\u2605' : '') + c.species;

export function maxPp(c, name) { return moveDef(c.species, name)?.pp ?? 1; }

/**
 * Moves the Move Tutor can teach: every move in its learnset up to its current
 * level that its current form can learn and it doesn't know right now. That
 * covers moves it forgot, moves it skipped, and moves from before it was caught.
 */
export function relearnableMoves(c) {
  const fam = familyOf(species(c.species));
  const seen = new Set(c.moves.map(m => m.name));
  const out = [];
  for (const m of fam.learnset) {
    if (m.level > c.level || seen.has(m.name) || !canLearn(m, c.species)) continue;
    seen.add(m.name);
    out.push(m);
  }
  return out;
}

/** Keeps saved PP valid if a move's PP was lowered in the CSV. */
export function clampPp(c) {
  for (const m of c.moves) m.pp = Math.min(m.pp, maxPp(c, m.name));
  c.hp = Math.min(c.hp, maxHp(c));
}

export function healFull(c) {
  c.hp = maxHp(c);
  for (const m of c.moves) m.pp = maxPp(c, m.name);
}

export function xpToNext(c) {
  if (c.level >= MAX_LEVEL) return 0;
  return xpForLevel(speciesOf(c).growth, c.level + 1) - c.xp;
}

/** Progress through the current level, 0..1, for the XP bar. */
export function xpProgress(c) {
  if (c.level >= MAX_LEVEL) return 1;
  const g = speciesOf(c).growth;
  const lo = xpForLevel(g, c.level), hi = xpForLevel(g, c.level + 1);
  return Math.max(0, Math.min(1, (c.xp - lo) / Math.max(1, hi - lo)));
}

export const canLevelUp = c => c.level < MAX_LEVEL && c.xp >= xpForLevel(speciesOf(c).growth, c.level + 1);

/**
 * Raises the level by one. HP goes up by however much max HP did, as in
 * Pokémon. Returns the stat change and the moves on offer at the new level.
 */
export function levelUp(c) {
  const before = stats(c);
  c.level += 1;
  const after = stats(c);
  if (c.hp > 0) c.hp = Math.min(after.hp, c.hp + (after.hp - before.hp));
  const newMoves = movesLearnedAt(c.species, c.level).filter(m => !knows(c, m.name));
  return { before, after, newMoves };
}

export const knows = (c, name) => c.moves.some(m => m.name === name);

/** Learns a move into a free slot, or replaces `replaceIndex`. */
export function learnMove(c, name, replaceIndex = null) {
  const entry = { name, pp: maxPp(c, name) };
  if (c.moves.length < MAX_MOVES) c.moves.push(entry);
  else if (replaceIndex != null) c.moves[replaceIndex] = entry;
}

export function evolutionTarget(c) {
  const sp = speciesOf(c);
  return sp.evolvesTo && sp.evolvesAt && c.level >= sp.evolvesAt ? sp.evolvesTo : null;
}

export function evolve(c, toName) {
  const before = maxHp(c);
  c.species = toName;
  const after = maxHp(c);
  if (c.hp > 0) c.hp = Math.min(after, c.hp + (after - before));
  for (const m of c.moves) m.pp = Math.min(m.pp, maxPp(c, m.name));
}
