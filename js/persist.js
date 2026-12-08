/* ============================================================
   persist.js - durable save layer (same approach as Search and Go)

   Cooperating layers, strongest first:
     1. Real files on the device, via the File System Access API (desktop
        Chrome/Edge, Android Chrome). Up to two, written in turn, so a write
        cut off mid-way can only damage one of them. They live outside the
        browser, so they survive "clear browsing data".
     2. IndexedDB, with navigator.storage.persist() asking the browser not to
        evict it. The working copy, plus rolling snapshots under their own key.
     3. A copy in localStorage, in two alternating slots - a separate store, so
        losing the database doesn't lose this too.
     4. A small "a save with progress exists" marker, so a save that vanished
        is noticed instead of being mistaken for a brand-new player.
     5. Download / import of a .json backup - works in every browser.

   Guard: a save with no creatures is never allowed to overwrite one that has
   progress, unless the player deliberately starts over or restores a backup
   (force: true). That's how saves usually get destroyed: the game fails to
   read one, starts fresh, and the first autosave lands on top.
   ============================================================ */
import { SAVE_KEY } from './config.js';
import { G, pauseClock, resumeClock, reclampParty, migrateSave } from './state.js';

const DB_NAME = 'search-and-go-rpg';
const STORE = 'kv';
const KEY_SAVE = 'save';
const KEY_SNAPS = 'snapshots';
const KEY_FILE = ['fileA', 'fileB'];
const LS_SLOTS = ['sag-rpg.backup.a', 'sag-rpg.backup.b'];
const LS_MARKER = 'sag-rpg.marker';

export const BACKUP_FILENAME = 'search-and-go-rpg-save.json';
const FILE_NAMES = [BACKUP_FILENAME, 'search-and-go-rpg-save-B.json'];

export const AUTOSAVE_MS = 10_000;          // while walking around
export const FILE_WRITE_GAP_MS = 20_000;    // device files: at most this often (always on app hide)
export const LOCAL_GAP_MS = 30_000;         // localStorage copy
export const SNAPSHOT_GAP_MS = 60 * 60_000; // one rolling snapshot per hour...
export const SNAPSHOT_KEEP = 6;             // ...keeping the last six

/* ---------- what's in a save ---------- */
export function progressOf(s) {
  if (!s || typeof s !== 'object') return { creatures: 0, badges: 0, playMs: 0, empty: true };
  const creatures = (s.party || []).length + (s.storage || []).length;
  return { creatures, badges: (s.badges || []).length, playMs: s.playMs || 0, empty: creatures === 0 };
}

const looksLikeSave = o => !!o && typeof o === 'object' && Array.isArray(o.party)
  && o.flags && typeof o.flags === 'object' && typeof o.map === 'string';

export function parseSaveText(text) {
  if (!text || !String(text).replace(/[\s\u0000]/g, '')) throw new Error('That file is empty - there is no save in it. Try an older backup.');
  let o;
  try { o = JSON.parse(text); } catch { throw new Error('That file is damaged and could not be read. Try an older backup.'); }
  if (!looksLikeSave(o)) throw new Error("That file isn't a Search and Go RPG save.");
  return o;
}

/* ---------- localStorage helpers (never throw) ---------- */
const hasLS = () => { try { return typeof localStorage !== 'undefined'; } catch { return false; } };
function lsGet(k) { try { return hasLS() ? localStorage.getItem(k) : null; } catch { return null; } }
function lsSet(k, v) { localStorage.setItem(k, v); }
function lsDel(k) { try { if (hasLS()) localStorage.removeItem(k); } catch { /* ignore */ } }
function readMarker() { try { return JSON.parse(lsGet(LS_MARKER) || 'null'); } catch { return null; } }

/* ---------- IndexedDB helpers ---------- */
let dbPromise = null;
function openDB() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}
async function idbGet(key) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbSet(key, value) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}
async function idbDel(key) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}

/* ============================================================ */
export const Persist = {
  supportsFS: typeof window !== 'undefined' && 'showSaveFilePicker' in window,
  files: [null, null],                       // FileSystemFileHandle for file A / B
  perms: ['unavailable', 'unavailable'],     // 'granted' | 'prompt' | 'denied' | 'unavailable'
  persisted: false,
  idbOk: true,
  lastFileWriteAt: 0,
  lastFileError: null,
  lastLocalAt: 0,
  guardTripped: null,
  _nextFile: 0,
  _nextLocal: 0,
  _pending: null,
  _timer: null,
  _chain: Promise.resolve(),

  async init() {
    try {
      if (navigator.storage?.persist) {
        this.persisted = (await navigator.storage.persisted?.()) || false;
        if (!this.persisted) this.persisted = await navigator.storage.persist();
      }
    } catch { /* best effort */ }

    try { await openDB(); } catch { this.idbOk = false; }

    if (this.supportsFS && this.idbOk) {
      for (const i of [0, 1]) {
        try {
          const h = await idbGet(KEY_FILE[i]);
          this.files[i] = h || null;
          this.perms[i] = h ? await this._queryPerm(h) : 'prompt';
        } catch { this.perms[i] = 'prompt'; }
      }
    }
    // Keep writing the older localStorage slot, so the newer one survives.
    const [a, b] = this.localEntries();
    this._nextLocal = a && b ? (a.savedAt <= b.savedAt ? 0 : 1) : (a ? 1 : 0);
    return this;
  },

  async _queryPerm(h) {
    try { return h.queryPermission ? await h.queryPermission({ mode: 'readwrite' }) : 'granted'; }
    catch { return 'prompt'; }
  },

  _writable() { return [0, 1].filter(i => this.files[i] && this.perms[i] === 'granted'); },

  /* ---------- loading ---------- */
  /**
   * The newest save from the main layers (device files, IndexedDB, and the
   * v0.1 single-slot save). If none can be found, `recoverable` is the newest
   * backup copy and `missing` says the marker remembers progress - the title
   * screen then offers a restore instead of quietly starting fresh.
   */
  async load() {
    const found = [];
    let readFailed = false;
    try { const d = await idbGet(KEY_SAVE); if (d) found.push({ data: d, source: 'browser' }); }
    catch { if (this.idbOk) readFailed = true; }
    for (const i of this._writable()) {
      try { const d = await this._readFile(this.files[i]); if (d) found.push({ data: d, source: `file ${'AB'[i]}` }); }
      catch { readFailed = true; }
    }
    // Without IndexedDB (e.g. some private-browsing modes) the browser copies are the main save.
    if (!this.idbOk) this.localEntries().forEach((d, i) => { if (d) found.push({ data: d, source: `browser copy ${'AB'[i]}` }); });
    const legacy = lsGet(SAVE_KEY);
    if (legacy) { try { found.push({ data: parseSaveText(legacy), source: 'v0.1 save' }); } catch { /* ignore */ } }

    found.sort((x, y) => (y.data.savedAt || 0) - (x.data.savedAt || 0));
    if (found.length) return { ...found[0], readFailed, recoverable: null, missing: false };

    const copies = await this.listCopies();
    const marker = readMarker();
    return {
      data: null, source: 'none', readFailed,
      recoverable: copies[0] || null,
      missing: !!marker?.progress && !marker.progress.empty
    };
  },

  async _readFile(h) {
    const f = await h.getFile();
    if (f.size === 0) return null;        // linked but never written
    return parseSaveText(await f.text());
  },

  localEntries() {
    return LS_SLOTS.map(k => { try { const o = JSON.parse(lsGet(k) || 'null'); return looksLikeSave(o) ? o : null; } catch { return null; } });
  },

  /** Every backup copy we can find, newest first, for "Restore an older copy". */
  async listCopies() {
    const out = [];
    for (const i of this._writable()) {
      try { const d = await this._readFile(this.files[i]); if (d) out.push({ data: d, source: `Save file ${'AB'[i]}` }); } catch { /* skip */ }
    }
    this.localEntries().forEach((d, i) => { if (d) out.push({ data: d, source: `Browser copy ${'AB'[i]}` }); });
    try { for (const d of (await idbGet(KEY_SNAPS)) || []) out.push({ data: d, source: 'Hourly snapshot' }); } catch { /* skip */ }
    try { const d = await idbGet(KEY_SAVE); if (d) out.push({ data: d, source: 'Current save' }); } catch { /* skip */ }
    return out.filter(c => looksLikeSave(c.data)).sort((a, b) => (b.data.savedAt || 0) - (a.data.savedAt || 0));
  },

  /* ---------- saving ---------- */
  /** Writes `data` to every layer. Returns the savedAt stamp, or null if the guard refused. */
  async writeNow(data, { force = false, urgent = false } = {}) {
    // Copy straight away, before any await, so later changes don't leak into this save.
    const payload = JSON.parse(JSON.stringify({ ...data, savedAt: Date.now() }));
    const progress = progressOf(payload);

    if (!force && progress.empty) {
      let existing = null;
      try { existing = await idbGet(KEY_SAVE); } catch { /* fall through */ }
      const marker = readMarker();
      if ((existing && !progressOf(existing).empty) || (marker?.progress && !marker.progress.empty)) {
        this.guardTripped = { at: Date.now() };
        return null;
      }
    }

    let idbWritten = false;
    try { await idbSet(KEY_SAVE, payload); idbWritten = true; } catch { /* other layers still run */ }
    if (idbWritten) lsDel(SAVE_KEY);   // the v0.1 single slot is superseded

    try {
      if (!progress.empty) lsSet(LS_MARKER, JSON.stringify({ savedAt: payload.savedAt, progress }));
      else if (force) lsDel(LS_MARKER);
    } catch { /* quota */ }

    this._queueFile(payload, urgent || force);
    if (urgent || force) await this._chain;

    if (urgent || force || !idbWritten || payload.savedAt - this.lastLocalAt >= LOCAL_GAP_MS) {
      try {
        lsSet(LS_SLOTS[this._nextLocal], JSON.stringify(payload));
        this._nextLocal = 1 - this._nextLocal;
        this.lastLocalAt = payload.savedAt;
        lsDel(SAVE_KEY);   // the v0.1 single slot is superseded
      } catch { /* quota */ }
    }

    try {
      const snaps = (await idbGet(KEY_SNAPS)) || [];
      const last = snaps[snaps.length - 1];
      if (!progress.empty && (!last || payload.savedAt - (last.savedAt || 0) >= SNAPSHOT_GAP_MS)) {
        snaps.push(payload);
        await idbSet(KEY_SNAPS, snaps.slice(-SNAPSHOT_KEEP));
      }
    } catch { /* skip */ }

    return idbWritten || this.lastLocalAt === payload.savedAt ? payload.savedAt : null;
  },

  _queueFile(payload, now) {
    if (!this._writable().length) return;
    this._pending = payload;
    const wait = now ? 0 : Math.max(0, FILE_WRITE_GAP_MS - (Date.now() - this.lastFileWriteAt));
    const run = () => { this._timer = null; this._chain = this._chain.then(() => this._writeFile()); };
    if (wait === 0) { clearTimeout(this._timer); run(); }
    else if (!this._timer) this._timer = setTimeout(run, wait);
  },

  async _writeFile() {
    const payload = this._pending;
    if (!payload) return;
    this._pending = null;
    const ids = this._writable();
    if (!ids.length) return;
    const i = ids[this._nextFile % ids.length];   // alternate A and B
    try {
      const w = await this.files[i].createWritable();
      await w.write(new Blob([JSON.stringify(payload)], { type: 'application/json' }));
      await w.close();
      this.lastFileWriteAt = Date.now();
      this.lastFileError = null;
    } catch (e) {
      this.lastFileError = e.message || String(e);
      this.perms[i] = await this._queryPerm(this.files[i]);
    }
    this._nextFile++;
  },

  /* ---------- device files (need a key press / tap to call) ---------- */
  async linkFile(i) {
    if (!this.supportsFS) throw new Error("This browser can't write files directly. Use Download backup instead.");
    const h = await window.showSaveFilePicker({
      suggestedName: FILE_NAMES[i],
      types: [{ description: 'Search and Go RPG save', accept: { 'application/json': ['.json'] } }]
    });
    this.files[i] = h;
    this.perms[i] = 'granted';
    try { await idbSet(KEY_FILE[i], h); } catch { /* still works this session */ }
    if (G.save) await saveGame({ urgent: true });
    return h.name;
  },

  async reconnect(i) {
    const h = this.files[i];
    if (!h) return false;
    try { this.perms[i] = h.requestPermission ? await h.requestPermission({ mode: 'readwrite' }) : 'granted'; }
    catch { this.perms[i] = 'denied'; }
    if (this.perms[i] === 'granted' && G.save) await saveGame({ urgent: true });
    return this.perms[i] === 'granted';
  },

  async unlink(i) {
    this.files[i] = null; this.perms[i] = 'prompt';
    try { await idbDel(KEY_FILE[i]); } catch { /* ignore */ }
  },

  async flush() { if (this._timer) { clearTimeout(this._timer); this._timer = null; this._chain = this._chain.then(() => this._writeFile()); } await this._chain; },

  /* ---------- portable backups ---------- */
  download(data) {
    const payload = { ...data, savedAt: Date.now() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = `search-and-go-rpg-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },

  /** Opens a file picker and resolves with the parsed save (or rejects with a readable message). */
  pickBackupFile() {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async () => {
        const f = input.files && input.files[0];
        if (!f) { reject(new Error('No file chosen.')); return; }
        try { resolve(parseSaveText(await f.text())); } catch (e) { reject(e); }
      };
      input.click();
    });
  },

  status() {
    return {
      supportsFS: this.supportsFS,
      persisted: this.persisted,
      idbOk: this.idbOk,
      files: [0, 1].map(i => ({ linked: !!this.files[i], name: this.files[i]?.name || null, perm: this.perms[i] })),
      lastFileWriteAt: this.lastFileWriteAt,
      lastFileError: this.lastFileError,
      lastLocalAt: this.lastLocalAt
    };
  }
};

/* ---------- game-facing API ---------- */

/** Saves the current game. Returns true when at least one layer was written. */
export async function saveGame({ force = false, urgent = false } = {}) {
  if (!G.save) return false;
  const running = !!G._playStart;
  pauseClock();                         // fold play time into playMs for this save
  const p = Persist.writeNow(G.save, { force, urgent });   // copies G.save synchronously
  if (running) resumeClock();
  try { return (await p) != null; } catch (e) { console.warn('Save failed', e); return false; }
}

/** Makes `data` the live game. */
export function useLoadedSave(data) {
  G.save = migrateSave(JSON.parse(JSON.stringify(data)));
  delete G.save.savedAt;
  reclampParty();
}

/** Replaces the save with `data` everywhere (import / restore). */
export async function replaceSave(data) {
  useLoadedSave(data);
  return saveGame({ force: true, urgent: true });
}

export const describeSave = s => {
  const p = progressOf(s);
  const mins = Math.floor((p.playMs || 0) / 60000);
  return `${s.playerName || '?'} - ${p.creatures} creature${p.creatures === 1 ? '' : 's'}, ${p.badges} badge${p.badges === 1 ? '' : 's'}, ${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}`;
};

export const fmtWhen = t => {
  if (!t) return 'unknown time';
  const d = new Date(t);
  return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
