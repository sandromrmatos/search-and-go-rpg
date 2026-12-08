/** Shared UI pieces: the dialog box with typewriter text, and a choice menu. */
import { VIEW_W, VIEW_H } from './config.js';
import { panel, text, wrapText } from './render.js';
import { pressed, firstPressedDir, consumeEdges } from './input.js';
import { pace } from './settings.js';
import { sfx } from './audio.js';

export const BOX_H = 44;
const PAD = 6, LINE = 11;

/**
 * A queue of text pages. Call update(dt) every frame and draw() to render.
 * Typing speed follows the Pace setting and real time, so it's the same on a
 * 60Hz or 144Hz screen. A finishes the current page; another A moves on.
 */
export class Dialog {
  constructor() { this.reset(); }
  reset() {
    this.pages = []; this.page = 0; this.shown = 0; this.active = false;
    this.choice = null; this.choiceIndex = 0; this.onDone = null; this.onChoice = null;
  }
  say(textOrArray, onDone = null) {
    this.pages = (Array.isArray(textOrArray) ? textOrArray.slice() : [textOrArray]).filter(p => p != null && p !== '');
    if (!this.pages.length) this.pages = [''];
    this.page = 0; this.shown = 0; this.active = true; this.onDone = onDone; this.choice = null;
    return this;
  }
  /** Show pages, then a choice list on the last page. onChoice(index, label). */
  ask(pages, choices, onChoice) {
    this.say(pages); this.choice = choices; this.choiceIndex = 0; this.choiceReady = false; this.onChoice = onChoice; return this;
  }
  get currentFull() { return this.pages[this.page] || ''; }
  get fullLength() { return this.currentFull.length; }
  get done() { return this.shown >= this.fullLength; }
  get onLastPage() { return this.page >= this.pages.length - 1; }

  update(dt = 1 / 60) {
    if (!this.active) return;
    if (!this.done) {
      if (pressed('a') || pressed('b')) { this.shown = this.fullLength; return; }
      this.shown = Math.min(this.fullLength, this.shown + pace().text * dt);
      return;
    }
    if (this.choice && this.onLastPage) {
      // The first frame the choice is on screen, drop key presses made while reading,
      // so the cursor always starts on the first answer (e.g. "Yes").
      if (!this.choiceReady) { this.choiceReady = true; consumeEdges(); return; }
      const d = firstPressedDir();
      if (d === 'down') { this.choiceIndex = (this.choiceIndex + 1) % this.choice.length; sfx('select'); }
      if (d === 'up') { this.choiceIndex = (this.choiceIndex - 1 + this.choice.length) % this.choice.length; sfx('select'); }
      if (pressed('a')) {
        sfx('select');
        const i = this.choiceIndex, label = this.choice[i];
        this.active = false; const cb = this.onChoice; this.choice = null;
        cb && cb(i, label);
      }
      return;
    }
    if (pressed('a')) {
      sfx('select');
      if (!this.onLastPage) { this.page++; this.shown = 0; }
      else { this.active = false; const cb = this.onDone; this.onDone = null; cb && cb(); }
    }
  }

  draw() {
    if (!this.active) return;
    const y = VIEW_H - BOX_H;
    panel(0, y, VIEW_W, BOX_H);
    const full = this.currentFull.slice(0, Math.floor(this.shown));
    const lines = wrapText(full, VIEW_W - PAD * 2 - 8, 8).slice(0, 3);
    lines.forEach((ln, i) => text(ln, PAD + 2, y + PAD + i * LINE));
    if (this.done) {
      if (this.choice && this.onLastPage) this.drawChoice(y);
      else if (Math.floor(performance.now() / 300) % 2) text('\u25BC', VIEW_W - 13, y + BOX_H - 13);
    }
  }
  drawChoice(boxY) {
    const w = 74, x = VIEW_W - w - 4, h = this.choice.length * LINE + PAD * 2;
    const y = boxY - h - 2;
    panel(x, y, w, h);
    this.choice.forEach((c, i) => {
      text(c, x + 15, y + PAD + i * LINE);
      if (i === this.choiceIndex) text('\u25B6', x + 5, y + PAD + i * LINE);
    });
  }
}

/** A standalone menu. Calls onPick(index) / onCancel(). `h` forces a height. */
export class ListMenu {
  /** `visible` limits how many rows show at once; longer lists scroll. */
  constructor({ title, items, x, y, w, h = null, onPick, onCancel, cancelable = true, columns = 1, footer = null, visible = null }) {
    Object.assign(this, { title, items, x, y, w, h, onPick, onCancel, cancelable, columns, footer, visible });
    this.index = 0; this.active = true;
  }
  update() {
    if (!this.active) return;
    const d = firstPressedDir();
    const n = this.items.length;
    const before = this.index;
    if (this.columns === 1) {
      if (d === 'down') this.index = (this.index + 1) % n;
      if (d === 'up') this.index = (this.index - 1 + n) % n;
    } else {
      if (d === 'right') this.index = Math.min(n - 1, this.index + 1);
      if (d === 'left') this.index = Math.max(0, this.index - 1);
      if (d === 'down') this.index = Math.min(n - 1, this.index + this.columns);
      if (d === 'up') this.index = Math.max(0, this.index - this.columns);
    }
    if (this.index !== before) sfx('select');
    if (pressed('a')) { sfx('select'); this.onPick && this.onPick(this.index); return; }
    if (pressed('b') && this.cancelable) { sfx('select'); this.onCancel && this.onCancel(); }
  }
  draw() {
    if (!this.active) return;
    const n = this.items.length;
    const scrolls = this.columns === 1 && this.visible && n > this.visible;
    const start = scrolls ? Math.max(0, Math.min(this.index - Math.floor(this.visible / 2), n - this.visible)) : 0;
    const shown = scrolls ? this.items.slice(start, start + this.visible) : this.items;
    const rows = Math.ceil(shown.length / this.columns);
    const titleH = this.title ? LINE : 0;
    const footH = this.footer ? LINE : 0;
    const h = this.h || rows * LINE + PAD * 2 + titleH + footH;
    panel(this.x, this.y, this.w, h);
    let yy = this.y + PAD;
    if (this.title) { text(this.title, this.x + PAD, yy, { color: '#555' }); yy += LINE; }
    const colW = (this.w - PAD * 2) / this.columns;
    shown.forEach((it, k) => {
      const i = start + k;
      const col = k % this.columns, row = Math.floor(k / this.columns);
      const ix = this.x + PAD + col * colW, iy = yy + row * LINE;
      text(typeof it === 'string' ? it : it.label, ix + 9, iy, { color: it.disabled ? '#999' : '#2b2b3a' });
      if (i === this.index) text('\u25B6', ix, iy);
    });
    if (scrolls) {
      if (start > 0) text('\u25B2', this.x + this.w - 10, yy, { size: 7, color: '#777' });
      if (start + this.visible < n) text('\u25BC', this.x + this.w - 10, yy + (rows - 1) * LINE, { size: 7, color: '#777' });
    }
    if (this.footer) text(this.footer, this.x + PAD, yy + rows * LINE, { color: '#777', size: 7 });
  }
}
