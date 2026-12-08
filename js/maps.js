/**
 * Maps for the demo. Each map is an ASCII grid plus metadata - a
 * hand-editable stand-in for Tiled JSON.
 *
 * Tile legend:
 *   '#' wall      '.' indoor floor   ',' grass ground   'P' path
 *   'T' tall grass (encounters)      '~' water (solid)  'R' tree (solid)
 *   'F' fence     'C' counter        'b' furniture      'D' door (walk on to warp)
 *   'H' building (solid; drawn by the `buildings` list) 'X' Teleport Machine (solid)
 *   '=' sign (solid; read from an adjacent tile)        'M' stairs mat (walkable)
 *   'L' ledge (jump down, one way)   ' ' void (solid)
 *
 * `buildings` gives each building its look (home, house, lab, center, shop, gym).
 * Warp landing tiles are always one step outside a door so they never loop.
 * NPCs with `aside` step to that tile once beaten (gym trainers that block the way).
 * Exits with `requires` need that story flag (e.g. a badge) to pass.
 * tools/checkmaps.mjs verifies all of this.
 */

export const TILE_SOLID = new Set(['#', '~', 'R', 'F', 'C', 'b', '=', 'H', 'W', 'r', 'X', ' ']);
export const TILE_GRASS = 'T';
export const TILE_LEDGE = 'L';

/* ---------- interior templates ---------- */
function center(name, back) {
  return {
    indoor: true, isCenter: true, name,
    rows: [
      '#########',
      '#CCCCC.X#',
      '#.......#',
      '#.......#',
      '#.......#',
      '#..b.b..#',
      '#...D...#',
      '#########'
    ],
    warps: [{ x: 4, y: 6, to: back[0], tx: back[1], ty: back[2], dir: 'down' }],
    signs: [{ x: 7, y: 1, script: 'teleport' }],
    npcs: [{ x: 3, y: 2, dir: 'down', sprite: 'nurse', name: 'Nurse', script: 'heal', sight: 0 }]
  };
}

function shop(name, back) {
  return {
    indoor: true, name,
    rows: [
      '#######',
      '#CCCC.#',
      '#.....#',
      '#.....#',
      '#.....#',
      '#..D..#',
      '#######'
    ],
    warps: [{ x: 3, y: 5, to: back[0], tx: back[1], ty: back[2], dir: 'down' }],
    npcs: [{ x: 3, y: 2, dir: 'down', sprite: 'clerk', name: 'Clerk', script: 'shop', sight: 0 }]
  };
}

function house(name, back, npcs) {
  return {
    indoor: true, name,
    rows: [
      '#######',
      '#bb..b#',
      '#.....#',
      '#.....#',
      '#..D..#',
      '#######'
    ],
    warps: [{ x: 3, y: 4, to: back[0], tx: back[1], ty: back[2], dir: 'down' }],
    npcs
  };
}

export const MAPS = {

  /* ================= Mossbrook ================= */
  player_house_up: {
    indoor: true, name: 'Your Room',
    rows: [
      '########',
      '#bb..=.#',
      '#....r.#',
      '#......#',
      '#....C.#',
      '#......#',
      '#...D..#',
      '########'
    ],
    warps: [{ x: 4, y: 6, to: 'player_house_down', tx: 1, ty: 2, dir: 'down' }],
    signs: [{ x: 5, y: 1, text: 'A games console. No time for that - adventure awaits!' }],
    npcs: []
  },

  player_house_down: {
    indoor: true, name: 'Home',
    rows: [
      '#########',
      '#M.bb.rr#',
      '#.......#',
      '#.C...r.#',
      '#.......#',
      '#.......#',
      '####D####'
    ],
    warps: [
      { x: 1, y: 1, to: 'player_house_up', tx: 4, ty: 5, dir: 'down' },
      { x: 4, y: 6, to: 'mossbrook', tx: 4, ty: 6, dir: 'down' }
    ],
    npcs: [{ x: 4, y: 3, dir: 'down', sprite: 'mum', name: 'Mum', script: 'mum', sight: 0 }]
  },

  lab: {
    indoor: true, name: "Prof. Laurel's Lab",
    rows: [
      '###########',
      '#C#CC#CC#C#',
      '#.........#',
      '#.b.....b.#',
      '#.b.b.b.b.#',
      '#.........#',
      '#....D....#',
      '###########'
    ],
    warps: [{ x: 5, y: 6, to: 'mossbrook', tx: 14, ty: 6, dir: 'down' }],
    npcs: [{ x: 5, y: 2, dir: 'down', sprite: 'prof', name: 'Prof. Laurel', script: 'prof', sight: 0 }]
  },

  mossbrook: {
    indoor: false, name: 'Mossbrook Town', route: null,
    rows: [
      'RRRRRRRRPPRRRRRRRR',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,HHHH,,PP,HHHHHHR',
      'R,HHHH,,PP,HHHHHHR',
      'R,HHDH,,PP,HHHDHHR',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,=,,,,,,,=,,,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,,,,,,,,,,,,,,,,R',
      'RRRRRRRRRRRRRRRRRR'
    ],
    buildings: [
      { kind: 'home', x: 2, y: 3, w: 4, h: 3 },
      { kind: 'lab', x: 11, y: 3, w: 6, h: 3 }
    ],
    warps: [
      { x: 4, y: 5, to: 'player_house_down', tx: 4, ty: 5, dir: 'up' },
      { x: 14, y: 5, to: 'lab', tx: 5, ty: 5, dir: 'up' }
    ],
    exits: [{ edge: 'north', x: [8, 9], to: 'route1', tx: 8, ty: 14, dir: 'up' }],
    signs: [
      { x: 5, y: 7, text: 'MOSSBROOK TOWN - where every journey begins.' },
      { x: 13, y: 7, text: "PROF. LAUREL'S LAB. Creature research in progress." }
    ],
    npcs: [
      { x: 10, y: 2, dir: 'left', sprite: 'boy', name: 'Gatekeeper', script: 'gate', sight: 0 },
      { x: 3, y: 9, dir: 'down', sprite: 'girl', name: 'Villager', script: 'villager1', sight: 0 }
    ]
  },

  /* ================= Route 1 ================= */
  route1: {
    indoor: false, name: 'Route 1', route: 'route1',
    rows: [
      'RRRRRRRRPPRRRRRRRR',
      'R,,,,,,,PP,,,,,,,R',
      'R,,TTT,,PP,,TTTT,R',
      'R,,TTT,,PP,,TTTT,R',
      'R,,TTT,,,,,,,TTT,R',
      'R,,,,,=,,,,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,TTT,,PP,,TTTT,R',
      'R,,TTT,,PP,,TTTT,R',
      'R,,TTT,,,,,,,TTT,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'RRRRRRRRPPRRRRRRRR'
    ],
    exits: [
      { edge: 'north', x: [8, 9], to: 'brightwater', tx: 8, ty: 13, dir: 'up' },
      { edge: 'south', x: [8, 9], to: 'mossbrook', tx: 8, ty: 1, dir: 'down' }
    ],
    signs: [{ x: 6, y: 5, text: 'ROUTE 1. Tall grass ahead - wild creatures live in it.' }],
    npcs: [{ x: 11, y: 7, dir: 'left', sprite: 'boy', name: 'Hiker', script: 'route1hint', sight: 0 }]
  },

  /* ================= Brightwater ================= */
  brightwater: {
    indoor: false, name: 'Brightwater City', route: null,
    rows: [
      'RRRRRRRRPPRRRRRRRR',
      'R,,,,,,,PP,,,,,,,R',
      'R,HHHH,,PP,,,,,,,R',
      'R,HHHH,,PP,,~~~~,R',
      'R,HHDH,,PP,,~~~~,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,=,,,,,,,,,,,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,,,,,,,,HHHH,,,,R',
      'R,,,,,,,,HHHH,,,,R',
      'R,,,,,,,,HHDH,,,,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'RRRRRRRRPPRRRRRRRR'
    ],
    buildings: [
      { kind: 'center', x: 2, y: 2, w: 4, h: 3 },
      { kind: 'shop', x: 9, y: 8, w: 4, h: 3 }
    ],
    warps: [
      { x: 4, y: 4, to: 'center', tx: 4, ty: 5, dir: 'up' },
      { x: 11, y: 10, to: 'shop', tx: 3, ty: 4, dir: 'up' }
    ],
    exits: [
      { edge: 'north', x: [8, 9], to: 'route2', tx: 8, ty: 20, dir: 'up' },
      { edge: 'south', x: [8, 9], to: 'route1', tx: 8, ty: 1, dir: 'down' }
    ],
    signs: [{ x: 5, y: 6, text: 'BRIGHTWATER CITY. The Creature Center heals your team for free.' }],
    npcs: [
      { x: 8, y: 7, dir: 'right', sprite: 'girl', name: 'Local', script: 'bw_discs', sight: 0 },
      { x: 14, y: 11, dir: 'up', sprite: 'boy', name: 'Fisher', script: 'bw_weather', sight: 0 },
      { x: 3, y: 12, dir: 'down', sprite: 'oldman', name: 'Elder', script: 'bw_night', sight: 0 }
    ]
  },
  center: center('Creature Center', ['brightwater', 4, 5]),
  shop: shop('Shop', ['brightwater', 11, 11]),

  /* ================= Route 2 ================= */
  route2: {
    indoor: false, name: 'Route 2', route: 'route2',
    rows: [
      'RRRRRRRRPPRRRRRRRR',
      'R,,,,,,,PP,,,,,,,R',
      'R,,TTTT,PP,,TTTT,R',
      'R,,TTTT,PP,,TTTT,R',
      'R,,TTTT,,,,,,TTT,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,,,,=,,,,,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,TTTT,PP,,TTTT,R',
      'R,,TTTT,PP,,TTTT,R',
      'R,,TTTT,,,,,,TTT,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,,,,,=,,,,R',
      'R,,TTTT,PP,,TTTT,R',
      'R,,TTTT,PP,,TTTT,R',
      'R,,,,,,,PP,,,,,,,R',
      'RRRRRRRRPPRRRRRRRR'
    ],
    exits: [
      { edge: 'north', x: [8, 9], to: 'pebblecrest', tx: 8, ty: 12, dir: 'up' },
      { edge: 'south', x: [8, 9], to: 'brightwater', tx: 8, ty: 1, dir: 'down' }
    ],
    signs: [
      { x: 5, y: 6, text: 'ROUTE 2. Stronger creatures roam here. Heal up before the Gym.' },
      { x: 12, y: 17, text: 'PEBBLECREST TOWN ahead - home of the first Gym.' }
    ],
    npcs: [
      // Met in this order walking north from Brightwater: easiest first.
      { x: 10, y: 16, dir: 'left', sprite: 'boy', name: 'Rookie Tomas', script: 'trainer', sight: 3, trainer: 'tomas' },
      { x: 10, y: 13, dir: 'left', sprite: 'girl', name: 'Picnicker Mila', script: 'trainer', sight: 4, trainer: 'mila' },
      { x: 7, y: 8, dir: 'right', sprite: 'clerk', name: 'Tinkerer Joel', script: 'trainer', sight: 4, trainer: 'joel' }
    ]
  },

  /* ================= Pebblecrest ================= */
  pebblecrest: {
    indoor: false, name: 'Pebblecrest Town', route: null,
    rows: [
      'RRRRRRRRPPRRRRRRRR',
      'R,,,,,,,PP,,,,,,,R',
      'RHHHHHH,PP,HHHH,,R',
      'RHHHHHH,PP,HHHH,,R',
      'RHHHHHH,PP,HHHH,,R',
      'RHHHDHH,PP,HHDH,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,=,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'RRRRRRRRPPRRRRRRRR'
    ],
    buildings: [
      { kind: 'gym', x: 1, y: 2, w: 6, h: 4 },
      { kind: 'center', x: 11, y: 2, w: 4, h: 4 }
    ],
    warps: [
      { x: 4, y: 5, to: 'gym', tx: 5, ty: 8, dir: 'up', requiresTrainers: ['tomas', 'mila', 'joel'], lockedRoute: 'Route 2' },
      { x: 13, y: 5, to: 'center_pc', tx: 4, ty: 5, dir: 'up' }
    ],
    exits: [
      { edge: 'north', x: [8, 9], to: 'route3', tx: 8, ty: 18, dir: 'up', requires: 'badge_colony',
        lockedText: ['Guard: Hold it! Only trainers with the COLONY BADGE may go on to Route 3.', 'Guard: Beat Leader Bram in the Gym first.'] },
      { edge: 'south', x: [8, 9], to: 'route2', tx: 8, ty: 1, dir: 'down' }
    ],
    signs: [{ x: 4, y: 7, text: 'PEBBLECREST GYM - Leader Bram. The all-rounder colony.' }],
    npcs: [{ x: 10, y: 1, dir: 'left', sprite: 'boy', name: 'Guard', script: 'gate1', sight: 0 }]
  },
  center_pc: center('Creature Center', ['pebblecrest', 13, 6]),

  gym: {
    indoor: true, name: 'Pebblecrest Gym',
    rows: [
      '###########',
      '#.........#',
      '#..#...#..#',
      '#.........#',
      '#.........#',
      '#.........#',
      '#..#...#..#',
      '#.........#',
      '#.........#',
      '#....D....#',
      '###########'
    ],
    warps: [{ x: 5, y: 9, to: 'pebblecrest', tx: 4, ty: 6, dir: 'down' }],
    npcs: [{ x: 5, y: 4, dir: 'down', sprite: 'leader', name: 'Leader Bram', script: 'trainer', sight: 4, trainer: 'bram' }]
  },

  /* ================= Route 3: rolling hills ================= */
  route3: {
    indoor: false, name: 'Route 3', route: 'route3',
    rows: [
      'RRRRRRRRPPRRRRRRRR',
      'R,,,,,,,PP,,,,,,,R',
      'R,TTTT,,PP,,TTTT,R',
      'R,TTTT,,PP,,TTTT,R',
      'R,TTTT,,,,,,TTTT,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,,,,=,,,,,,,,,,,R',
      'R,,TTTTT,,TTTTT,,R',
      'R,,TTTTT,,TTTTT,,R',
      'R,,TTTTT,,TTTTT,,R',
      'R,,,,,,,,,,,,,,,,R',
      'R,~~~~,,PP,,,,~~,R',
      'R,~~~~,,PP,,,,~~,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,TTTT,,PP,,TTTT,R',
      'R,TTTT,,PP,,TTTT,R',
      'R,,,,,,,,,,,,=,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'R,,,,,,,PP,,,,,,,R',
      'RRRRRRRRPPRRRRRRRR'
    ],
    exits: [
      { edge: 'north', x: [8, 9], to: 'route4', tx: 8, ty: 20, dir: 'up' },
      { edge: 'south', x: [8, 9], to: 'pebblecrest', tx: 8, ty: 1, dir: 'down' }
    ],
    signs: [
      { x: 5, y: 6, text: 'ROUTE 3. The hills are home to tougher creatures. Stay sharp!' },
      { x: 13, y: 16, text: 'North: WHISPERING FOREST.' }
    ],
    npcs: [
      // Met in this order walking north from Pebblecrest: easiest first.
      { x: 11, y: 17, dir: 'left', sprite: 'oldman', name: 'Hiker Dale', script: 'trainer', sight: 4, trainer: 'dale' },
      { x: 10, y: 13, dir: 'left', sprite: 'boy', name: 'Bird Keeper Sora', script: 'trainer', sight: 3, trainer: 'sora' },
      { x: 6, y: 5, dir: 'right', sprite: 'clerk', name: 'Mechanic Rhea', script: 'trainer', sight: 4, trainer: 'rhea' },
      { x: 3, y: 10, dir: 'down', sprite: 'girl', name: 'Walker', script: 'route3hint', sight: 0 }
    ]
  },

  /* ================= Route 4: Whispering Forest ================= */
  route4: {
    indoor: false, forest: true, name: 'Whispering Forest', route: 'route4',
    rows: [
      'RRRRRRRRPPRRRRRRRR',
      'RR,,,,,,PP,,,,,,RR',
      'RRTTTRR,PP,RTTTTRR',
      'RRTTTRR,PP,RTTTTRR',
      'RRTTT,,,,,,,TTTTRR',
      'RR,,,,,R,,R,,,,,RR',
      'RR,=,,,R,,R,,,,,RR',
      'RRRR,,,R,,R,,,RRRR',
      'RTTTT,,,,,,,TTTTTR',
      'RTTTT,,,,,RRTTTTTR',
      'RTTTT,,,,,,,TTTTTR',
      'RR,,,,,,,,,,,,,,RR',
      'RRRR,,,,PP,,,,RRRR',
      'RRTTTT,,PP,,TTTTRR',
      'RRTTTT,,PP,,TTTTRR',
      'RRTTTT,,PP,,TTTTRR',
      'RR,,,,,,PP,,,,,,RR',
      'RR,,R,,,PP,,,R,,RR',
      'RRTTTTT,PP,TTTTTRR',
      'RRTTTTT,PP,TTTTTRR',
      'RR,,,,,,PP,,,,,,RR',
      'RRRRRRRRPPRRRRRRRR'
    ],
    exits: [
      { edge: 'north', x: [8, 9], to: 'lumenvale', tx: 9, ty: 19, dir: 'up' },
      { edge: 'south', x: [8, 9], to: 'route3', tx: 8, ty: 1, dir: 'down' }
    ],
    signs: [{ x: 3, y: 6, text: 'WHISPERING FOREST. Lumenvale City lies beyond the trees.' }],
    npcs: [
      { x: 10, y: 16, dir: 'left', sprite: 'girl', name: 'Forager Pip', script: 'trainer', sight: 3, trainer: 'pip' },
      { x: 5, y: 11, dir: 'right', sprite: 'oldman', name: 'Moonwatcher Nel', script: 'trainer', sight: 4, trainer: 'nel' },
      { x: 9, y: 5, dir: 'left', sprite: 'boy', name: 'Ranger Tess', script: 'trainer', sight: 2, trainer: 'tess' },
      { x: 3, y: 16, dir: 'down', sprite: 'boy', name: 'Apprentice', script: 'route4hint', sight: 0 }
    ]
  },

  /* ================= Lumenvale City ================= */
  lumenvale: {
    indoor: false, name: 'Lumenvale City', route: null,
    rows: [
      'RRRRRRRRRPRRRRRRRRRR',
      'R,,,,,,,,,,,,,,,,,,R',
      'R,HHHH,,,,,,,,HHHH,R',
      'R,HHHH,,,,,,,,HHHH,R',
      'R,HDHH,,,,,,,,HHDH,R',
      'R,,,,,,,,PP,,,,,,,,R',
      'R,,,,,,HHHHHH,,,,,,R',
      'R,,,,,,HHHHHH,,,,,,R',
      'R,,,,,,HHHHHH,,,,,,R',
      'R,,,,,,HHHDHH,,,,,,R',
      'R,,,,=,,,PP,,,,,,,,R',
      'R,HHHH,,,PP,,,HHHH,R',
      'R,HHHH,,,PP,,,HHHH,R',
      'R,HHDH,,,PP,,,HHDH,R',
      'R,,,,,,,,PP,,,,,,,,R',
      'R,,,,,,,,PP,,HHHH,,R',
      'R,,,,,,,,PP,,HHHH,,R',
      'R,,,,,,,,PP,,HHDH,,R',
      'R,,,=,,,,PP,,,,,,,,R',
      'R,,,,,,,,PP,,,,,,,,R',
      'RRRRRRRRRPPRRRRRRRRR'
    ],
    buildings: [
      { kind: 'house', roof: 'green', x: 2, y: 2, w: 4, h: 3 },
      { kind: 'house', roof: 'brown', x: 14, y: 2, w: 4, h: 3 },
      { kind: 'gym', x: 7, y: 6, w: 6, h: 4 },
      { kind: 'center', x: 2, y: 11, w: 4, h: 3 },
      { kind: 'shop', x: 14, y: 11, w: 4, h: 3 },
      { kind: 'house', roof: 'teal', x: 13, y: 15, w: 4, h: 3 }
    ],
    warps: [
      { x: 3, y: 4, to: 'house_lv1', tx: 3, ty: 3, dir: 'up' },
      { x: 16, y: 4, to: 'house_lv2', tx: 3, ty: 3, dir: 'up' },
      { x: 10, y: 9, to: 'gym2', tx: 5, ty: 9, dir: 'up', requiresTrainers: ['dale', 'sora', 'rhea', 'pip', 'nel', 'tess'], lockedRoute: 'Route 3 and Whispering Forest' },
      { x: 4, y: 13, to: 'center_lv', tx: 4, ty: 5, dir: 'up' },
      { x: 16, y: 13, to: 'shop_lv', tx: 3, ty: 4, dir: 'up' },
      { x: 15, y: 17, to: 'house_lv3', tx: 3, ty: 3, dir: 'up' }
    ],
    exits: [{ edge: 'south', x: [9, 10], to: 'route4', tx: 8, ty: 1, dir: 'down' }],
    signs: [
      { x: 5, y: 10, text: 'LUMENVALE GYM - Leader Lyrae. The light of the stars.' },
      { x: 4, y: 18, text: 'LUMENVALE CITY - where the forest meets the stars.' }
    ],
    npcs: [
      { x: 9, y: 1, dir: 'down', sprite: 'boy', name: 'Guard', script: 'gate2', sight: 0 },
      { x: 12, y: 14, dir: 'left', sprite: 'girl', name: 'Local', script: 'lv_town1', sight: 0 }
    ]
  },
  center_lv: center('Creature Center', ['lumenvale', 4, 14]),
  shop_lv: shop('Shop', ['lumenvale', 16, 14]),
  house_lv1: house("Scholar's House", ['lumenvale', 3, 5],
    [{ x: 2, y: 2, dir: 'down', sprite: 'oldman', name: 'Scholar', script: 'lv_types', sight: 0 }]),
  house_lv2: house("Veteran's House", ['lumenvale', 16, 5],
    [{ x: 2, y: 2, dir: 'down', sprite: 'boy', name: 'Veteran', script: 'lv_moves', sight: 0 }]),
  house_lv3: house("Weather Watcher's House", ['lumenvale', 15, 18],
    [{ x: 2, y: 2, dir: 'down', sprite: 'girl', name: 'Watcher', script: 'lv_spawns', sight: 0 }]),

  gym2: {
    indoor: true, name: 'Lumenvale Gym',
    rows: [
      '###########',
      '#.........#',
      '#.........#',
      '#.........#',
      '#####.#####',
      '#.........#',
      '#.........#',
      '#####.#####',
      '#.........#',
      '#.........#',
      '#....D....#',
      '###########'
    ],
    warps: [{ x: 5, y: 10, to: 'lumenvale', tx: 10, ty: 10, dir: 'down' }],
    npcs: [
      { x: 5, y: 7, dir: 'down', sprite: 'boy', name: 'Stargazer Lio', script: 'trainer', sight: 2, trainer: 'lio', aside: { x: 4, y: 8 } },
      { x: 5, y: 4, dir: 'down', sprite: 'girl', name: 'Gardener Ivy', script: 'trainer', sight: 2, trainer: 'ivy', aside: { x: 4, y: 5 } },
      { x: 5, y: 1, dir: 'down', sprite: 'leader', name: 'Leader Lyrae', script: 'trainer', sight: 2, trainer: 'lyrae' }
    ]
  }
};

export function mapTile(map, x, y) {
  if (y < 0 || y >= map.rows.length) return '#';
  const row = map.rows[y];
  if (x < 0 || x >= row.length) return '#';
  return row[x];
}

export function isSolid(map, x, y) {
  const t = mapTile(map, x, y);
  if (t === TILE_LEDGE) return false; // one-way; movement handles it
  return TILE_SOLID.has(t);
}

export const mapWidth = map => Math.max(...map.rows.map(r => r.length));
export const mapHeight = map => map.rows.length;
