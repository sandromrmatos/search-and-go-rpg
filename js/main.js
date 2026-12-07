/**
 * Boot, title screen, name entry, and the scene manager / game loop.
 */
import { loadDB, DB } from './data.js';
import { initCanvas, getCtx, clear, panel, text, measure } from './render.js';
import { initInput, pressed, firstPressedDir } from './input.js';
import { preloadCreatures } from './sprites.js';
import { G, newGame, resumeClock } from './state.js';
import { hasSave, loadGame, saveGame } from './persist.js';
import { validateData } from './validate.js';
import { World } from './world.js';
import { BattleScene } from './battleui.js';
import { ListMenu } from './ui.js';
import { OptionsScreen } from './menus.js';
import { unlockAudio } from './audio.js';
import { VIEW_W, VIEW_H } from './config.js';

const fetchText = p => fetch(p).then(r => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.text(); });

class Game {
  constructor() { this.scene = null; this.battle = null; this.last = 0; }

  startBattle(opts, onEnd) {
    this.battle = new BattleScene({
      ...opts,
      onEnd: (result) => { this.battle = null; onEnd && onEnd(result); }
    });
  }

  toWorld() { resumeClock(); this.scene = new World(this); }

  loop(ts) {
    const dt = Math.min(0.05, (ts - this.last) / 1000 || 0);
    this.last = ts;
    const active = this.battle || this.scene;
    if (active) { active.update(dt); active.draw(); }
    requestAnimationFrame(t => this.loop(t));
  }
}

const game = new Game();

/* ---------------- Title ---------------- */
class Title {
  constructor() {
    this.build();
    this.frame = 0;
  }
  build() {
    const items = ['New Game', 'Options'];
    if (hasSave()) items.unshift('Continue');
    this.menu = new ListMenu({
      title: null, x: VIEW_W / 2 - 44, y: 84, w: 88,
      items, cancelable: false,
      onPick: i => {
        const label = items[i];
        if (label === 'Continue') { if (loadGame()) game.toWorld(); }
        else if (label === 'Options') this.sub = new OptionsScreen(() => { this.sub = null; });
        else game.scene = new NameEntry();
      }
    });
  }
  update(dt) { this.frame++; if (this.sub) this.sub.update(dt); else this.menu.update(dt); }
  draw() {
    if (this.sub) { this.sub.draw(); return; }
    clear('#101830');
    const ctx = getCtx();
    // simple starfield
    for (let i = 0; i < 40; i++) {
      const x = (i * 97 + Math.sin(this.frame / 60 + i) * 4) % VIEW_W;
      const y = (i * 53) % 80;
      ctx.fillStyle = i % 3 ? '#2a3a6a' : '#4a5a9a'; ctx.fillRect(x, y, 1, 1);
    }
    const t1 = 'SEARCH AND GO';
    const t2 = 'Elemental Journey';
    text(t1, (VIEW_W - measure(t1, 8)) / 2, 34, { size: 8, color: '#ffe066' });
    text(t2, (VIEW_W - measure(t2, 8)) / 2, 48, { size: 8, color: '#8fd' });
    text('v0.1 demo', (VIEW_W - measure('v0.1 demo', 8)) / 2, 62, { size: 7, color: '#89a' });
    this.menu.draw();
  }
}

/* ---------------- Name entry ---------------- */
const KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
class NameEntry {
  constructor() { this.name = ''; this.cols = 7; this.idx = 0; this.special = ['space', 'del', 'OK']; }
  get grid() { return KEYS.concat(this.special); }
  update() {
    const d = firstPressedDir();
    const n = this.grid.length;
    if (d === 'right') this.idx = (this.idx + 1) % n;
    if (d === 'left') this.idx = (this.idx - 1 + n) % n;
    if (d === 'down') this.idx = Math.min(n - 1, this.idx + this.cols);
    if (d === 'up') this.idx = Math.max(0, this.idx - this.cols);
    if (pressed('b')) { this.name = this.name.slice(0, -1); }
    if (pressed('a')) {
      const k = this.grid[this.idx];
      if (k === 'OK') { this.confirm(); }
      else if (k === 'del') this.name = this.name.slice(0, -1);
      else if (k === 'space') { if (this.name.length < 10) this.name += ' '; }
      else if (this.name.length < 10) this.name += k;
    }
  }
  confirm() {
    const nm = this.name.trim() || 'Red';
    newGame(nm);
    preloadCreatures([...DB.species.keys()]).then(() => game.toWorld());
  }
  draw() {
    clear('#182038');
    panel(10, 8, VIEW_W - 20, 24);
    text('Your name:', 16, 12, { size: 8, color: '#556' });
    text(this.name + (Math.floor(Date.now() / 300) % 2 ? '_' : ''), 16, 22, { size: 8 });
    const g = this.grid;
    const startY = 44, cw = 26, ch = 13, x0 = 16;
    g.forEach((k, i) => {
      const col = i % this.cols, row = Math.floor(i / this.cols);
      const x = x0 + col * cw, y = startY + row * ch;
      if (i === this.idx) { panel(x - 2, y - 2, cw - 2, ch - 1); }
      const label = k === 'space' ? 'SPC' : k === 'del' ? 'DEL' : k;
      text(label, x + 2, y, { size: 8, color: i === this.idx ? '#2b2b3a' : '#dde' });
    });
    text('A: select   B: delete', 16, VIEW_H - 12, { size: 7, color: '#9ab' });
  }
}

/* ---------------- boot ---------------- */
async function boot() {
  const canvas = document.getElementById('screen');
  initCanvas(canvas);
  initInput(document.body);
  // Browsers only allow sound after the player interacts with the page.
  for (const ev of ['keydown', 'pointerdown', 'touchstart']) window.addEventListener(ev, unlockAudio, { passive: true });

  // Loading screen
  clear('#101830'); text('Loading...', VIEW_W / 2 - 24, VIEW_H / 2 - 4, { color: '#fff' });

  try {
    await loadDB(fetchText);
  } catch (e) {
    clear('#300'); text('Failed to load data:', 10, 40, { color: '#fbb' });
    text(String(e.message || e), 10, 54, { color: '#fbb', size: 7 });
    return;
  }

  const issues = validateData();
  if (DB.warnings.length) console.warn('Data warnings:\n' + DB.warnings.join('\n'));
  if (issues.length) console.warn('Rule problems:\n' + issues.join('\n'));

  await preloadCreatures([...DB.species.keys()]).catch(() => {});

  game.scene = new Title();
  // Persisted title->world banner for data issues.
  if (issues.length || DB.warnings.length) game._dataNote = `${issues.length} rule / ${DB.warnings.length} data notes (see console)`;

  requestAnimationFrame(t => { game.last = t; game.loop(t); });

  // Autosave on tab hide.
  document.addEventListener('visibilitychange', () => { if (document.hidden && G.save) saveGame(); });
  window.addEventListener('beforeunload', () => { if (G.save) saveGame(); });
}

boot();
