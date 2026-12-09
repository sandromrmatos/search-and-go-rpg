/**
 * Move details shared by every screen that shows moves: the battle move menu,
 * the "forget which move?" screen and the Move Tutor.
 */
import { VIEW_W, VIEW_H, TYPE_COLORS } from './config.js';
import { getCtx, clear, panel, text, wrapText } from './render.js';
import { moveDef } from './data.js';
import { pressed, firstPressedDir, consumeEdges } from './input.js';
import { sfx } from './audio.js';

/** Short list of a move's extras, e.g. "Recoil 25%, 30% foe Atk -15%". */
export function describeEffects(def) {
  if (!def || !def.effects) return '';
  const parts = [];
  if (def.priority > 0) parts.push('Priority');
  if (def.hits > 1) parts.push(`Hits x${def.hits}`);
  for (const e of def.effects) {
    const pct = Math.round((e.value || 0) * 100);
    const stat = e.stat ? { attack: 'Atk', defence: 'Def', speed: 'Spd' }[e.stat] : '';
    const chance = e.chance < 1 ? `${Math.round(e.chance * 100)}% ` : '';
    switch (e.kind) {
      case 'buff_self': parts.push(`${stat} +${pct}%`); break;
      case 'debuff_target': parts.push(`${chance}foe ${stat} -${pct}%`); break;
      case 'self_debuff': parts.push(`own ${stat} -${pct}%`); break;
      case 'recoil': parts.push(`Recoil ${pct}%`); break;
      case 'drain': parts.push(`Drain ${pct}%`); break;
      case 'high_crit': parts.push('High crit'); break;
      case 'cooldown': parts.push('Cooldown'); break;
      case 'recharge': parts.push('Recharge'); break;
      case 'charge': parts.push('Charge turn'); break;
      case 'guard': parts.push('Guard'); break;
      case 'heal_self': parts.push(`Heal ${pct}%`); break;
      case 'inflict': parts.push(`${chance}${e.status}`); break;
    }
  }
  return parts.join(', ');
}

/** Type chip: a coloured label, `w` wide. */
export function typeChip(type, x, y, w = 40) {
  const ctx = getCtx();
  ctx.fillStyle = TYPE_COLORS[type] || '#888';
  ctx.fillRect(x, y, w, 9);
  text(type || 'Status', x + w / 2, y + 1, { size: 6, color: '#fff', align: 'center' });
}

/**
 * Two-line move card: type, name, power, accuracy, PP, then its effects.
 * `pp` shows "PP 12/25" when given, otherwise just the max PP.
 */
export function drawMoveCard(def, x, y, w, { pp = null, title = null } = {}) {
  if (!def) { text('-', x, y, { size: 7 }); return; }
  const type = def.type || 'Status';
  typeChip(type, x, y);
  text(title || def.name, x + 44, y, { size: 7 });
  const power = def.power > 0 ? `Pow ${def.power}${def.hits > 1 ? 'x' + def.hits : ''}` : 'No damage';
  const ppTxt = pp != null ? `PP ${pp}/${def.pp}` : `PP ${def.pp}`;
  text(`${power}  Acc ${def.accuracy}%  ${ppTxt}`, x + w, y, { size: 6, color: '#445', align: 'right' });
  const fx = describeEffects(def) || 'No extra effects.';
  wrapText(fx, w, 6).slice(0, 2).forEach((ln, i) => text(ln, x, y + 11 + i * 8, { size: 6, color: '#556' }));
}

/**
 * Full-screen "which move should it forget?" picker. Shows the move it wants
 * to learn at the top, its current moves in the middle (with type and power),
 * and the full details of the highlighted one at the bottom.
 * onDone(index) with the slot to forget, or onDone(null) to give up.
 */
export class ForgetMoveScreen {
  constructor({ creature, newMove, onDone }) {
    this.c = creature;
    this.def = typeof newMove === 'string' ? moveDef(creature.species, newMove) : newMove;
    this.onDone = onDone;
    this.index = 0;
    this.ready = false;
  }
  get options() { return this.c.moves.length + 1; }   // + "Don't learn"
  update() {
    if (!this.ready) { this.ready = true; consumeEdges(); return; }
    const d = firstPressedDir();
    if (d === 'down') { this.index = (this.index + 1) % this.options; sfx('select'); }
    if (d === 'up') { this.index = (this.index - 1 + this.options) % this.options; sfx('select'); }
    if (pressed('a')) { sfx('select'); this.onDone(this.index < this.c.moves.length ? this.index : null); return; }
    if (pressed('b')) { sfx('select'); this.onDone(null); }
  }
  draw() {
    clear('#1e2a3a');
    // The move it wants to learn.
    panel(2, 2, VIEW_W - 4, 40);
    text(`${this.c.species} wants to learn:`, 8, 6, { size: 6, color: '#2a6a9a' });
    drawMoveCard(this.def, 8, 15, VIEW_W - 16);
    // Its current moves.
    panel(2, 44, VIEW_W - 4, 66);
    text('Forget which move?', 8, 48, { size: 6, color: '#2a6a9a' });
    this.c.moves.forEach((m, i) => {
      const def = moveDef(this.c.species, m.name);
      const y = 58 + i * 10;
      if (i === this.index) text('\u25B6', 8, y);
      typeChip(def?.type, 17, y, 36);
      text(m.name, 57, y, { size: 7 });
      text(def && def.power > 0 ? `Pow ${def.power}${def.hits > 1 ? 'x' + def.hits : ''}` : '--', VIEW_W - 50, y, { size: 6, color: '#445', align: 'right' });
      text(`PP ${m.pp}/${def?.pp ?? '?'}`, VIEW_W - 10, y, { size: 6, color: '#445', align: 'right' });
    });
    const giveUpY = 58 + this.c.moves.length * 10;
    if (this.index === this.c.moves.length) text('\u25B6', 8, giveUpY);
    text(`Don't learn ${this.def?.name || 'it'}`, 17, giveUpY, { size: 7, color: '#a04040' });
    // Details of the highlighted move.
    panel(2, 112, VIEW_W - 4, VIEW_H - 114);
    const sel = this.c.moves[this.index];
    if (sel) drawMoveCard(moveDef(this.c.species, sel.name), 8, 117, VIEW_W - 16, { pp: sel.pp });
    else text(`Keep all four moves and skip ${this.def?.name || 'it'}.`, 8, 117, { size: 7, color: '#556' });
    text('A: choose   B: don\'t learn', VIEW_W - 8, VIEW_H - 10, { size: 6, color: '#778', align: 'right' });
  }
}
