/** The Start menu and its sub-screens: Creatures, Bag, Log, Card and Save. */
import { VIEW_W, VIEW_H, ITEMS, TYPE_COLORS, MAX_MOVES } from './config.js';
import { getCtx, clear, panel, text, drawCreatureSprite, drawMiniDisc, wrapText, measure } from './render.js';
import { ListMenu } from './ui.js';
import { pressed, firstPressedDir } from './input.js';
import {
  G, party, bagCount, useItem, addItem, seenCount, caughtCount, timeOfDayNow, displayWeatherNow,
  ownedSpecies, defeatedCount, shinyChanceFor
} from './state.js';
import { PARTY_SIZE } from './config.js';
import {
  stats, maxHp, isFainted, displayName, labelName, xpToNext, xpProgress, healFull, relearnableMoves, learnMove
} from './creature.js';
import { ForgetMoveScreen, drawMoveCard } from './moveinfo.js';
import { species, moveDef, CONDITIONS, abilityOf, raidForSpecies, heldItem, canHold } from './data.js';
import { DB } from './data.js';
import { MAPS } from './maps.js';
import { saveGame, Persist, replaceSave, describeSave, fmtWhen } from './persist.js';
import { fmtPlayTime, msUntilToggle, fmtDuration } from './clock.js';
import { nowMs } from './state.js';
import { SETTINGS, PACES, cyclePace, toggleSound } from './settings.js';
import { sfx } from './audio.js';

export function openStartMenu(world, onClose) {
  return new StartMenu(world, onClose);
}

class StartMenu {
  constructor(world, onClose) {
    this.world = world; this.onClose = onClose; this.sub = null;
    this.menu = new ListMenu({
      title: 'MENU', x: VIEW_W - 90, y: 4, w: 86,
      items: ['Creatures', 'Bag', 'Creature Log', 'Player Card', 'Options', 'Save', 'Close'],
      onPick: i => this.pick(i),
      onCancel: () => this.onClose()
    });
  }
  pick(i) {
    if (i === 0) this.sub = new PartyScreen(() => this.sub = null);
    else if (i === 1) this.sub = new BagScreen(() => this.sub = null);
    else if (i === 2) this.sub = new LogScreen(() => this.sub = null);
    else if (i === 3) this.sub = new CardScreen(() => this.sub = null);
    else if (i === 4) this.sub = new OptionsScreen(() => this.sub = null);
    else if (i === 5) {
      const box = new MsgScreen('Saving...', () => this.sub = null);
      this.sub = box;
      saveGame({ urgent: true }).then(ok => { box.msg = ok ? 'Game saved.' : 'Save failed - try Options > Backups.'; });
    }
    else this.onClose();
  }
  update(dt) { if (this.sub) this.sub.update(dt); else this.menu.update(dt); }
  draw() {
    if (this.sub) { this.sub.draw(); return; }
    this.menu.draw();
  }
}

/* ---------------- Creatures ---------------- */
class PartyScreen {
  constructor(onClose) {
    this.onClose = onClose; this.detail = null;
    this.rebuild();
  }
  /** The party list. Pick a creature for its summary, or Move it to another place (the first one leads in battle). */
  rebuild(keep = 0) {
    const p = party();
    const moving = this.moving;
    this.menu = new ListMenu({
      title: moving != null ? `Move ${p[moving].species} to which place?` : 'Creatures  (the first one leads in battle)',
      x: 4, y: 4, w: VIEW_W - 8,
      items: p.length ? p.map((c, i) => ({ label: `${i === moving ? '\u2195 ' : ''}${i + 1}. ${labelName(c)}  Lv${c.level}  ${Math.max(0, c.hp)}/${maxHp(c)}${isFainted(c) ? ' (KO)' : ''}` })) : ['(none)'],
      onPick: i => {
        if (!party()[i]) return;
        if (moving != null) {
          [p[moving], p[i]] = [p[i], p[moving]];
          this.moving = null; this.rebuild(i); return;
        }
        this.options(i);
      },
      onCancel: () => { if (moving != null) { this.moving = null; this.rebuild(moving); } else this.onClose(); }
    });
    this.menu.index = Math.min(keep, Math.max(0, p.length - 1));
    this.opts = null;
  }
  options(i) {
    const c = party()[i];
    const items = ['Summary', 'Move', ...(c.held ? ['Take item'] : []), 'Cancel'];
    this.opts = new ListMenu({
      x: VIEW_W - 84, y: 30, w: 80, items,
      onPick: k => {
        this.opts = null;
        const pick = items[k];
        if (pick === 'Summary') this.detail = i;
        else if (pick === 'Move') { this.moving = i; this.rebuild(i); }
        else if (pick === 'Take item') { addItem(c.held, 1); c.held = null; this.rebuild(i); }
      },
      onCancel: () => { this.opts = null; }
    });
  }
  update(dt) {
    if (this.detail != null) { if (pressed('b') || pressed('a')) this.detail = null; return; }
    if (this.opts) { this.opts.update(dt); return; }
    this.menu.update(dt);
  }
  draw() {
    if (this.detail != null) { this.drawDetail(party()[this.detail]); return; }
    this.menu.draw();
    if (this.opts) this.opts.draw();
  }
  drawDetail(c) {
    clear('#2b3a4a');
    panel(2, 2, VIEW_W - 4, VIEW_H - 4);
    const sp = species(c.species);
    drawCreatureSprite(c.species, 8, 14, 48, false, 1, c.shiny);
    text(`${labelName(c)}${c.shiny ? '  (Shiny)' : ''}`, 62, 12, { size: 8, color: c.shiny ? '#c08000' : '#2b2b3a' });
    text(`Lv ${c.level}   ${sp.type}`, 62, 24, { size: 8 });
    const st = stats(c);
    text(`HP  ${Math.max(0, c.hp)}/${st.hp}`, 62, 36, { size: 8 });
    text(`Atk ${st.attack}   Def ${st.defence}`, 62, 46, { size: 8 });
    text(`Spd ${st.speed}`, 62, 56, { size: 8 });
    text(`XP to next: ${xpToNext(c)}`, 8, 68, { size: 7, color: '#556' });
    // Ability, in the right-hand column.
    const ab = abilityOf(c.species);
    text('ABILITY', 140, 12, { size: 6, color: '#2a6a9a' });
    text(ab ? ab.name : 'None', 140, 20, { size: 8 });
    if (ab) wrapText(ab.description, VIEW_W - 148, 6).slice(0, 6).forEach((ln, i) => text(ln, 140, 31 + i * 8, { size: 6, color: '#445' }));
    // moves
    text('Moves:', 8, 80, { size: 8, color: '#2b2b3a' });
    const hi = heldItem(c.held);
    text(`Held: ${hi ? hi.name : 'nothing'}`, VIEW_W - 10, 80, { size: 7, color: hi ? '#6a3fa0' : '#889', align: 'right' });
    c.moves.forEach((m, i) => {
      const def = moveDef(c.species, m.name) || {};
      const y = 92 + i * 13;
      const col = TYPE_COLORS[def.type] || '#888';
      getCtx().fillStyle = col; getCtx().fillRect(8, y, 26, 9);
      text((def.type || '?').slice(0, 4), 10, y + 1, { size: 7, color: '#fff' });
      text(`${m.name}`, 38, y, { size: 8, color: '#2b2b3a' });
      text(def.power > 0 ? `${def.power}${def.hits > 1 ? 'x' + def.hits : ''}` : '--', 150, y, { size: 7, color: '#556' });
      text(`PP ${m.pp}/${def.pp ?? '?'}`, 176, y, { size: 7, color: '#556' });
    });
    text('B: back', VIEW_W - 44, VIEW_H - 12, { size: 7, color: '#778' });
  }
}

/* ---------------- Bag ---------------- */
class BagScreen {
  constructor(onClose) { this.onClose = onClose; this.target = null; this.msgT = 0; this.rebuild(); }
  rebuild() {
    const ids = Object.keys(G.save.bag);
    this.ids = ids;
    this.menu = new ListMenu({
      title: `Bag   Coins: ${G.save.coins}`, x: 4, y: 4, w: VIEW_W - 8,
      items: ids.length ? ids.map(id => ({ label: `${ITEMS[id]?.name || heldItem(id)?.name || id}  x${bagCount(id)}${heldItem(id) ? '  (held item)' : ''}` })) : ['(empty)'],
      footer: 'A: use / give   B: back', visible: 6,
      onPick: i => this.use(ids[i]),
      onCancel: () => this.onClose()
    });
  }
  use(id) {
    if (heldItem(id)) { this.give(id); return; }
    const item = ITEMS[id];
    if (!item || (!item.field)) { this.flash('That can only be used in battle.'); return; }
    const choices = party().map((c, i) => ({ c, i })).filter(({ c }) =>
      item.revive ? isFainted(c) : (!isFainted(c) && c.hp < maxHp(c)));
    if (!choices.length) { this.flash('It would have no effect.'); return; }
    this.target = { id, choices, menu: new ListMenu({
      title: `Use ${item.name} on`, x: 4, y: 20, w: 150,
      items: choices.map(({ c }) => ({ label: `${displayName(c)} ${Math.max(0, c.hp)}/${maxHp(c)}` })),
      onPick: k => this.applyTo(id, choices[k].c),
      onCancel: () => this.target = null
    }) };
  }
  applyTo(id, c) {
    const item = ITEMS[id];
    if (item.heal) c.hp = Math.min(maxHp(c), c.hp + item.heal);
    else if (item.revive) c.hp = Math.max(1, Math.floor(maxHp(c) * item.revive));
    useItem(id);
    this.target = null; this.flash(`Used ${item.name}.`); this.rebuild();
  }
  /** Give a held item to a party creature. Type-restricted items only go to that type. */
  give(id) {
    const it = heldItem(id);
    const p = party();
    if (!p.length) { this.flash('You have no creatures.'); return; }
    this.target = { id, menu: new ListMenu({
      title: `Give ${it.name} to`, x: 4, y: 20, w: 190,
      items: p.map(c => ({ label: `${displayName(c)}${c.held ? '  (holds ' + heldItem(c.held)?.name + ')' : ''}`, disabled: !canHold(c.species, id) })),
      onPick: k => {
        const c = p[k];
        if (!canHold(c.species, id)) { this.flash(`Only ${it.type} creatures can hold the ${it.name}.`); return; }
        if (c.held) addItem(c.held, 1);   // swap: the old item goes back in the bag
        c.held = id;
        useItem(id);
        this.target = null; this.flash(`${displayName(c)} is now holding the ${it.name}.`); this.rebuild();
      },
      onCancel: () => this.target = null
    }) };
  }
  flash(m) { this.msg = m; this.msgT = 2; }
  update(dt) { if (this.msgT > 0) this.msgT -= dt; if (this.target) this.target.menu.update(dt); else this.menu.update(dt); }
  draw() {
    this.menu.draw();
    // Description and picture of the selected held item.
    const it = !this.target && heldItem(this.ids[this.menu.index]);
    if (it) {
      panel(4, VIEW_H - 46, VIEW_W - 8, 42);
      drawItemIcon(it, 9, VIEW_H - 41, 30);
      text(`${it.name}${it.type ? '  (' + it.type + ' only)' : ''}${it.consumable ? '  - single use' : ''}`, 44, VIEW_H - 41, { size: 7 });
      wrapText(it.description, VIEW_W - 56, 6).slice(0, 3).forEach((ln, i) => text(ln, 44, VIEW_H - 31 + i * 8, { size: 6, color: '#445' }));
    }
    if (this.target) this.target.menu.draw();
    if (this.msgT > 0) { panel(4, VIEW_H - 20, VIEW_W - 8, 16); text(this.msg, 10, VIEW_H - 16, { size: 7 }); }
  }
}

/** Held item picture (assets/items), with a plain gem as a fallback. */
const itemImgs = new Map();
export function drawItemIcon(it, x, y, size) {
  if (!itemImgs.has(it.image) && typeof Image !== 'undefined') { const img = new Image(); img.src = `assets/items/${it.image}`; itemImgs.set(it.image, img); }
  const img = itemImgs.get(it.image);
  const ctx = getCtx();
  if (img && img.complete && img.naturalWidth) { ctx.save(); ctx.imageSmoothingEnabled = true; ctx.drawImage(img, x, y, size, size); ctx.restore(); }
  else { ctx.fillStyle = TYPE_COLORS[it.type] || '#c9a8ff'; ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 3, 0, Math.PI * 2); ctx.fill(); }
}

/* ---------------- Creature Log ---------------- */
/** Where and when a species spawns, as short readable lines. */
export function spawnInfo(name) {
  const lines = [];
  for (const [route, table] of DB.encounters) {
    const e = table.find(x => x.species === name);
    if (!e) continue;
    const map = Object.values(MAPS).find(m => m.route === route);
    const lv = e.levels.map(l => l.level);
    const total = c => table.reduce((s, x) => s + (x.weights[c] || 0), 0);
    const when = [];
    for (const time of ['Day', 'Night']) {
      const conds = CONDITIONS.filter(c => c.startsWith(time) && e.weights[c] > 0);
      if (!conds.length) continue;
      const weathers = conds.map(c => c.split(' ')[1]);
      const all = conds.length === 3;
      const pct = Math.max(...conds.map(c => Math.round(e.weights[c] / total(c) * 100)));
      when.push(`${time}${all ? '' : ' (' + weathers.join('/') + ')'} up to ${pct || '<1'}%`);
    }
    lines.push({
      where: `${map ? map.name : route}, Lv${Math.min(...lv)}${lv.length > 1 ? '-' + Math.max(...lv) : ''}`,
      when: when.join('  \u00b7  ')
    });
  }
  return lines;
}

class LogScreen {
  constructor(onClose) {
    this.onClose = onClose; this.scroll = 0; this.index = 0; this.detail = null;
    this.all = [...DB.species.values()];
  }
  update() {
    if (this.detail) { if (pressed('a') || pressed('b')) this.detail = null; return; }
    const d = firstPressedDir();
    const n = this.all.length;
    if (d === 'down') this.index = Math.min(n - 1, this.index + 1);
    if (d === 'up') this.index = Math.max(0, this.index - 1);
    if (d === 'right') this.index = Math.min(n - 1, this.index + 10);
    if (d === 'left') this.index = Math.max(0, this.index - 10);
    if (d) sfx('select');
    if (this.index < this.scroll) this.scroll = this.index;
    if (this.index >= this.scroll + 10) this.scroll = this.index - 9;
    if (pressed('a')) { sfx('select'); this.detail = this.all[this.index]; return; }
    if (pressed('b')) this.onClose();
  }
  drawDetail(sp) {
    clear('#20303a');
    panel(2, 2, VIEW_W - 4, VIEW_H - 4);
    const seen = G.save.seen[sp.name], owned = ownedSpecies().has(sp.name);
    if (seen) drawCreatureSprite(sp.name, 8, 8, 44);
    else { getCtx().fillStyle = '#c8ccd4'; getCtx().fillRect(12, 12, 36, 36); text('?', 30, 22, { size: 12, color: '#fff', align: 'center' }); }
    text(seen ? sp.name : '??????', 58, 10, { size: 9 });
    if (seen) text(`${sp.type}  \u00b7  ${['', 'Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'][sp.rarity] || ''}  \u00b7  Stage ${sp.stage}`, 58, 23, { size: 7, color: TYPE_COLORS[sp.type] });
    text(owned ? 'You own one' : G.save.caught[sp.name] ? 'Caught before' : seen ? 'Seen, not caught' : 'Not seen yet', 58, 33, { size: 7, color: '#556' });
    if (seen) text(`Defeated ${defeatedCount(sp.name)}  \u00b7  Shiny odds ${(shinyChanceFor(sp.name) * 100).toFixed(1).replace('.0', '')}%`, 58, 42, { size: 7, color: '#556' });

    // Evolution levels are only revealed for creatures you own.
    if (owned) {
      const from = [...DB.species.values()].find(o => o.evolvesTo === sp.name);
      const parts = [];
      if (from) parts.push(`From ${from.name} at Lv${from.evolvesAt}`);
      if (sp.evolvesTo) parts.push(`into ${sp.evolvesTo} at Lv${sp.evolvesAt}`);
      text(parts.length ? 'Evolves: ' + parts.join(', ') : 'Does not evolve.', 58, 51, { size: 6, color: '#2a6a9a' });
    }

    let y = 62;
    text('WHERE TO FIND IT', 10, y, { size: 7, color: '#2a6a9a' }); y += 10;
    const spots = spawnInfo(sp.name);
    if (spots.length) {
      for (const s of spots.slice(0, 3)) {
        text(`${s.where}:`, 12, y, { size: 6 });
        text(s.when, 12 + measure(`${s.where}: `, 6), y, { size: 6, color: '#556' });
        y += 9;
      }
    } else {
      const from = [...DB.species.values()].find(o => o.evolvesTo === sp.name);
      if (from) text(`Not found in the wild. Evolves from ${G.save.seen[from.name] ? from.name : 'another creature'}.`, 12, y, { size: 6 });
      else if (!sp.catchable) text('Not found in the wild. A gift from Prof. Laurel.', 12, y, { size: 6 });
      else if (raidForSpecies(sp.name)) text(`Never in the wild. Raid boss in ${raidForSpecies(sp.name).place || 'a Raid Den'}.`, 12, y, { size: 6 });
      else text('Not found in the wild in this demo.', 12, y, { size: 6 });
      y += 9;
    }
    // Abilities are shown for creatures you own.
    if (owned) {
      y += 4;
      const ab = abilityOf(sp.name);
      text('ABILITY', 10, y, { size: 7, color: '#2a6a9a' }); y += 10;
      text(ab ? ab.name : 'None', 12, y, { size: 7 }); y += 9;
      if (ab) wrapText(ab.description, VIEW_W - 24, 6).slice(0, 4).forEach(ln => { text(ln, 12, y, { size: 6, color: '#445' }); y += 8; });
    }
    text('B: back', VIEW_W - 8, VIEW_H - 12, { size: 7, color: '#778', align: 'right' });
  }
  draw() {
    if (this.detail) { this.drawDetail(this.detail); return; }
    clear('#20303a');
    panel(2, 2, VIEW_W - 4, VIEW_H - 4);
    const owned = ownedSpecies();
    text(`CREATURE LOG   Seen ${seenCount()}  Caught ${caughtCount()}  Own ${owned.size}`, 8, 7, { size: 8 });
    text('KO', 168, 17, { size: 6, color: '#778', align: 'right' });
    text('Shiny', 204, 17, { size: 6, color: '#778', align: 'right' });
    const rows = this.all.slice(this.scroll, this.scroll + 10);
    rows.forEach((sp, i) => {
      const y = 25 + i * 12;
      const caught = G.save.caught[sp.name], seen = G.save.seen[sp.name];
      if (this.scroll + i === this.index) { getCtx().fillStyle = 'rgba(72,160,232,0.18)'; getCtx().fillRect(6, y - 2, VIEW_W - 12, 12); }
      // Filled Disc = you own one now; outlined Disc = caught before but not owned now.
      if (owned.has(sp.name)) drawMiniDisc(13, y + 4, 3.5, true);
      else if (caught) drawMiniDisc(13, y + 4, 3.5, false);
      text(seen ? sp.name : '??????', 21, y, { size: 8, color: caught ? '#2b2b3a' : seen ? '#556' : '#99a' });
      if (seen) {
        text(sp.type, 110, y + 1, { size: 7, color: TYPE_COLORS[sp.type] });
        text(String(defeatedCount(sp.name)), 168, y + 1, { size: 7, color: '#445', align: 'right' });
        const pct = shinyChanceFor(sp.name) * 100;
        text(`${pct % 1 ? pct.toFixed(1) : pct}%`, 204, y + 1, { size: 7, color: pct > 0.5 ? '#c08000' : '#445', align: 'right' });
      }
      if (G.save.shinyCaught && G.save.shinyCaught[sp.name]) text('\u2605', 222, y, { size: 8, color: '#c08000' });
    });
    drawMiniDisc(12, VIEW_H - 9, 3, true); text('own', 18, VIEW_H - 13, { size: 6, color: '#556' });
    drawMiniDisc(44, VIEW_H - 9, 3, false); text('caught before', 50, VIEW_H - 13, { size: 6, color: '#556' });
    text('\u2605 shiny caught', 102, VIEW_H - 13, { size: 6, color: '#c08000' });
    text('A: details  B: back', VIEW_W - 8, VIEW_H - 13, { size: 6, color: '#778', align: 'right' });
  }
}

/* ---------------- Player Card ---------------- */
class CardScreen {
  constructor(onClose) { this.onClose = onClose; }
  update() { if (pressed('b') || pressed('a')) this.onClose(); }
  draw() {
    clear('#1a2a3a');
    panel(2, 2, VIEW_W - 4, VIEW_H - 4);
    text('TRAINER CARD', 8, 8, { size: 8 });
    text(`Name:   ${G.save.playerName}`, 10, 26, { size: 8 });
    text(`Coins:  ${G.save.coins}`, 10, 38, { size: 8 });
    text(`Badges: ${G.save.badges.length ? G.save.badges.join(', ') : 'none'}`, 10, 50, { size: 8 });
    text(`Caught: ${caughtCount()}  Seen: ${seenCount()}`, 10, 62, { size: 8 });
    text(`Time:   ${timeOfDayNow()}  (${displayWeatherNow()})`, 10, 74, { size: 8 });
    text(`Next change in ${fmtDuration(msUntilToggle(nowMs()))}`, 10, 86, { size: 7, color: '#556' });
    text(`Play time: ${fmtPlayTime(nowMs())}`, 10, 98, { size: 8 });
    text('B: back', VIEW_W - 44, VIEW_H - 12, { size: 7, color: '#778' });
  }
}

/* ---------------- Options ---------------- */
export class OptionsScreen {
  constructor(onClose) { this.onClose = onClose; this.index = 0; this.sub = null; }
  get rows() {
    return [
      { label: 'Pace', value: PACES[SETTINGS.pace].label, act: () => cyclePace(),
        help: 'Walking, text and battle animation speed.' },
      { label: 'Sound', value: SETTINGS.sound ? 'On' : 'Off', act: () => { toggleSound(); if (SETTINGS.sound) sfx('select'); },
        help: 'Sound effects.' },
      { label: 'Backups', value: '', act: () => { this.sub = new BackupScreen(() => { this.sub = null; }); },
        help: 'Save files on your device, download / import, restore.' },
      { label: 'Back', value: '', act: () => this.onClose(), help: '' }
    ];
  }
  update(dt) {
    if (this.sub) { this.sub.update(dt); return; }
    const rows = this.rows;
    const d = firstPressedDir();
    if (d === 'down') { this.index = (this.index + 1) % rows.length; sfx('select'); }
    if (d === 'up') { this.index = (this.index - 1 + rows.length) % rows.length; sfx('select'); }
    if ((d === 'left' || d === 'right') && this.index < 2) rows[this.index].act();
    if (pressed('a')) { sfx('select'); rows[this.index].act(); }
    if (pressed('b')) { sfx('select'); this.onClose(); }
  }
  draw() {
    if (this.sub) { this.sub.draw(); return; }
    clear('#1a2a3a');
    panel(10, 10, VIEW_W - 20, VIEW_H - 20);
    text('OPTIONS', 20, 18, { size: 9 });
    this.rows.forEach((r, i) => {
      const y = 40 + i * 18;
      if (i === this.index) text('\u25B6', 20, y);
      text(r.label, 32, y);
      if (r.value) text(`\u25C0 ${r.value} \u25B6`, VIEW_W - 24, y, { align: 'right' });
    });
    const help = this.rows[this.index].help;
    if (help) text(help, 20, VIEW_H - 34, { size: 7, color: '#666' });
    text('A / Left / Right: change    B: back', 20, VIEW_H - 22, { size: 7, color: '#888' });
  }
}

/* ---------------- Backups ---------------- */
/**
 * Status of every save layer, linking device files, download / import and
 * restoring an older copy. Import and restore reload the page afterwards so
 * the game starts cleanly from the restored save.
 */
export class BackupScreen {
  constructor(onClose) { this.onClose = onClose; this.msgT = 0; this.busy = false; this.confirm = null; this.copies = null; this.build(); }

  build() {
    const st = Persist.status();
    const acts = [];
    if (st.supportsFS) {
      for (const i of [0, 1]) {
        const f = st.files[i];
        if (i === 1 && !st.files[0].linked) continue;
        const name = i ? 'second save file' : 'save file';
        if (!f.linked) acts.push([i ? 'Link a second save file' : 'Link a save file on this device', () => this.run(async () => `Linked ${await Persist.linkFile(i)}. The game now saves to it automatically.`)]);
        else if (f.perm !== 'granted') acts.push([`Reconnect ${name}`, () => this.run(async () => (await Persist.reconnect(i)) ? 'Reconnected.' : 'Permission was not given.')]);
        else acts.push([`Unlink ${name}`, () => this.run(async () => { await Persist.unlink(i); return 'Unlinked. The file itself is kept.'; })]);
      }
    }
    acts.push(['Download a backup (.json)', () => {
      if (!G.save) { this.flash('Start or continue a game first.'); return; }
      Persist.download(G.save); this.flash('Backup downloaded. Keep it somewhere safe!');
    }]);
    acts.push(['Import a backup', () => this.run(async () => {
      const data = await Persist.pickBackupFile();
      this.ask(`Replace your save with: ${describeSave(data)}?`, data);
      return null;
    })]);
    acts.push(['Restore an older copy', () => this.run(async () => {
      const copies = await Persist.listCopies();
      if (!copies.length) return 'No older copies found yet.';
      this.showCopies(copies);
      return null;
    })]);
    acts.push(['Back', () => this.onClose()]);
    this.acts = acts;
    this.list = new ListMenu({ x: 4, y: 70, w: VIEW_W - 8, items: acts.map(a => a[0]), onPick: k => this.acts[k][1](), onCancel: () => this.onClose() });
  }

  async run(fn) {
    this.busy = true;
    let msg;
    try { msg = await fn(); }
    catch (e) { msg = e && e.name === 'AbortError' ? 'Cancelled.' : (e && e.message) || String(e); }
    this.busy = false;
    if (!this.confirm && !this.copies) { const k = this.list.index; this.build(); this.list.index = Math.min(k, this.acts.length - 1); }
    if (msg) this.flash(msg);
  }

  showCopies(copies) {
    this.copies = copies;
    this.list = new ListMenu({
      title: 'Restore which copy?', x: 4, y: 4, w: VIEW_W - 8, visible: 8,
      items: copies.map(c => ({ label: `${fmtWhen(c.data.savedAt)}  ${c.source}` })),
      onPick: k => this.ask(`Restore ${fmtWhen(copies[k].data.savedAt)}: ${describeSave(copies[k].data)}?`, copies[k].data),
      onCancel: () => { this.copies = null; this.build(); }
    });
  }

  ask(question, data) {
    this.confirm = question;
    this.list = new ListMenu({
      x: 4, y: 70, w: VIEW_W - 8, items: ['Cancel', 'Replace my save'],
      onPick: k => {
        if (k === 0) { this.confirm = null; this.copies = null; this.build(); return; }
        this.busy = true;
        replaceSave(data).then(() => location.reload());
      },
      onCancel: () => { this.confirm = null; this.copies = null; this.build(); }
    });
  }

  flash(m) { this.msg = m; this.msgT = 3.5; }

  update(dt = 1 / 60) {
    if (this.msgT > 0) this.msgT -= dt;
    if (this.busy) return;
    this.list.update(dt);
  }

  draw() {
    clear('#1a2a3a');
    panel(2, 2, VIEW_W - 4, VIEW_H - 4);
    if (this.copies && !this.confirm) {
      this.list.draw();
      const c = this.copies[this.list.index];
      if (c) { panel(4, VIEW_H - 22, VIEW_W - 8, 18); text(describeSave(c.data), 10, VIEW_H - 17, { size: 7 }); }
    } else {
      const st = Persist.status();
      text('BACKUPS', 10, 7, { size: 9 });
      const lines = [];
      lines.push(st.persisted ? ['Browser storage: protected from clean-up', '#2a7a4a'] : ['Browser storage: the browser may clear it', '#a06020']);
      if (st.supportsFS) {
        st.files.forEach((f, i) => {
          if (i === 1 && !st.files[0].linked) return;
          const what = i ? 'Second file' : 'Save file';
          if (!f.linked) lines.push([`${what}: not linked`, '#556']);
          else if (f.perm === 'granted') lines.push([`${what}: ${(f.name || '').slice(0, 30)} - auto-saving`, '#2a7a4a']);
          else lines.push([`${what}: ${(f.name || '').slice(0, 26)} - needs Reconnect`, '#a06020']);
        });
        if (st.lastFileWriteAt) lines.push([`Last saved to file: ${fmtWhen(st.lastFileWriteAt)}`, '#556']);
        if (st.lastFileError) lines.push([`File error: ${String(st.lastFileError).slice(0, 40)}`, '#b04040']);
      } else {
        lines.push(["This browser can't save to device files.", '#a06020']);
        lines.push(['Download a backup now and then to keep it safe.', '#556']);
      }
      lines.slice(0, 5).forEach(([t, c], i) => text(t, 10, 20 + i * 9, { size: 7, color: c }));
      if (this.confirm) {
        panel(4, 44, VIEW_W - 8, 24);
        text(this.confirm.slice(0, 58), 9, 48, { size: 7 });
        if (this.confirm.length > 58) text(this.confirm.slice(58, 116), 9, 57, { size: 7 });
      }
      this.list.draw();
    }
    if (this.busy) text('Working...', VIEW_W - 10, 7, { size: 7, color: '#778', align: 'right' });
    if (this.msgT > 0) { panel(4, VIEW_H - 24, VIEW_W - 8, 20); text(this.msg.slice(0, 60), 9, VIEW_H - 19, { size: 7 }); }
  }
}

class MsgScreen {
  constructor(msg, onClose) { this.msg = msg; this.onClose = onClose; this.t = 0; }
  update(dt = 1 / 60) { this.t += dt; if (this.t > 0.15 && (pressed('a') || pressed('b'))) this.onClose(); }
  draw() { panel(40, 56, VIEW_W - 80, 36); text(this.msg, VIEW_W / 2, 64, { align: 'center' }); text('A: OK', VIEW_W / 2, 78, { size: 7, color: '#777', align: 'center' }); }
}

/* ---------------- Teleport Machine (creature storage) ---------------- */
/**
 * Found in every Creature Center. Withdraw, deposit, swap and release.
 * The party always keeps at least one creature that can fight, and anything
 * deposited is fully healed (it's resting in the machine).
 */
export class TeleportMenu {
  constructor(onClose) { this.onClose = onClose; this.msgT = 0; this.preview = null; this.root(); }

  get stored() { return G.save.storage; }
  label(c) { return `${labelName(c)}  Lv${c.level}  ${Math.max(0, c.hp)}/${maxHp(c)}`; }
  flash(m) { this.msg = m; this.msgT = 2; sfx('select'); }

  root(keepIndex = 0) {
    this.preview = null;
    this.list = new ListMenu({
      title: 'TELEPORT MACHINE', x: 4, y: 4, w: 120,
      items: ['Withdraw', 'Deposit', 'Swap', 'Release', 'Close'],
      footer: `Party ${party().length}/${PARTY_SIZE}  Stored ${this.stored.length}`,
      onPick: i => [() => this.withdraw(), () => this.deposit(), () => this.swap(), () => this.release(), () => this.onClose()][i](),
      onCancel: () => this.onClose()
    });
    this.list.index = keepIndex;
  }

  pick(title, creatures, onPick, back) {
    this.preview = creatures;
    this.list = new ListMenu({
      title, x: 4, y: 4, w: 150, visible: 9,
      items: creatures.map(c => ({ label: this.label(c) })),
      onPick: k => onPick(k),
      onCancel: back
    });
  }

  /** True if the party still has a creature that can fight without party[k]. */
  canLeave(k) { return party().some((c, i) => i !== k && !isFainted(c)); }

  withdraw() {
    if (!this.stored.length) { this.flash('No creatures are stored here yet.'); return; }
    if (party().length >= PARTY_SIZE) { this.flash('Your party is full. Use Swap instead.'); return; }
    this.pick('Withdraw which?', this.stored, k => {
      const [c] = this.stored.splice(k, 1);
      party().push(c);
      this.root(0); this.flash(`${c.species} was teleported to your party.`);
    }, () => this.root(0));
  }

  deposit() {
    if (party().length <= 1) { this.flash("You can't deposit your last creature!"); return; }
    this.pick('Deposit which?', party(), k => {
      if (!this.canLeave(k)) { this.flash('You need at least one creature that can fight!'); return; }
      const [c] = party().splice(k, 1);
      healFull(c);
      this.stored.push(c);
      this.root(1); this.flash(`${c.species} was teleported to the machine.`);
    }, () => this.root(1));
  }

  swap() {
    if (!this.stored.length) { this.flash('No creatures are stored here yet.'); return; }
    this.pick('Swap out which?', party(), k => {
      const out = party()[k];
      this.pick(`Swap ${out.species} for?`, this.stored, j => {
        const incoming = this.stored[j];
        if (isFainted(incoming) && !this.canLeave(k)) { this.flash('You need at least one creature that can fight!'); return; }
        healFull(out);
        party()[k] = incoming;
        this.stored[j] = out;
        this.root(2); this.flash(`${incoming.species} joined the party. ${out.species} went into the machine.`);
      }, () => this.swap());
    }, () => this.root(2));
  }

  release() {
    if (!this.stored.length) { this.flash('No creatures are stored here yet.'); return; }
    this.pick('Release which?', this.stored, k => {
      const c = this.stored[k];
      this.preview = [c];
      this.list = new ListMenu({
        title: `Release ${c.species}? It's gone for good.`, x: 4, y: 4, w: 200,
        items: ['Keep it', 'Release'],
        onPick: i => {
          if (i === 1) { if (c.held) addItem(c.held, 1); this.stored.splice(this.stored.indexOf(c), 1); this.root(3); this.flash(`Bye bye, ${c.species}!`); }
          else this.release();
        },
        onCancel: () => this.release()
      });
    }, () => this.root(3));
  }

  update(dt) { if (this.msgT > 0) this.msgT -= dt; this.list.update(dt); }

  draw() {
    clear('#1a2638');
    // A little machine screen behind the menus.
    const ctx = getCtx();
    ctx.fillStyle = '#24344e'; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    for (let y = 0; y < VIEW_H; y += 4) { ctx.fillStyle = 'rgba(90,220,240,0.05)'; ctx.fillRect(0, y, VIEW_W, 1); }
    this.list.draw();
    const sel = this.preview && this.preview[this.preview.length === 1 ? 0 : this.list.index];
    if (sel) {
      const x = 160, y = 8;
      panel(x, y, 76, 98);
      drawCreatureSprite(sel.species, x + 8, y + 6, 60, false, 1, sel.shiny);
      text(labelName(sel), x + 38, y + 68, { size: 7, align: 'center' });
      text(`Lv${sel.level} ${species(sel.species).type}`, x + 38, y + 79, { size: 7, color: '#556', align: 'center' });
    }
    if (this.msgT > 0) {
      panel(4, VIEW_H - 26, VIEW_W - 8, 22);
      text(this.msg, 10, VIEW_H - 20, { size: 7 });
    }
  }
}

/* ---------------- Move Tutor (Prismara City) ---------------- */
/**
 * Pick a creature, then any move it could have learned by now but doesn't
 * know (forgotten, skipped, or from before it was caught). With 4 moves already
 * it asks which one to forget, using the same screen as levelling up.
 */
export class MoveTutorMenu {
  constructor(onClose) { this.onClose = onClose; this.msgT = 0; this.forget = null; this.moves = null; this.pickCreature(); }

  pickCreature(keep = 0) {
    this.c = null; this.moves = null;
    const p = party();
    this.list = new ListMenu({
      title: 'MOVE TUTOR - teach which creature?', x: 4, y: 4, w: VIEW_W - 8,
      items: [...p.map(c => { const n = relearnableMoves(c).length; return { label: `${labelName(c)} Lv${c.level}  (${n} move${n === 1 ? '' : 's'})`, disabled: !n }; }), 'Leave'],
      onPick: k => {
        if (k === p.length) { this.onClose(); return; }
        if (!relearnableMoves(p[k]).length) { this.flash(`${p[k].species} has no moves to relearn right now.`); return; }
        this.pickMove(p[k]);
      },
      onCancel: () => this.onClose()
    });
    this.list.index = Math.min(keep, p.length);
  }

  pickMove(c) {
    this.c = c;
    this.moves = relearnableMoves(c);
    this.list = new ListMenu({
      title: `Teach ${c.species} which move?`, x: 4, y: 4, w: VIEW_W - 8, visible: 7,
      items: this.moves.map(m => ({ label: `Lv${m.level}  ${m.name}` })),
      onPick: k => this.teach(this.moves[k]),
      onCancel: () => this.pickCreature(party().indexOf(c))
    });
  }

  teach(def) {
    const c = this.c;
    if (c.moves.length < MAX_MOVES) {
      learnMove(c, def.name);
      sfx('levelup'); this.flash(`${c.species} learned ${def.name}!`);
      this.refresh();
      return;
    }
    this.forget = new ForgetMoveScreen({
      creature: c, newMove: def,
      onDone: k => {
        this.forget = null;
        if (k == null) { this.flash(`${c.species} didn't learn ${def.name}.`); return; }
        const old = c.moves[k].name;
        learnMove(c, def.name, k);
        sfx('levelup'); this.flash(`${c.species} forgot ${old} and learned ${def.name}!`);
        this.refresh();
      }
    });
  }

  /** After teaching, stay on this creature if it has more to learn. */
  refresh() {
    if (relearnableMoves(this.c).length) this.pickMove(this.c);
    else this.pickCreature(party().indexOf(this.c));
  }

  flash(m) { this.msg = m; this.msgT = 2.5; }
  update(dt) {
    if (this.msgT > 0) this.msgT -= dt;
    if (this.forget) { this.forget.update(dt); return; }
    this.list.update(dt);
  }
  draw() {
    if (this.forget) { this.forget.draw(); return; }
    clear('#1e2a3a');
    this.list.draw();
    // Details of the highlighted move.
    const def = this.moves && this.moves[this.list.index];
    if (def) {
      panel(2, VIEW_H - 44, VIEW_W - 4, 42);
      text(`${this.c.species} knows ${this.c.moves.length}/${MAX_MOVES} moves`, VIEW_W - 8, VIEW_H - 40, { size: 6, color: '#778', align: 'right' });
      drawMoveCard(def, 8, VIEW_H - 30, VIEW_W - 16);
    }
    if (this.msgT > 0) { panel(4, VIEW_H - 22, VIEW_W - 8, 18); text(this.msg.slice(0, 62), 9, VIEW_H - 17, { size: 7 }); }
  }
}
