/**
 * Loads the editable CSV files in /data and turns them into lookups the game
 * uses. Nothing here caches across page loads, so editing a CSV and
 * refreshing the page is all it takes to change the game.
 *
 * `readText(path)` is injected so the same loader works in the browser
 * (fetch) and in Node (fs) for tools/validate.mjs and tools/sim.mjs.
 */
import { parseCSV, parsePct, parseIntOr } from './csv.js';
import { TYPES, STRUGGLE, STATUS_NAMES } from './config.js';

export const DB = {
  species: new Map(),     // name -> species
  families: new Map(),    // family -> { name, members: [species], learnset: [move rows] }
  encounters: new Map(),  // route id -> [{ species, levels:[{level, weight}], weights:{cond: n} }]
  trainers: new Map(),    // id -> trainer
  abilities: new Map(),   // family -> { name, effects: [...], description }
  raids: new Map(),       // id -> raid boss
  heldItems: new Map(),   // id -> held item
  warnings: []
};

export const CONDITIONS = ['Day Sunny', 'Day Cloudy', 'Day Rain', 'Night Clear', 'Night Cloudy', 'Night Rain'];

const EFFECT_KINDS = {
  'buff self': 'buff_self', 'debuff target': 'debuff_target', 'self debuff': 'self_debuff',
  'recoil': 'recoil', 'drain': 'drain', 'cooldown': 'cooldown', 'recharge': 'recharge',
  'charge': 'charge', 'high crit': 'high_crit', 'guard': 'guard', 'heal self': 'heal_self',
  'inflict': 'inflict'
};
const statusName = v => STATUS_NAMES.find(s => s.toLowerCase() === String(v || '').trim().toLowerCase()) || null;
const STAT_NAMES = { attack: 'attack', atk: 'attack', defence: 'defence', defense: 'defence', def: 'defence', speed: 'speed', spd: 'speed' };
const STAT_EFFECTS = new Set(['buff_self', 'debuff_target', 'self_debuff']);

function warn(file, line, msg) { DB.warnings.push(`${file}${line ? ` line ${line}` : ''}: ${msg}`); }

function normType(t, file, line) {
  const s = (t || '').trim();
  if (!s) return 'Status';
  const hit = [...TYPES, 'Status'].find(x => x.toLowerCase() === s.toLowerCase());
  if (!hit) { warn(file, line, `unknown type "${s}", using Neutral`); return 'Neutral'; }
  return hit;
}

function parseEffect(row, n, file) {
  const raw = row[`Effect ${n}`];
  if (!raw) return null;
  const kind = EFFECT_KINDS[raw.toLowerCase().replace(/[_-]/g, ' ').trim()];
  if (!kind) { warn(file, row._line, `unknown effect "${raw}" on ${row.Move}`); return null; }
  const fx = { kind };
  if (kind === 'inflict') {
    // The "Stat" column holds the status condition's name.
    fx.status = statusName(row[`Effect ${n} Stat`]);
    if (!fx.status) { warn(file, row._line, `${row.Move}: "${row[`Effect ${n} Stat`]}" isn't a status condition (${STATUS_NAMES.join(', ')})`); return null; }
    fx.chance = parsePct(row[`Effect ${n} Chance`], 1);
    fx.value = 0;
    return fx;
  }
  const statRaw = (row[`Effect ${n} Stat`] || '').toLowerCase();
  if (STAT_EFFECTS.has(kind)) {
    fx.stat = STAT_NAMES[statRaw];
    if (!fx.stat) { warn(file, row._line, `effect "${raw}" on ${row.Move} needs a stat (Attack, Defence or Speed)`); return null; }
  }
  fx.value = parsePct(row[`Effect ${n} Value`], defaultValue(kind));
  fx.chance = parsePct(row[`Effect ${n} Chance`], 1);
  return fx;
}

function defaultValue(kind) {
  switch (kind) {
    case 'recoil': return 0.25;
    case 'drain': return 0.5;
    case 'high_crit': return 0.2;
    case 'guard': return 0.5;
    case 'heal_self': return 0.5;
    default: return 0;
  }
}

function loadSpecies(text) {
  const file = 'species.csv';
  for (const r of parseCSV(text)) {
    if (!r.Name) continue;
    const sp = {
      name: r.Name,
      family: r.Family || r.Name,
      stage: parseIntOr(String(r.Stage).replace(/\D/g, ''), 1),
      type: normType(r.Type, file, r._line),
      rarity: parseIntOr(r.Rarity, 0),
      evolvesTo: r['Evolves To'] || null,
      evolvesAt: parseIntOr(r['Evolves At Level'], 0) || null,
      base: {
        hp: parseIntOr(r.HP, 1), attack: parseIntOr(r.Attack, 1),
        defence: parseIntOr(r.Defence, 1), speed: parseIntOr(r.Speed, 1)
      },
      growth: r.Growth || 'Medium Fast',
      catchable: !/^(no|false|0)$/i.test(r.Catchable || 'yes'),
      image: r.Image || `${r.Name}.png`
    };
    if (sp.type === 'Status') { warn(file, r._line, `${sp.name} has no type`); sp.type = 'Neutral'; }
    sp.bst = sp.base.hp + sp.base.attack + sp.base.defence + sp.base.speed;
    DB.species.set(sp.name, sp);
    if (!DB.families.has(sp.family)) DB.families.set(sp.family, { name: sp.family, members: [], learnset: [] });
    DB.families.get(sp.family).members.push(sp);
  }
  // Evolved forms often have a blank rarity: they inherit it from their line.
  for (const fam of DB.families.values()) {
    const base = fam.members.find(m => m.rarity) || fam.members[0];
    for (const m of fam.members) if (!m.rarity) m.rarity = base?.rarity || 1;
  }
  for (const sp of DB.species.values()) {
    if (sp.evolvesTo && !DB.species.has(sp.evolvesTo)) warn(file, 0, `${sp.name} evolves into unknown species ${sp.evolvesTo}`);
    if (sp.evolvesTo && !sp.evolvesAt) warn(file, 0, `${sp.name} has no "Evolves At Level"`);
  }
}

function loadLearnsets(text) {
  const file = 'learnsets.csv';
  for (const r of parseCSV(text)) {
    if (!r.Family || !r.Move) continue;
    const fam = DB.families.get(r.Family);
    if (!fam) { warn(file, r._line, `unknown family "${r.Family}"`); continue; }
    const learnedByRaw = (r['Learned By'] || 'All').trim();
    const learnedBy = /^all$/i.test(learnedByRaw) || !learnedByRaw
      ? 'All'
      : learnedByRaw.split(/[|;/]/).map(s => s.trim()).filter(Boolean);
    if (learnedBy !== 'All') {
      for (const n of learnedBy) {
        if (!fam.members.some(m => m.name === n)) warn(file, r._line, `${r.Move}: "${n}" is not in the ${fam.name} family`);
      }
    }
    const type = normType(r.Type, file, r._line);
    const power = type === 'Status' ? 0 : parseIntOr(r.Power, 0);
    const move = {
      family: fam.name,
      level: Math.max(1, parseIntOr(r.Level, 1)),
      name: r.Move,
      learnedBy,
      type,
      power,
      hits: Math.max(1, parseIntOr(r.Hits, 1)),
      accuracy: Math.min(100, Math.max(1, parseIntOr(r.Accuracy, 100))),
      pp: Math.max(1, parseIntOr(r.PP, 10)),
      priority: parseIntOr(r.Priority, 0),
      effects: [parseEffect(r, 1, file), parseEffect(r, 2, file)].filter(Boolean),
      minLevel: parseIntOr(r['Min Level'], 0),
      source: r.Source || '',
      notes: r.Notes || '',
      line: r._line
    };
    if (type !== 'Status' && power <= 0) warn(file, r._line, `${move.name} is ${type} but has no power. Use type "Status" for power-0 moves`);
    fam.learnset.push(move);
  }
  for (const fam of DB.families.values()) {
    // Stable sort: same-level moves keep their order in the file.
    fam.learnset.sort((a, b) => a.level - b.level);
    if (!fam.learnset.length) warn(file, 0, `family ${fam.name} has no moves`);
  }
}

function loadEncounters(text) {
  const file = 'encounters.csv';
  for (const r of parseCSV(text)) {
    if (!r.Route || !r.Species) continue;
    if (!DB.species.has(r.Species)) { warn(file, r._line, `unknown species "${r.Species}"`); continue; }
    const levels = (r['Level Odds'] || '').split('|').map(p => {
      const [lv, w] = p.split(':').map(s => parseFloat(s));
      return { level: lv, weight: w };
    }).filter(x => Number.isFinite(x.level) && Number.isFinite(x.weight) && x.weight > 0);
    if (!levels.length) { warn(file, r._line, `${r.Species} has no valid "Level Odds" (format 2:35|3:40|4:25)`); continue; }
    const weights = {};
    for (const c of CONDITIONS) weights[c] = Math.max(0, parseFloat(r[c]) || 0);
    if (!DB.encounters.has(r.Route)) DB.encounters.set(r.Route, []);
    DB.encounters.get(r.Route).push({ species: r.Species, levels, weights });
  }
}

function loadTrainers(text) {
  const file = 'trainers.csv';
  for (const r of parseCSV(text)) {
    if (!r.Id) continue;
    const team = (r.Team || '').split('|').map(p => {
      const [name, lv] = p.split(':');
      return { species: (name || '').trim(), level: parseIntOr(lv, 5) };
    }).filter(m => {
      if (!DB.species.has(m.species)) { warn(file, r._line, `unknown species "${m.species}" in ${r.Id}'s team`); return false; }
      return true;
    });
    const items = {};
    for (const p of (r.Items || '').split('|')) {
      const [id, n] = p.split(':');
      if (id && id.trim()) items[id.trim().toLowerCase()] = parseIntOr(n, 1);
    }
    DB.trainers.set(r.Id, {
      id: r.Id, name: r.Name, cls: r.Class, reward: parseIntOr(r.Reward, 0),
      team, items, intro: r.Intro, defeat: r.Defeat, after: r.After,
      badge: r.Badge || null
    });
  }
}

/* ---------------- Abilities (data/abilities.csv) ---------------- */
const ABILITY_EFFECTS = {
  'deal damage': 'deal', 'take damage': 'take', 'stat boost': 'stat_boost',
  'stat after attack': 'stat_after_attack', 'stat after first hit': 'stat_after_first_hit',
  'heal end of turn': 'heal_end_turn', 'heal on move': 'heal_on_move',
  'crit chance': 'crit_chance', 'crit immune': 'crit_immune', 'crit damage': 'crit_damage',
  'inflict on hit': 'inflict_on_hit', 'status immune': 'status_immune',
  'faint damage': 'faint_damage', 'stat end of turn': 'stat_end_turn'
};
const WEATHERS = { clear: 'Clear', sunny: 'Clear', cloudy: 'Cloudy', rain: 'Rain', rainy: 'Rain' };
const list = v => (v || '').split(/[|;/]/).map(s => s.trim()).filter(Boolean);

function loadAbilities(text) {
  const file = 'abilities.csv';
  for (const r of parseCSV(text)) {
    if (!r.Family || !r.Effect) continue;
    const fam = DB.families.get(r.Family);
    if (!fam) { warn(file, r._line, `unknown family "${r.Family}"`); continue; }
    const kind = ABILITY_EFFECTS[r.Effect.toLowerCase().trim()];
    if (!kind) { warn(file, r._line, `unknown effect "${r.Effect}"`); continue; }
    const types = (v, col) => list(v).map(t => {
      const hit = TYPES.find(x => x.toLowerCase() === t.toLowerCase());
      if (!hit) warn(file, r._line, `unknown type "${t}" in ${col}`);
      return hit;
    }).filter(Boolean);
    const weather = r.Weather ? WEATHERS[r.Weather.toLowerCase().trim()] : null;
    if (r.Weather && !weather) warn(file, r._line, `unknown weather "${r.Weather}" (use Clear, Cloudy or Rain)`);
    const time = r.Time ? (/^night$/i.test(r.Time.trim()) ? 'Night' : /^day$/i.test(r.Time.trim()) ? 'Day' : null) : null;
    if (r.Time && !time) warn(file, r._line, `unknown time "${r.Time}" (use Day or Night)`);
    const stat = r.Stat ? STAT_NAMES[r.Stat.toLowerCase().trim()] : null;
    if (['stat_boost', 'stat_after_attack', 'stat_after_first_hit', 'stat_end_turn'].includes(kind) && !stat) {
      warn(file, r._line, `${r.Ability} needs a Stat (Attack, Defence or Speed)`); continue;
    }
    const status = r.Status ? statusName(r.Status) : null;
    // Text in Status/Chance/HP columns that isn't a status or a % is a description that spilled over a comma.
    const spilled = (r.Status && !status) || [r.Chance, r['Foe Min HP'], r['Max HP']].some(v => v && !/^\s*-?\d+(\.\d+)?\s*%?\s*$/.test(v));
    if (spilled) warn(file, r._line, `${r.Ability}: text ended up in the wrong column - put the Description in "double quotes" if it contains a comma`);
    if (kind === 'inflict_on_hit' && !status) { warn(file, r._line, `${r.Ability} needs a Status (${STATUS_NAMES.join(', ')})`); continue; }
    const value = parsePct(r.Value, 0);
    const fx = {
      kind, value, stat, status,
      chance: r.Chance ? parsePct(r.Chance, 1) : 1,
      foeMinHp: r['Foe Min HP'] ? parsePct(r['Foe Min HP'], 0) : 0,
      maxHp: r['Max HP'] ? parsePct(r['Max HP'], 1) : 1,
      moveTypes: types(r['Move Type'], 'Move Type'),
      attackerTypes: types(r['Attacker Type'], 'Attacker Type'),
      targetTypes: types(r['Target Type'], 'Target Type'),
      weather, time,
      minHp: r['Min HP'] ? parsePct(r['Min HP'], 0) : 0,
      text: (r.Description || '')
        .replace(/\{value\}/gi, `${Math.round(Math.abs(value) * 100)}%`)
        .replace(/\{chance\}/gi, `${Math.round((r.Chance ? parsePct(r.Chance, 1) : 1) * 100)}%`)
    };
    if (!DB.abilities.has(fam.name)) DB.abilities.set(fam.name, { name: r.Ability || 'Ability', effects: [] });
    const ab = DB.abilities.get(fam.name);
    ab.effects.push(fx);
  }
  for (const ab of DB.abilities.values()) ab.description = ab.effects.map(e => e.text).filter(Boolean).join(' ');
}

/** The ability of a species' family, or null. */
export function abilityOf(speciesName) {
  const sp = DB.species.get(speciesName);
  return (sp && DB.abilities.get(sp.family)) || null;
}

/* ---------------- Held items (data/helditems.csv) ---------------- */
const HELD_EFFECTS = {
  'heal below hp': 'heal_below', 'cure status': 'cure_status', 'survive at full hp': 'survive_full',
  'stat boost': 'stat_boost', 'ko debuff': 'ko_debuff', 'mirror debuff': 'mirror_debuff', 'heal bonus': 'heal_bonus'
};
function loadHeldItems(text) {
  const file = 'helditems.csv';
  for (const r of parseCSV(text)) {
    if (!r.Id) continue;
    const effect = HELD_EFFECTS[(r.Effect || '').toLowerCase().trim()];
    if (!effect) { warn(file, r._line, `unknown effect "${r.Effect}"`); continue; }
    const type = r.Type ? TYPES.find(t => t.toLowerCase() === r.Type.trim().toLowerCase()) : null;
    if (r.Type && !type) warn(file, r._line, `unknown type "${r.Type}"`);
    const stats = list(r.Stat).map(s => STAT_NAMES[s.toLowerCase()]).filter(Boolean);
    if (['stat_boost', 'ko_debuff'].includes(effect) && !stats.length) { warn(file, r._line, `${r.Name} needs a Stat`); continue; }
    const value = parsePct(r.Value, 0), trigger = parsePct(r['Trigger HP'], 0.5);
    DB.heldItems.set(r.Id, {
      id: r.Id, name: r.Name || r.Id, consumable: /^(yes|true|1)$/i.test(r.Consumable || ''),
      type, effect, value, stats, trigger, image: r.Image || '',
      description: (r.Description || '').replace(/\{value\}/gi, `${Math.round(value * 100)}%`).replace(/\{trigger\}/gi, `${Math.round(trigger * 100)}%`)
    });
  }
}
export const heldItem = id => (id && DB.heldItems.get(id)) || null;
/** Whether a creature of this species may hold the item (type-restricted items). */
export const canHold = (speciesName, id) => { const it = heldItem(id), sp = DB.species.get(speciesName); return !!(it && sp && (!it.type || it.type === sp.type)); };

/* ---------------- Raids (data/raids.csv) ---------------- */
function loadRaids(text) {
  const file = 'raids.csv';
  for (const r of parseCSV(text)) {
    if (!r.Id) continue;
    if (!DB.species.has(r.Species)) { warn(file, r._line, `unknown species "${r.Species}"`); continue; }
    const fam = familyOf(DB.species.get(r.Species));
    const moves = list(r.Moves).filter(m => {
      if (fam.learnset.some(x => x.name === m)) return true;
      warn(file, r._line, `${r.Species} has no move "${m}" in learnsets.csv`); return false;
    });
    DB.raids.set(r.Id, {
      id: r.Id, species: r.Species, level: parseIntOr(r.Level, 25),
      hpMult: parseFloat(r['HP Multiplier']) || 3,
      catchChance: parsePct(r['Catch Chance'], 0.3),
      moves, place: r.Place || '', intro: r.Intro || ''
    });
  }
}
export const raidForSpecies = name => [...DB.raids.values()].find(r => r.species === name) || null;

export async function loadDB(readText) {
  DB.species.clear(); DB.families.clear(); DB.encounters.clear(); DB.trainers.clear(); DB.abilities.clear(); DB.raids.clear(); DB.heldItems.clear();
  DB.warnings.length = 0;
  const [sp, ls, en, tr, ab, ra, hi] = await Promise.all([
    readText('data/species.csv'), readText('data/learnsets.csv'),
    readText('data/encounters.csv'), readText('data/trainers.csv'),
    readText('data/abilities.csv').catch(() => ''),
    readText('data/raids.csv').catch(() => ''),
    readText('data/helditems.csv').catch(() => '')
  ]);
  // Rows with too many cells: almost always a comma in a text cell that needs "quotes".
  for (const [file, text] of [['species.csv', sp], ['learnsets.csv', ls], ['encounters.csv', en], ['trainers.csv', tr], ['abilities.csv', ab], ['raids.csv', ra], ['helditems.csv', hi]]) {
    for (const r of parseCSV(text)) {
      if (r._overflow) warn(file, r._line, `has ${r._overflow} more cell(s) than there are columns - put text containing commas in "double quotes"`);
    }
  }
  loadHeldItems(hi);
  loadSpecies(sp);
  loadLearnsets(ls);
  loadEncounters(en);
  loadTrainers(tr);
  loadAbilities(ab);
  loadRaids(ra);
  return DB;
}

/* ---------------- Lookups ---------------- */

export const species = name => DB.species.get(name);
export const familyOf = sp => DB.families.get(sp.family);

export function canLearn(move, speciesName) {
  return move.learnedBy === 'All' || move.learnedBy.includes(speciesName);
}

/** The move row for a move a creature knows. Falls back to Struggle if it was removed from the CSV. */
export function moveDef(speciesName, moveName) {
  if (moveName === STRUGGLE.name) return STRUGGLE;
  const sp = species(speciesName);
  const fam = sp && familyOf(sp);
  const rows = fam ? fam.learnset.filter(m => m.name === moveName) : [];
  return rows.find(m => canLearn(m, speciesName)) || rows[0] || null;
}

/** Moves a wild or trainer creature knows at a level: the last 4 it could have learned. */
export function movesAtLevel(speciesName, level) {
  const sp = species(speciesName);
  const fam = familyOf(sp);
  const names = [];
  for (const m of fam.learnset) {
    if (m.level > level || !canLearn(m, speciesName)) continue;
    const i = names.indexOf(m.name);
    if (i >= 0) names.splice(i, 1);
    names.push(m.name);
  }
  return names.slice(-4);
}

/** Moves learned exactly at `level` by this species. */
export function movesLearnedAt(speciesName, level) {
  const fam = familyOf(species(speciesName));
  return fam.learnset.filter(m => m.level === level && canLearn(m, speciesName));
}

/**
 * Moves the new form learns on evolving: stage-locked moves it couldn't learn
 * before whose level has already passed, plus anything at exactly this level.
 */
export function movesOnEvolution(fromName, toName, level) {
  const fam = familyOf(species(toName));
  return fam.learnset.filter(m =>
    m.level <= level && canLearn(m, toName) && !canLearn(m, fromName));
}
