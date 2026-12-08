/**
 * Boot, title screen, name entry, and the scene manager / game loop.
 */
import { loadDB, DB } from './data.js';
import { initCanvas, getCtx, clear, panel, text, measure } from './render.js';
import { initInput, pressed, firstPressedDir } from './input.js';
import { preloadCreatures } from './sprites.js';
import { G, newGame, resumeClock } from './state.js';
import { Persist, saveGame, useLoadedSave, replaceSave, describeSave, fmtWhen, AUTOSAVE_MS } from './persist.js';
import { validateData } from './validate.js';
import { World } from './world.js';
import { BattleScene } from './battleui.js';
import { ListMenu } from './ui.js';
import { OptionsScreen } from './menus.js';
import { unlockAudio } from './audio.js';
import { VIEW_W, VIEW_H } from './config.js';

const fetchText = p => fetch(p).then(r => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.text(); });

class Game {
  constructor() { this.scene = null; this.battle = null; this.last = 0; this.autoT = 0; this.loaded = null; }

  startBattle(opts, onEnd) {
    this.battle = new BattleScene({
      ...opts,
      onEnd: (result) => { this.battle = null; onEnd && onEnd(result); saveGame(); }
    });
  }

  toWorld() { resumeClock(); this.scene = new World(this); this.autoT = 0; }

  loop(ts) {
    const dt = Math.min(0.05, (ts - this.last) / 1000 || 0);
    this.last = ts;
    const active = this.battle || this.scene;
    if (active) { active.update(dt); active.draw(); }
    // Autosave every few seconds while walking around (not mid-battle).
    if (G.save && !this.battle && this.scene instanceof World) {
      this.autoT += dt * 1000;
      if (this.autoT >= AUTOSAVE_MS) { this.autoT = 0; saveGame(); }
    }
    requestAnimationFrame(t => this.loop(t));
  }
}

const game = new Game();

/* ---------------- Title ---------------- */
class Title {
  constructor() {
    this.frame = 0;
    this.build();
  }
  build() {
    const res = game.loaded || {};
    const items = [];
    if (res.data) items.push('Continue');
    else if (res.recoverable) items.push('Restore backup');
    items.push('New Game', 'Options');
    this.note = null;
    if (res.data) this.note = describeSave(res.data);
    else if (res.recoverable) this.note = `Your save is missing, but a backup from ${fmtWhen(res.recoverable.data.savedAt)} was found.`;
    else if (res.missing) this.note = "Your save couldn't be found. Options > Backups > Import to restore one.";
    this.menu = new ListMenu({
      title: null, x: VIEW_W / 2 - 50, y: 78, w: 100,
      items, cancelable: false,
      onPick: i => {
        const label = items[i];
        if (label === 'Continue') { useLoadedSave(res.data); game.toWorld(); }
        else if (label === 'Restore backup') { replaceSave(res.recoverable.data).then(() => game.toWorld()); }
        else if (label === 'Options') this.sub = new OptionsScreen(() => { this.sub = null; this.refresh(); });
        else if (res.data || res.recoverable) this.confirmNew();
        else game.scene = new NameEntry();
      }
    });
  }
  /** Linking a file or importing can change what's available, so re-read on the way back. */
  async refresh() { game.loaded = await Persist.load(); this.build(); }
  confirmNew() {
    this.confirming = true;
    this.menu = new ListMenu({
      title: 'Start over? This replaces your save.', x: 20, y: 78, w: VIEW_W - 40,
      items: ['Cancel', 'Start a new game'],
      onPick: k => { this.confirming = false; if (k === 1) game.scene = new NameEntry(); else this.build(); },
      onCancel: () => { this.confirming = false; this.build(); }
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
    text('v0.2 demo', (VIEW_W - measure('v0.2 demo', 8)) / 2, 62, { size: 7, color: '#89a' });
    this.menu.draw();
    if (this.note && !this.confirming) text(this.note, VIEW_W / 2, VIEW_H - 14, { size: 7, color: '#9ab', align: 'center' });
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
    // A deliberate fresh start: the only time a blank save may replace one with progress.
    // Older copies stay in the hourly snapshots and the download/import backups.
    saveGame({ force: true });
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

  await Persist.init();
  game.loaded = await Persist.load();
  game.scene = new Title();
  // Persisted title->world banner for data issues.
  if (issues.length || DB.warnings.length) game._dataNote = `${issues.length} rule / ${DB.warnings.length} data notes (see console)`;

  requestAnimationFrame(t => { game.last = t; game.loop(t); });

  // When the app is put away it may never come back: write every layer now, including device files.
  document.addEventListener('visibilitychange', () => { if (document.hidden && G.save) saveGame({ urgent: true }); });
  window.addEventListener('pagehide', () => { if (G.save) saveGame({ urgent: true }); });
}

/**
 * Offline play: once the service worker controls the page, request every
 * creature image it hasn't stored yet. Each request passes through the worker,
 * which keeps a copy, so the whole game then works without a connection.
 */
function warmOfflineCache() {
  if (!('serviceWorker' in navigator)) return;
  const ask = () => navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage('missing-images');
  navigator.serviceWorker.addEventListener('message', async e => {
    if (!e.data || e.data.type !== 'missing-images') return;
    for (const u of e.data.urls) { try { await fetch(u); } catch { /* try again next visit */ } }
  });
  if (navigator.serviceWorker.controller) ask();
  else navigator.serviceWorker.addEventListener('controllerchange', ask, { once: true });
}

boot();
warmOfflineCache();
