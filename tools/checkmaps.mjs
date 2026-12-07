// Static checks for the maps.
//  - rectangular grids and buildings inside the grid
//  - warps sit on doors/stairs and land on walkable, non-warp tiles
//  - every door, exit, sign and NPC can actually be reached from where the player arrives
//  - every route has a way between its exits that avoids tall grass
// Usage:  node tools/checkmaps.mjs
import { MAPS, mapTile, isSolid, TILE_GRASS } from '../js/maps.js';

const issues = [];
const add = m => issues.push(m);
const key = (x, y) => `${x},${y}`;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Where an NPC stands for path-finding: assume trainers with `aside` are beaten. */
const npcTiles = map => new Set((map.npcs || []).map(n => (n.aside ? key(n.aside.x, n.aside.y) : key(n.x, n.y))));

for (const [id, map] of Object.entries(MAPS)) {
  const w = map.rows[0].length, h = map.rows.length;
  map.rows.forEach((r, y) => { if (r.length !== w) add(`${id}: row ${y} is ${r.length} wide, expected ${w}`); });

  for (const b of map.buildings || []) {
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
      const t = mapTile(map, x, y);
      if (t !== 'H' && t !== 'D') add(`${id}: ${b.kind} building covers '${t}' at ${x},${y} (expected H or D)`);
    }
    let doors = 0;
    for (let x = b.x; x < b.x + b.w; x++) if (mapTile(map, x, b.y + b.h - 1) === 'D') doors++;
    if (!doors) add(`${id}: ${b.kind} building at ${b.x},${b.y} has no door on its bottom row`);
  }

  const warpAt = (mp, x, y) => (mp.warps || []).some(wp => wp.x === x && wp.y === y);
  for (const wp of map.warps || []) {
    if (!['D', 'M'].includes(mapTile(map, wp.x, wp.y))) add(`${id}: warp at ${wp.x},${wp.y} is on '${mapTile(map, wp.x, wp.y)}', not a door 'D' or stairs 'M'`);
    const dest = MAPS[wp.to];
    if (!dest) { add(`${id}: warp -> unknown map ${wp.to}`); continue; }
    if (isSolid(dest, wp.tx, wp.ty)) add(`${id}: warp -> ${wp.to} lands on solid '${mapTile(dest, wp.tx, wp.ty)}' at ${wp.tx},${wp.ty}`);
    if (warpAt(dest, wp.tx, wp.ty)) add(`${id}: warp -> ${wp.to} lands on a warp tile (would loop)`);
  }
  for (const ex of map.exits || []) {
    const dest = MAPS[ex.to];
    if (!dest) { add(`${id}: exit -> unknown map ${ex.to}`); continue; }
    if (isSolid(dest, ex.tx, ex.ty)) add(`${id}: exit -> ${ex.to} lands on solid '${mapTile(dest, ex.tx, ex.ty)}' at ${ex.tx},${ex.ty}`);
    if (warpAt(dest, ex.tx, ex.ty)) add(`${id}: exit -> ${ex.to} lands on a warp tile (would loop)`);
  }
  for (const s of map.signs || []) if (!isSolid(map, s.x, s.y)) add(`${id}: sign at ${s.x},${s.y} is walkable (put it on '=' or 'X')`);
  for (const n of map.npcs || []) {
    if (isSolid(map, n.x, n.y)) add(`${id}: NPC ${n.name} stands on solid '${mapTile(map, n.x, n.y)}'`);
    if (n.aside && isSolid(map, n.aside.x, n.aside.y)) add(`${id}: NPC ${n.name} steps aside onto a solid tile`);
  }

  /* ---- reachability from every arrival point ---- */
  const arrivals = [];
  for (const [oid, other] of Object.entries(MAPS)) {
    for (const wp of other.warps || []) if (wp.to === id) arrivals.push([wp.tx, wp.ty, `${oid} warp`]);
    for (const ex of other.exits || []) if (ex.to === id) arrivals.push([ex.tx, ex.ty, `${oid} exit`]);
  }
  if (id === 'player_house_up') arrivals.push([4, 5, 'new game']);
  if (!arrivals.length) { add(`${id}: nothing leads to this map`); continue; }

  const npcs = npcTiles(map);
  const walk = (x, y) => x >= 0 && y >= 0 && x < w && y < h && !isSolid(map, x, y) && !npcs.has(key(x, y));
  const seen = new Set();
  const q = [];
  for (const [x, y] of arrivals) if (walk(x, y) && !seen.has(key(x, y))) { seen.add(key(x, y)); q.push([x, y]); }
  while (q.length) {
    const [x, y] = q.shift();
    if (warpAt(map, x, y) && !arrivals.some(a => a[0] === x && a[1] === y)) continue; // stepping on a door teleports you
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (seen.has(key(nx, ny)) || !walk(nx, ny)) continue;
      seen.add(key(nx, ny)); q.push([nx, ny]);
    }
  }
  const reach = (x, y) => seen.has(key(x, y));
  const nextTo = (x, y) => DIRS.some(([dx, dy]) => reach(x + dx, y + dy));

  for (const wp of map.warps || []) if (!reach(wp.x, wp.y)) add(`${id}: door at ${wp.x},${wp.y} (to ${wp.to}) can't be reached`);
  for (const ex of map.exits || []) {
    const edgeY = ex.edge === 'north' ? 0 : h - 1;
    if (!ex.x.some(x => reach(x, edgeY))) add(`${id}: ${ex.edge} exit (to ${ex.to}) can't be reached`);
  }
  for (const s of map.signs || []) if (!nextTo(s.x, s.y)) add(`${id}: sign at ${s.x},${s.y} can't be read from anywhere`);
  for (const n of map.npcs || []) if (!nextTo(n.x, n.y)) add(`${id}: NPC ${n.name} can't be talked to`);
}

/* ---- every route can be crossed without stepping on tall grass ---- */
for (const [id, map] of Object.entries(MAPS)) {
  if (!map.route) continue;
  const exits = map.exits || [];
  const h = map.rows.length, w = map.rows[0].length;
  const npcs = new Set((map.npcs || []).map(n => key(n.x, n.y)));
  const blocked = (x, y) => x < 0 || y < 0 || x >= w || y >= h || isSolid(map, x, y)
    || mapTile(map, x, y) === TILE_GRASS || npcs.has(key(x, y));
  const edgeTiles = ex => ex.x.map(x => [x, ex.edge === 'north' ? 0 : h - 1]);
  for (let i = 0; i < exits.length; i++) {
    for (let j = i + 1; j < exits.length; j++) {
      const start = edgeTiles(exits[i]).filter(([x, y]) => !blocked(x, y));
      const goal = new Set(edgeTiles(exits[j]).map(([x, y]) => key(x, y)));
      const seen = new Set(start.map(([x, y]) => key(x, y)));
      const q = [...start];
      let found = false;
      while (q.length && !found) {
        const [x, y] = q.shift();
        if (goal.has(key(x, y))) { found = true; break; }
        for (const [dx, dy] of DIRS) {
          const nx = x + dx, ny = y + dy;
          if (seen.has(key(nx, ny)) || blocked(nx, ny)) continue;
          seen.add(key(nx, ny)); q.push([nx, ny]);
        }
      }
      if (!found) add(`${id}: no way from the ${exits[i].edge} exit to the ${exits[j].edge} exit avoids tall grass`);
    }
  }
}

if (issues.length) { console.log(`Map problems (${issues.length}):`); issues.forEach(i => console.log('  - ' + i)); process.exit(1); }
else console.log(`All ${Object.keys(MAPS).length} maps OK.`);
