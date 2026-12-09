/** Canvas setup and all low-level drawing: tiles, characters, panels, text. */
import { TILE, VIEW_W, VIEW_H } from './config.js';
import { mapTile, mapWidth, mapHeight } from './maps.js';
import { CHAR_COLORS, creatureImage } from './sprites.js';

let _ctx = null, _canvas = null;

/**
 * The game is laid out in a 240x160 logical space, but the canvas backing
 * store is sized to real device pixels and every draw is scaled up by a whole
 * number. That keeps text and HP numbers sharp, where stretching a 240x160
 * bitmap made them blurry.
 */
export function initCanvas(canvas) {
  _canvas = canvas;
  _ctx = canvas.getContext('2d');
  resize();
  window.addEventListener('resize', resize);
  return _ctx;
}

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const maxW = window.innerWidth - 8, maxH = window.innerHeight * 0.72;
  const cssScale = Math.max(1, Math.min(maxW / VIEW_W, maxH / VIEW_H));
  // Whole device pixels per logical pixel, so tiles never get seams.
  const k = Math.max(1, Math.floor(cssScale * dpr));
  _canvas.width = VIEW_W * k;
  _canvas.height = VIEW_H * k;
  _canvas.style.width = (VIEW_W * k / dpr) + 'px';
  _canvas.style.height = (VIEW_H * k / dpr) + 'px';
  _ctx.setTransform(k, 0, 0, k, 0, 0);
  _ctx.imageSmoothingEnabled = false;
}

export const getCtx = () => _ctx;

/* ---- tile appearance ---- */
const TILE_STYLE = {
  '#': { fill: '#3a3f44', top: '#4a5056' },
  '.': { fill: '#d8c8a8', top: '#e6d8bc' },
  ',': { fill: '#5aa64a', top: '#67b356' },
  'P': { fill: '#cbb487', top: '#d8c39a' },
  'T': { fill: '#2f7d3a', top: '#3c9048', grass: true },
  '~': { fill: '#3a7bd5', top: '#4f8fe0', wave: true },
  'R': { fill: '#1f5f2a', top: '#2a7d38', tree: true },
  'F': { fill: '#9a7b4a', top: '#b08f57' },
  'C': { fill: '#8a6f4a', top: '#a07f54' },
  'b': { fill: '#b06a4a', top: '#c47c57' },
  'D': { fill: '#6a4a2a', top: '#8a5a33', door: true },
  'M': { fill: '#c0a0d0', top: '#d0b0e0' },
  'N': { fill: '#f0a0b0', top: '#ffb0c0' },
  'S': { fill: '#a0d0c0', top: '#b0e0d0' },
  'B': { fill: '#c8b4e6', top: '#d8c4f0' },
  'G': { fill: '#c0c0c8', top: '#d0d0d8' },
  '=': { fill: '#6a4a2a', top: '#8a5a33', sign: true },
  'H': { fill: '#8a5a44', top: '#b5b0ac', wall: true },
  'W': { fill: '#8a5a44', top: '#8fb8d8', window: true },
  'r': { fill: '#7a3b33', top: '#9a4b43', roof: true },
  'L': { fill: '#4a8a3a', top: '#67b356', ledge: true },
  'X': { fill: '#d8c8a8', top: '#e6d8bc', machine: true },
  'Q': { fill: '#2a2240', top: '#2a2240', crystal: true },
  ' ': { fill: '#000', top: '#000' }
};
const DEFAULT_STYLE = { fill: '#5aa64a', top: '#67b356' };

export function drawMap(map, camX, camY, frame) {
  const w = mapWidth(map), h = mapHeight(map);
  const startX = Math.floor(camX / TILE) - 1, startY = Math.floor(camY / TILE) - 1;
  const endX = startX + Math.ceil(VIEW_W / TILE) + 2, endY = startY + Math.ceil(VIEW_H / TILE) + 2;
  for (let y = startY; y <= endY; y++) {
    for (let x = startX; x <= endX; x++) {
      const t = (x < 0 || y < 0 || x >= w || y >= h) ? (map.indoor ? '#' : 'R') : mapTile(map, x, y);
      drawTile(t, x * TILE - camX, y * TILE - camY, frame, x, y);
    }
  }
}

function drawTile(t, px, py, frame, tx, ty) {
  const s = TILE_STYLE[t] || DEFAULT_STYLE;
  const ground = (t === 'T' || t === 'R' || t === 'H' || t === 'W' || t === 'r') ? ',' : t;
  // Base ground under props so trees/grass sit on green.
  const under = (t === 'R' || t === 'T' || t === 'L') ? TILE_STYLE[','] : s;
  _ctx.fillStyle = under.fill; _ctx.fillRect(px, py, TILE, TILE);
  _ctx.fillStyle = under.top; _ctx.fillRect(px, py, TILE, TILE - 3);

  if (t === 'T') {
    _ctx.fillStyle = '#2f7d3a';
    for (let i = 0; i < 3; i++) { const gx = px + 2 + i * 5; _ctx.fillRect(gx, py + 8, 3, 7); }
    _ctx.fillStyle = '#3c9048';
    for (let i = 0; i < 3; i++) { const gx = px + 3 + i * 5; _ctx.fillRect(gx, py + 6, 1, 4); }
  } else if (t === 'R') {
    _ctx.fillStyle = '#1f5f2a'; _ctx.beginPath(); _ctx.arc(px + 8, py + 7, 7, 0, Math.PI * 2); _ctx.fill();
    _ctx.fillStyle = '#2a7d38'; _ctx.beginPath(); _ctx.arc(px + 6, py + 5, 4, 0, Math.PI * 2); _ctx.fill();
    _ctx.fillStyle = '#5a3b22'; _ctx.fillRect(px + 7, py + 12, 2, 3);
  } else if (s.wave) {
    _ctx.fillStyle = 'rgba(255,255,255,0.25)';
    const off = Math.sin(frame / 20 + tx) * 2;
    _ctx.fillRect(px + 2, py + 7 + off, 5, 1); _ctx.fillRect(px + 9, py + 10 - off, 4, 1);
  } else if (s.roof) {
    _ctx.fillStyle = '#7a3b33'; _ctx.fillRect(px, py, TILE, TILE);
    _ctx.fillStyle = '#9a4b43'; _ctx.fillRect(px, py, TILE, 6);
  } else if (s.wall) {
    _ctx.fillStyle = '#b5b0ac'; _ctx.fillRect(px, py, TILE, TILE);
    _ctx.fillStyle = '#8a8580'; _ctx.fillRect(px, py + TILE - 4, TILE, 4);
  } else if (s.window) {
    _ctx.fillStyle = '#b5b0ac'; _ctx.fillRect(px, py, TILE, TILE);
    _ctx.fillStyle = '#8fb8d8'; _ctx.fillRect(px + 3, py + 3, TILE - 6, TILE - 7);
  } else if (s.door) {
    _ctx.fillStyle = '#b5b0ac'; _ctx.fillRect(px, py, TILE, TILE);
    _ctx.fillStyle = '#5a3b22'; _ctx.fillRect(px + 3, py + 2, TILE - 6, TILE - 2);
    _ctx.fillStyle = '#d8c39a'; _ctx.fillRect(px + 10, py + 8, 2, 2);
  } else if (s.sign) {
    _ctx.fillStyle = '#8a5a33'; _ctx.fillRect(px + 3, py + 4, TILE - 6, 7);
    _ctx.fillStyle = '#5a3b22'; _ctx.fillRect(px + 7, py + 10, 2, 4);
  } else if (s.ledge) {
    _ctx.fillStyle = '#3a5f2a'; _ctx.fillRect(px, py + TILE - 5, TILE, 5);
    _ctx.fillStyle = '#2a4a1f'; _ctx.fillRect(px, py + TILE - 2, TILE, 2);
  } else if (s.crystal) {
    // Raid crystal tile: violet facets that shimmer.
    _ctx.fillStyle = '#2a2240'; _ctx.fillRect(px, py, TILE, TILE);
    const g = 0.6 + 0.4 * Math.sin(frame / 12 + tx + ty);
    _ctx.fillStyle = `rgba(170,120,255,${g})`;
    _ctx.beginPath(); _ctx.moveTo(px + 8, py + 1); _ctx.lineTo(px + 14, py + 8); _ctx.lineTo(px + 8, py + 15); _ctx.lineTo(px + 2, py + 8); _ctx.closePath(); _ctx.fill();
    _ctx.fillStyle = 'rgba(255,255,255,0.7)'; _ctx.fillRect(px + 7, py + 4, 2, 5);
  } else if (s.machine) {
    // Teleport Machine: a console with a glowing screen.
    _ctx.fillStyle = '#4a5468'; _ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
    _ctx.fillStyle = '#2b3242'; _ctx.fillRect(px + 1, py + 11, TILE - 2, 4);
    const glow = 0.6 + 0.4 * Math.sin(frame / 15);
    _ctx.fillStyle = `rgba(90,220,240,${glow})`; _ctx.fillRect(px + 3, py + 3, TILE - 6, 6);
    _ctx.fillStyle = '#e04848'; _ctx.fillRect(px + 4, py + 12, 2, 2);
    _ctx.fillStyle = '#48c048'; _ctx.fillRect(px + 8, py + 12, 2, 2);
  } else if (t === '#') {
    _ctx.fillStyle = '#3a3f44'; _ctx.fillRect(px, py, TILE, TILE);
    _ctx.fillStyle = '#4a5056'; _ctx.fillRect(px + 1, py + 1, TILE - 2, 2);
  } else if (t === 'C') {
    _ctx.fillStyle = '#a07f54'; _ctx.fillRect(px, py + 4, TILE, TILE - 4);
    _ctx.fillStyle = '#c0995f'; _ctx.fillRect(px, py + 4, TILE, 3);
  }
}

/** A little 2-frame walking person. dir in up/down/left/right. */
export function drawCharacter(px, py, sprite, dir, step) {
  const [body, hair, skin] = CHAR_COLORS[sprite] || CHAR_COLORS.player;
  const bob = step ? 1 : 0;
  // shadow
  _ctx.fillStyle = 'rgba(0,0,0,0.25)'; _ctx.beginPath(); _ctx.ellipse(px + 8, py + 15, 5, 2, 0, 0, Math.PI * 2); _ctx.fill();
  // body
  _ctx.fillStyle = body; _ctx.fillRect(px + 4, py + 7 + bob, 8, 7 - bob);
  // legs
  _ctx.fillStyle = hair; _ctx.fillRect(px + 4, py + 13, 3, 2); _ctx.fillRect(px + 9, py + 13, 3, 2);
  // head
  _ctx.fillStyle = skin; _ctx.fillRect(px + 4, py + 2, 8, 6);
  _ctx.fillStyle = hair; _ctx.fillRect(px + 3, py + 1, 10, 3);
  if (dir === 'down') { _ctx.fillRect(px + 5, py + 2, 1, 3); _ctx.fillRect(px + 10, py + 2, 1, 3); }
  _ctx.fillStyle = '#222';
  if (dir === 'down') { _ctx.fillRect(px + 5, py + 5, 2, 2); _ctx.fillRect(px + 9, py + 5, 2, 2); }
  else if (dir === 'up') { _ctx.fillStyle = hair; _ctx.fillRect(px + 4, py + 2, 8, 4); }
  else if (dir === 'left') { _ctx.fillRect(px + 5, py + 5, 2, 2); }
  else if (dir === 'right') { _ctx.fillRect(px + 9, py + 5, 2, 2); }
}

/* ---- buildings ---- */
const ROOFS = { red: ['#c8463b', '#8e2f27'], green: ['#4f8a3c', '#35632a'], brown: ['#9a6638', '#6a4424'], teal: ['#2f8a8a', '#1f5f60'] };
const BUILDING_STYLE = {
  home:   { roof: ROOFS.red, wall: '#f2e6c8', trim: '#c9b48a', door: '#6a4424', chimney: true },
  house:  { roof: ROOFS.red, wall: '#ece3cf', trim: '#bfae8c', door: '#5a3b22', chimney: true },
  lab:    { roof: ['#8f98a3', '#646c76'], wall: '#f6f8fa', trim: '#c4ccd4', door: '#4b78a8', dish: true, stripWindow: true },
  center: { roof: ['#d94b4b', '#9e2f2f'], wall: '#fdf3f3', trim: '#e9c9c9', door: '#9fd8f0', cross: true },
  shop:   { roof: ['#3a6fd1', '#254c96'], wall: '#eef3fb', trim: '#c2d0ea', door: '#9fd8f0', awning: true, label: 'SHOP' },
  gym:    { roof: ['#6b4bb0', '#46307a'], wall: '#ddd5c4', trim: '#b3a88f', door: '#3a2b5a', pillars: true, emblem: true, label: 'GYM' },
  tutor:  { roof: ['#d08a2a', '#9a6418'], wall: '#f4ecd8', trim: '#c9b48a', door: '#6a4424', label: 'MOVES' },
  den:    { roof: ['#4a4f63', '#2f3342'], wall: '#8a8fa3', trim: '#5f6478', door: '#2a1f4a', pillars: true, crystal: true }
};

/** Paints each building over its 'H' footprint so every kind looks different. */
export function drawBuildings(map, camX, camY, night = false) {
  for (const b of map.buildings || []) drawBuilding(map, b, camX, camY, night);
}

function drawBuilding(map, b, camX, camY, night) {
  const st = BUILDING_STYLE[b.kind] || BUILDING_STYLE.house;
  const roof = (b.roof && ROOFS[b.roof]) || st.roof;
  const x = b.x * TILE - camX, y = b.y * TILE - camY, w = b.w * TILE, h = b.h * TILE;
  if (x > VIEW_W || y > VIEW_H || x + w < 0 || y + h < 0) return;
  const roofH = Math.round(h * (b.kind === 'gym' ? 0.4 : 0.46));
  const doorCols = [];
  for (let c = 0; c < b.w; c++) if (mapTile(map, b.x + c, b.y + b.h - 1) === 'D') doorCols.push(c);

  // shadow
  _ctx.fillStyle = 'rgba(0,0,0,0.18)'; _ctx.fillRect(x + 3, y + h - 2, w, 4);
  // walls
  _ctx.fillStyle = st.wall; _ctx.fillRect(x, y + roofH - 2, w, h - roofH + 2);
  _ctx.fillStyle = st.trim; _ctx.fillRect(x, y + h - 3, w, 3);
  // pillars (gym)
  if (st.pillars) {
    for (let c = 0; c <= b.w; c++) {
      const px = x + c * TILE - (c === b.w ? 4 : 0);
      if (doorCols.some(d => Math.abs(d * TILE - c * TILE) < 2 || Math.abs((d + 1) * TILE - c * TILE) < 2)) continue;
      _ctx.fillStyle = '#f2ecdf'; _ctx.fillRect(px, y + roofH, 4, h - roofH - 3);
      _ctx.fillStyle = '#b3a88f'; _ctx.fillRect(px + 3, y + roofH, 1, h - roofH - 3);
    }
  }
  // windows
  const winColor = night ? '#f6d86a' : '#8fc4e8';
  const wallTop = y + roofH + 3;
  if (h - roofH > 14) {
    if (st.stripWindow) {
      _ctx.fillStyle = '#5a6270'; _ctx.fillRect(x + 4, wallTop - 1, w - 8, 8);
      _ctx.fillStyle = winColor; _ctx.fillRect(x + 5, wallTop, w - 10, 6);
      for (let c = 1; c < b.w; c++) { _ctx.fillStyle = '#5a6270'; _ctx.fillRect(x + c * TILE, wallTop, 1, 6); }
    } else {
      for (let c = 0; c < b.w; c++) {
        if (doorCols.includes(c)) continue;
        if (st.pillars && (c === 0 || c === b.w - 1)) continue;
        const wx = x + c * TILE + 4;
        _ctx.fillStyle = '#5a5048'; _ctx.fillRect(wx - 1, wallTop - 1, 10, 9);
        _ctx.fillStyle = winColor; _ctx.fillRect(wx, wallTop, 8, 7);
        _ctx.fillStyle = 'rgba(255,255,255,0.5)'; _ctx.fillRect(wx + 1, wallTop + 1, 2, 2);
      }
    }
  }
  // doors
  for (const c of doorCols) {
    const dx = x + c * TILE;
    _ctx.fillStyle = '#3a3028'; _ctx.fillRect(dx + 2, y + h - 15, 12, 13);
    _ctx.fillStyle = st.door; _ctx.fillRect(dx + 3, y + h - 14, 10, 12);
    if (st.door === '#9fd8f0') { // glass sliding doors
      _ctx.fillStyle = '#d8f2fc'; _ctx.fillRect(dx + 4, y + h - 13, 3, 10);
      _ctx.fillStyle = '#6a9ab0'; _ctx.fillRect(dx + 8, y + h - 14, 1, 12);
    } else {
      _ctx.fillStyle = '#e8c860'; _ctx.fillRect(dx + 10, y + h - 8, 2, 2);
    }
    if (st.awning) {
      for (let k = 0; k < 6; k++) {
        _ctx.fillStyle = k % 2 ? '#ffffff' : '#3a6fd1';
        _ctx.fillRect(dx - 4 + k * 4, y + h - 19, 4, 5);
      }
      _ctx.fillStyle = '#254c96'; _ctx.fillRect(dx - 4, y + h - 14, 24, 1);
    }
  }
  // roof (slight overhang) with a ridge highlight and a darker eave
  _ctx.fillStyle = roof[0]; _ctx.fillRect(x - 2, y, w + 4, roofH);
  _ctx.fillStyle = 'rgba(255,255,255,0.18)'; _ctx.fillRect(x - 2, y, w + 4, 2);
  for (let r = 6; r < roofH - 4; r += 5) { _ctx.fillStyle = 'rgba(0,0,0,0.08)'; _ctx.fillRect(x - 2, y + r, w + 4, 1); }
  _ctx.fillStyle = roof[1]; _ctx.fillRect(x - 2, y + roofH - 4, w + 4, 4);
  if (st.chimney) {
    _ctx.fillStyle = '#7a5040'; _ctx.fillRect(x + w - 12, y - 5, 6, 9);
    _ctx.fillStyle = '#5a3a2e'; _ctx.fillRect(x + w - 13, y - 6, 8, 2);
  }
  if (st.dish) {
    _ctx.fillStyle = '#c8ced6'; _ctx.beginPath(); _ctx.arc(x + w - 12, y + 2, 5, Math.PI, 0); _ctx.fill();
    _ctx.fillStyle = '#7a828c'; _ctx.fillRect(x + w - 13, y + 2, 2, 5);
    _ctx.fillStyle = '#e04848'; _ctx.fillRect(x + w - 13, y - 3, 2, 2);
  }
  if (st.cross) {
    const cx = x + w / 2, cy = y + roofH / 2 - 1;
    _ctx.fillStyle = '#ffffff'; _ctx.fillRect(cx - 8, cy - 7, 16, 14);
    _ctx.fillStyle = '#d94b4b'; _ctx.fillRect(cx - 2, cy - 5, 4, 10); _ctx.fillRect(cx - 5, cy - 2, 10, 4);
  }
  if (st.crystal) {   // Raid Den: a glowing prism on the roof
    const cx = x + w / 2, cy = y + roofH / 2;
    const glow = 0.55 + 0.45 * Math.sin(performance.now() / 300);
    _ctx.fillStyle = `rgba(190,140,255,${0.35 * glow})`; _ctx.beginPath(); _ctx.arc(cx, cy, 11, 0, Math.PI * 2); _ctx.fill();
    _ctx.fillStyle = '#c9a8ff';
    _ctx.beginPath(); _ctx.moveTo(cx, cy - 9); _ctx.lineTo(cx + 6, cy); _ctx.lineTo(cx, cy + 8); _ctx.lineTo(cx - 6, cy); _ctx.closePath(); _ctx.fill();
    _ctx.fillStyle = '#ffffff'; _ctx.fillRect(cx - 1, cy - 5, 2, 5);
    text('RAID', x + 4, y + roofH - 12, { size: 6, color: '#e6d8ff' });
  }
  if (st.emblem) {
    const cx = x + w / 2, cy = y + roofH / 2;
    _ctx.fillStyle = '#e8b830'; _ctx.beginPath(); _ctx.arc(cx, cy, 6, 0, Math.PI * 2); _ctx.fill();
    _ctx.fillStyle = '#fff3c0'; _ctx.beginPath(); _ctx.arc(cx, cy, 3, 0, Math.PI * 2); _ctx.fill();
    _ctx.fillStyle = '#e8b830'; _ctx.fillRect(x - 2, y + roofH - 4, w + 4, 1);
  }
  if (st.label) {
    const lx = st.emblem ? x + 6 : x + w / 2;
    const ly = st.emblem ? y + roofH / 2 - 4 : y + roofH / 2 - 4;
    if (!st.emblem) { _ctx.fillStyle = '#ffffff'; _ctx.fillRect(lx - 12, ly - 1, 24, 10); }
    text(st.label, st.emblem ? lx : lx, ly, { size: 7, color: st.emblem ? '#ffe9a0' : '#254c96', align: st.emblem ? 'left' : 'center' });
  }
}

/** A small Disc icon: filled = owned, outline = caught before. */
export function drawMiniDisc(cx, cy, r = 3.5, filled = true, greyed = false) {
  _ctx.save();
  if (greyed) {   // a knocked-out creature: a solid grey Disc
    _ctx.fillStyle = '#9a9aa6'; _ctx.beginPath(); _ctx.arc(cx, cy, r, 0, Math.PI * 2); _ctx.fill();
    _ctx.fillStyle = '#6e6e7a'; _ctx.fillRect(cx - r, cy - 0.5, r * 2, 1);
    _ctx.restore();
    return;
  }
  if (filled) {
    _ctx.fillStyle = '#e04848'; _ctx.beginPath(); _ctx.arc(cx, cy, r, Math.PI, 0); _ctx.fill();
    _ctx.fillStyle = '#f4f4f4'; _ctx.beginPath(); _ctx.arc(cx, cy, r, 0, Math.PI); _ctx.fill();
    _ctx.fillStyle = '#2b2b3a'; _ctx.fillRect(cx - r, cy - 0.5, r * 2, 1);
  }
  _ctx.strokeStyle = filled ? '#2b2b3a' : '#8a8a98'; _ctx.lineWidth = 0.8;
  _ctx.beginPath(); _ctx.arc(cx, cy, r, 0, Math.PI * 2); _ctx.stroke();
  if (!filled) { _ctx.beginPath(); _ctx.moveTo(cx - r, cy); _ctx.lineTo(cx + r, cy); _ctx.stroke(); }
  _ctx.restore();
}

/* ---- overlays ---- */
export function forestTint() { _ctx.fillStyle = 'rgba(10,40,20,0.22)'; _ctx.fillRect(0, 0, VIEW_W, VIEW_H); }
export function nightTint(a = 0.35) { _ctx.fillStyle = `rgba(20,24,70,${a})`; _ctx.fillRect(0, 0, VIEW_W, VIEW_H); }

export function weatherOverlay(weather, frame) {
  if (weather === 'Rain') {
    _ctx.fillStyle = 'rgba(30,40,70,0.22)'; _ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    _ctx.strokeStyle = 'rgba(180,200,255,0.5)'; _ctx.lineWidth = 1;
    for (let i = 0; i < 40; i++) {
      const x = (i * 53 + frame * 4) % VIEW_W;
      const y = (i * 71 + frame * 9) % VIEW_H;
      _ctx.beginPath(); _ctx.moveTo(x, y); _ctx.lineTo(x - 2, y + 6); _ctx.stroke();
    }
  } else if (weather === 'Cloudy') {
    _ctx.fillStyle = 'rgba(120,120,130,0.14)'; _ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
}

/* ---- panels and text ---- */
export function panel(x, y, w, h, { fill = '#f8f8f0', border = '#2b2b3a' } = {}) {
  _ctx.fillStyle = border; _ctx.fillRect(x, y, w, h);
  _ctx.fillStyle = fill; _ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
  _ctx.strokeStyle = '#a0a0b0'; _ctx.lineWidth = 1; _ctx.strokeRect(x + 3.5, y + 3.5, w - 7, h - 7);
}

export function setFont(size = 8, bold = true) {
  _ctx.font = `${bold ? 700 : 500} ${size}px "Segoe UI", Verdana, Arial, sans-serif`;
  _ctx.textBaseline = 'top';
}

export function text(str, x, y, { color = '#2b2b3a', size = 8, align = 'left', bold = true } = {}) {
  setFont(size, bold);
  _ctx.fillStyle = color;
  _ctx.textAlign = align;
  _ctx.fillText(str, x, y);
  _ctx.textAlign = 'left';
}

export function measure(str, size = 8) { setFont(size); return _ctx.measureText(str).width; }

/** Greedy word wrap into lines no wider than maxW px. */
export function wrapText(str, maxW, size = 8) {
  setFont(size);
  const words = str.split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (_ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
    else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

export function clear(color = '#000') { _ctx.fillStyle = color; _ctx.fillRect(0, 0, VIEW_W, VIEW_H); }

/* ---- creature drawing in battle ---- */
export function drawCreatureSprite(speciesName, x, y, size, flip = false, alpha = 1, shiny = false) {
  let img = creatureImage(speciesName, shiny);
  // If a shiny image is missing, fall back to the normal art rather than a grey box.
  if (shiny && img.complete && img.naturalWidth === 0) img = creatureImage(speciesName, false);
  if (!img.complete || img.naturalWidth === 0) {
    _ctx.fillStyle = '#9aa'; _ctx.fillRect(x, y, size, size);
    return;
  }
  _ctx.save();
  // The art is 500px; smooth downscaling keeps it clean at battle size.
  _ctx.imageSmoothingEnabled = true;
  _ctx.imageSmoothingQuality = 'high';
  if (alpha < 1) _ctx.globalAlpha = Math.max(0, alpha);
  if (flip) { _ctx.translate(x + size, y); _ctx.scale(-1, 1); _ctx.drawImage(img, 0, 0, size, size); }
  else _ctx.drawImage(img, x, y, size, size);
  _ctx.restore();
}
