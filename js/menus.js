/** The Start menu and its sub-screens: Creatures, Bag, Log, Card and Save. */
import { VIEW_W, VIEW_H, ITEMS, TYPE_COLORS } from './config.js';
import { getCtx, clear, panel, text, drawCreatureSprite, drawMiniDisc } from './render.js';
import { ListMenu } from './ui.js';
import { pressed, firstPressedDir } from './input.js';
import {
  G, party, bagCount, useItem, seenCount, caughtCount, timeOfDayNow, displayWeatherNow,
  ownedSpecies, defeatedCount, shinyChanceFor
} from './state.js';
import { PARTY_SIZE } from './config.js';
import {
  stats, maxHp, isFainted, displayName, labelName, xpToNext, xpProgress, healFull
} from './creature.js';
import { species, moveDef } from './data.js';
import { DB } from './data.js';
import { saveGame } from './persist.js';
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
    else if (i === 5) { const ok = saveGame(); this.sub = new MsgScreen(ok ? 'Game saved.' : 'Save failed.', () => this.sub = null); }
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
  rebuild() {
    const p = party();
    this.menu = new ListMenu({
      title: 'Creatures', x: 4, y: 4, w: VIEW_W - 8,
      items: p.length ? p.map(c => ({ label: `${labelName(c)}  Lv${c.level}  ${Math.max(0, c.hp)}/${maxHp(c)}${isFainted(c) ? ' (KO)' : ''}` })) : ['(none)'],
      onPick: i => { if (party()[i]) this.detail = i; },
      onCancel: () => this.onClose()
    });
  }
  update(dt) {
    if (this.detail != null) { if (pressed('b') || pressed('a')) this.detail = null; return; }
    this.menu.update(dt);
  }
  draw() {
    if (this.detail != null) { this.drawDetail(party()[this.detail]); return; }
    this.menu.draw();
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
    // moves
    text('Moves:', 8, 80, { size: 8, color: '#2b2b3a' });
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
      items: ids.length ? ids.map(id => ({ label: `${ITEMS[id]?.name || id}  x${bagCount(id)}` })) : ['(empty)'],
      footer: 'A: use (field)   B: back',
      onPick: i => this.use(ids[i]),
      onCancel: () => this.onClose()
    });
  }
  use(id) {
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
  flash(m) { this.msg = m; this.msgT = 1.5; }
  update(dt) { if (this.msgT > 0) this.msgT -= dt; if (this.target) this.target.menu.update(dt); else this.menu.update(dt); }
  draw() {
    this.menu.draw();
    if (this.target) this.target.menu.draw();
    if (this.msgT > 0) { panel(4, VIEW_H - 20, VIEW_W - 8, 16); text(this.msg, 10, VIEW_H - 16, { size: 8 }); }
  }
}

/* ---------------- Creature Log ---------------- */
class LogScreen {
  constructor(onClose) {
    this.onClose = onClose; this.scroll = 0;
    this.all = [...DB.species.values()];
  }
  update() {
    const d = firstPressedDir();
    if (d === 'down') this.scroll = Math.min(Math.max(0, this.all.length - 10), this.scroll + 1);
    if (d === 'up') this.scroll = Math.max(0, this.scroll - 1);
    if (pressed('b') || pressed('a')) this.onClose();
  }
  draw() {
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
    text('Up/Down  B: back', VIEW_W - 8, VIEW_H - 13, { size: 6, color: '#778', align: 'right' });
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
  constructor(onClose) { this.onClose = onClose; this.index = 0; }
  get rows() {
    return [
      { label: 'Pace', value: PACES[SETTINGS.pace].label, act: () => cyclePace(),
        help: 'Walking, text and battle animation speed.' },
      { label: 'Sound', value: SETTINGS.sound ? 'On' : 'Off', act: () => { toggleSound(); if (SETTINGS.sound) sfx('select'); },
        help: 'Sound effects.' },
      { label: 'Back', value: '', act: () => this.onClose(), help: '' }
    ];
  }
  update() {
    const rows = this.rows;
    const d = firstPressedDir();
    if (d === 'down') { this.index = (this.index + 1) % rows.length; sfx('select'); }
    if (d === 'up') { this.index = (this.index - 1 + rows.length) % rows.length; sfx('select'); }
    if ((d === 'left' || d === 'right') && this.index < 2) rows[this.index].act();
    if (pressed('a')) { sfx('select'); rows[this.index].act(); }
    if (pressed('b')) { sfx('select'); this.onClose(); }
  }
  draw() {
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
          if (i === 1) { this.stored.splice(this.stored.indexOf(c), 1); this.root(3); this.flash(`Bye bye, ${c.species}!`); }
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
