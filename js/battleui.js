/**
 * The battle screen. Runs the headless Battle engine and plays its events back
 * with timing: attacks lunge, hits flash and shake, HP bars drain at a
 * readable speed, creatures drop when they faint, Discs wobble. All timings
 * scale with the Pace setting.
 *
 * Also handles what happens around a battle: catching, coins, XP, level-ups,
 * learning moves and evolving. Calls onEnd(result) when finished.
 */
import { VIEW_W, VIEW_H, ITEMS, MAX_MOVES, TYPE_COLORS, STATUS_CONDITIONS, HELD_DROP } from './config.js';
import { Battle } from './battle.js';
import {
  maxHp, isFainted, displayName, xpProgress,
  canLevelUp, levelUp, knows, learnMove, evolutionTarget, evolve
} from './creature.js';
import { species, moveDef, movesOnEvolution, DB, heldItem } from './data.js';
import { effectiveness } from './formulas.js';
import { G, party, bagCount, useItem, addCoins, payCoins, loseWildPenalty, addCaught, logSeen, logCaught, partyAlive, recordDefeat, defeatedCount, addItem } from './state.js';
import { getCtx, clear, panel, text, drawCreatureSprite, wrapText, drawMiniDisc, measure } from './render.js';
import { Dialog, ListMenu, BOX_H } from './ui.js';
import { pace } from './settings.js';
import { sfx } from './audio.js';
import { consumeEdges } from './input.js';

const PH = { MSG: 'msg', MENU: 'menu', FIGHT: 'fight', BAG: 'bag', PARTY: 'party', END: 'end' };
const BOX_Y = VIEW_H - BOX_H;

// Layout (logical pixels).
const L = {
  enemyInfo: { x: 6, y: 6, w: 112, h: 35 },
  enemySprite: { x: 152, y: 4, size: 62 },
  enemyBase: { x: 183, y: 64, rx: 36, ry: 8 },
  playerSprite: { x: 16, y: 50, size: 64 },
  playerBase: { x: 48, y: 110, rx: 42, ry: 9 },
  playerInfo: { x: 124, y: 72, w: 112, h: 40 }
};

function describeEffects(def) {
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

/**
 * Held item drop for a wild creature that was just defeated. Only once you've
 * already defeated HELD_DROP.after of that species. Returns an item id or null.
 */
export function rollHeldDrop(speciesName, rng = Math.random) {
  if (defeatedCount(speciesName) < HELD_DROP.after) return null;
  const all = [...DB.heldItems.values()];
  const r = rng();
  const pool = r < HELD_DROP.permanent ? all.filter(i => !i.consumable)
    : r < HELD_DROP.permanent + HELD_DROP.consumable ? all.filter(i => i.consumable) : [];
  return pool.length ? pool[Math.floor(rng() * pool.length)].id : null;
}

export class BattleScene {
  constructor({ enemies, kind, trainer = null, onEnd, field = null, raid = null }) {
    this.onEnd = onEnd;
    this.battle = new Battle({ party: party(), enemies, kind, trainer, playerName: G.save.playerName, field });
    this.kind = kind; this.trainer = trainer; this.raid = raid;
    this.dialog = new Dialog();
    this.queue = [];
    this.phase = PH.MSG;
    this.menu = null;
    this.time = 0;
    // The engine resolves a whole turn at once. `shown` is the HP each bar is
    // allowed to show so far: it only moves when the matching 'hp' event plays,
    // so damage lands in step with the message that describes it.
    this.disp = { player: this._hp('player'), enemy: this._hp('enemy') };
    this.shown = { ...this.disp };
    this.shake = 0; this.flash = 0;
    this.lunge = null;          // { side, t, dur }
    this.faint = { player: 0, enemy: 0 };   // 0..1 drop progress
    this.statFx = null;         // { side, up, t, dur }
    this.disc = null;           // { t, wobbles, caught, phase }
    this.intro = 1;             // slide-in, 1 -> 0
    this.waitT = 0; this.waitHp = null; this.waitFn = null;
    this.lastMove = {};         // creature uid -> index of the move it used last
    enemies.forEach(e => logSeen(e.species));

    const foe = this.battle.active('enemy');
    const e = foe.species, p = this.battle.active('player').species;
    const lines = kind === 'trainer'
      ? [`${trainer.cls} ${trainer.name} wants to battle!`, `${trainer.cls} ${trainer.name} sent out ${e}!`, `Go, ${p}!`]
      : kind === 'raid'
        ? [raid.intro || `The raid boss ${e} appeared!`, `It's a raid boss - its HP is ${raid.hpMult}x normal! Knock it out, then catch it.`, `Go, ${p}!`]
      : foe.shiny
        ? [`A wild ${e} appeared!`, `Whoa... it's sparkling! It's a SHINY ${e}!`, `Go, ${p}!`]
        : [`A wild ${e} appeared!`, `Go, ${p}!`];
    // Shinies sparkle (with a chime) as they arrive.
    this.wait(0.6, () => {
      if (foe.shiny) { this.sparkle = { side: 'enemy', t: 0, dur: 1.2 }; sfx('caught'); }
      this.dialog.say(lines, () => this.toMenu());
    });
  }

  _hp(side) { const c = this.battle.active(side); return c ? Math.max(0, c.hp) : 0; }
  pf() { return pace().battle; }
  /** Pause for `sec` (scaled by pace) then call fn. */
  wait(sec, fn) { this.waitT = sec; this.waitFn = fn; }

  /* ---------------- menus ---------------- */
  toMenu() {
    this.phase = PH.MENU;
    // Catch up on anything that changed without its own event (e.g. reviving a benched creature).
    for (const side of ['player', 'enemy']) this.shown[side] = this._hp(side);
    // Ignore arrow presses left over from walking or reading text, so the cursor starts on Fight.
    consumeEdges();
    this.menu = new ListMenu({
      x: 120, y: BOX_Y, w: VIEW_W - 120, h: BOX_H, columns: 2,
      items: ['Fight', 'Bag', 'Party', 'Run'],
      cancelable: false,
      onPick: i => [() => this.toFight(), () => this.toBag(), () => this.toParty(false), () => this.submit({ kind: 'run' })][i]()
    });
  }

  toFight() {
    const c = this.battle.active('player');
    this.enemyType = species(this.battle.active('enemy').species).type;
    this.moveInfo = c.moves.map((m, idx) => ({
      name: m.name, idx, pp: m.pp, def: moveDef(c.species, m.name),
      blocked: this.battle.blockReason('player', idx)
    }));
    const why = {
      pp: () => 'No PP left for that move!',
      cooldown: n => `${n} is cooling down this turn!`,
      Loop: () => `${c.species} is in a Loop - it has to repeat the same move!`,
      Disorient: () => `${c.species} is Disoriented and can't use its 4th move!`,
      Lock: () => `${c.species} is Locked and can't raise its own stats!`,
      Rust: () => `${c.species} is Rusted and can't lower the foe's stats!`
    };
    this.phase = PH.FIGHT;
    this.menu = new ListMenu({
      x: 0, y: BOX_Y, w: 150, h: BOX_H, columns: 2,
      items: this.moveInfo.map(it => ({ label: it.name, disabled: !!it.blocked })),
      onPick: k => {
        const it = this.moveInfo[k];
        if (it.blocked) { this.quickMsg((why[it.blocked] || (() => "That move can't be used right now!"))(it.name), () => this.toFight()); return; }
        this.lastMove[c.uid] = k;     // next turn the cursor starts on this move
        this.submit({ kind: 'move', index: it.idx });
      },
      onCancel: () => this.toMenu()
    });
    const last = this.lastMove[c.uid];
    if (last != null && last < this.moveInfo.length) this.menu.index = last;
    if (this.battle.usableMoves('player').length === 0) {
      this.quickMsg(`${c.species} has no usable moves left!`, () => this.submit({ kind: 'move', index: -1 }));
    }
  }

  toBag() {
    const ids = Object.keys(G.save.bag).filter(id => ITEMS[id] && ITEMS[id].battle && bagCount(id) > 0);
    if (!ids.length) { this.quickMsg('Your bag is empty!', () => this.toMenu()); return; }
    this.phase = PH.BAG;
    this.menu = new ListMenu({
      title: 'Bag', x: 4, y: 40, w: 150,
      items: ids.map(id => ({ label: `${ITEMS[id].name}  x${bagCount(id)}` })),
      onPick: i => this.useBagItem(ids[i]), onCancel: () => this.toMenu()
    });
  }

  useBagItem(id) {
    if (id === 'disc') {
      if (this.kind === 'trainer') { this.quickMsg("You can't catch another trainer's creature!", () => this.toMenu()); return; }
      if (this.kind === 'raid') { this.quickMsg("It's far too strong to catch now! Knock it out first.", () => this.toMenu()); return; }
      useItem('disc');
      this.submit({ kind: 'disc' });
      return;
    }
    const item = ITEMS[id];
    const choices = party().map((c, i) => ({ c, i })).filter(({ c }) => (item.revive ? isFainted(c) : (!isFainted(c) && c.hp < maxHp(c))));
    if (!choices.length) { this.quickMsg('It would have no effect.', () => this.toBag()); return; }
    this.phase = PH.PARTY;
    this.menu = new ListMenu({
      title: `Use ${item.name} on`, x: 4, y: 20, w: 160,
      items: choices.map(({ c }) => ({ label: `${displayName(c)}  ${Math.max(0, c.hp)}/${maxHp(c)}` })),
      onPick: k => { useItem(id); this.submit({ kind: 'item', item: id, target: choices[k].i }); },
      onCancel: () => this.toBag()
    });
  }

  toParty(forced) {
    if (!forced && this.battle.isLocked('player')) { this.quickMsg("It can't be switched out right now!", () => this.toMenu()); return; }
    const choices = party().map((c, i) => ({ c, i })).filter(({ c, i }) => !isFainted(c) && i !== this.battle.sides.player.index);
    if (!choices.length) {
      if (forced) { this.lose(); return; }
      this.quickMsg('No other creature can battle!', () => this.toMenu()); return;
    }
    this.phase = PH.PARTY;
    this.menu = new ListMenu({
      title: forced ? 'Send out which creature?' : 'Switch to', x: 4, y: 20, w: 170,
      items: choices.map(({ c }) => ({ label: `${displayName(c)} Lv${c.level}  ${Math.max(0, c.hp)}/${maxHp(c)}` })),
      cancelable: !forced,
      onPick: k => {
        const { i } = choices[k];
        this.menu = null;
        if (forced) { this.faint.player = 0; this.queue = this.battle.forceSwitch(i); this.playQueue(() => this.toMenu()); }
        else this.submit({ kind: 'switch', to: i });
      },
      onCancel: () => this.toMenu()
    });
  }

  quickMsg(msg, then) {
    this.phase = PH.MSG; this.menu = null;
    this.dialog.say(msg, () => then && then());
  }

  /* ---------------- turns ---------------- */
  submit(action) {
    this.menu = null;
    this.phase = PH.MSG;
    this.queue = this.battle.resolveTurn(action);
    this.playQueue(() => this.afterTurn());
  }

  afterTurn() {
    const o = this.battle.outcome;
    if (o === 'ran') { this.finish('ran'); return; }
    if (o === 'caught') { this.onCaught(); return; }
    if (isFainted(this.battle.active('enemy'))) {
      const foe = this.battle.active('enemy');
      this.counted = this.counted || new Set();
      if (!this.counted.has(foe.uid)) {
        this.counted.add(foe.uid);
        if (this.kind === 'wild') this.drop = rollHeldDrop(foe.species);   // before counting this defeat
        recordDefeat(foe.species);
      }
      this.grantXp(() => {
        if (this.kind === 'raid') { this.raidCatch(); return; }
        if (this.kind !== 'trainer') { this.win(); return; }
        const next = this.battle.nextEnemy();
        if (!next) { this.win(); return; }
        this.faint.enemy = 0;
        this.queue = next;
        this.playQueue(() => this.afterSwitchIn());
      });
      return;
    }
    if (isFainted(this.battle.active('player'))) {
      if (!partyAlive()) { this.lose(); return; }
      this.toParty(true);
      return;
    }
    this.toMenu();
  }

  afterSwitchIn() {
    if (isFainted(this.battle.active('player'))) {
      if (!partyAlive()) { this.lose(); return; }
      this.toParty(true); return;
    }
    this.toMenu();
  }

  /* ---------------- raid catch phase ---------------- */
  /**
   * The boss is knocked out and too exhausted to fight back. Each Disc has the
   * raid's catch chance (raids.csv). Running out of Discs, or leaving, sends it
   * back into its crystal so the raid can be tried again.
   */
  raidCatch(first = true) {
    const boss = this.battle.active('enemy');
    this.faint.enemy = 0;               // show it again, exhausted
    this.exhausted = true;
    const n = bagCount('disc');
    const pages = first ? [`${boss.species} is exhausted! Now's your chance - throw Discs!`] : [];
    if (n <= 0) {
      this.dialog.say([...pages, "You're out of Discs!", `${boss.species} recovered and flew back into its crystal...`], () => this.finish('raid-escaped'));
      return;
    }
    const ask = () => {
      this.phase = PH.MENU;
      this.menu = new ListMenu({
        title: `Discs left: ${n}`, x: 120, y: BOX_Y - 12, w: VIEW_W - 120,
        items: ['Throw a Disc', 'Leave'], cancelable: false,
        onPick: k => {
          this.menu = null;
          if (k === 1) { this.dialog.say(`You left. ${boss.species} returned to its crystal.`, () => this.finish('raid-escaped')); return; }
          useItem('disc');
          const caught = Math.random() < this.raid.catchChance;
          const wobbles = caught ? 3 : Math.min(2, Math.floor(this.raid.catchChance * 3 + Math.random()));
          this.phase = PH.MSG;
          this.queue = [
            { t: 'text', text: `${G.save.playerName} threw a Disc!` },
            { t: 'disc', wobbles, caught },
            { t: 'text', text: caught ? `Gotcha! ${boss.species} was caught!` : ['It broke free!', 'So close!', 'Argh! It escaped the Disc!'][Math.floor(Math.random() * 3)] }
          ];
          this.playQueue(() => {
            if (!caught) { this.disc = null; this.raidCatch(false); return; }
            delete boss.hpMult;
            boss.hp = maxHp(boss);
            this.battle.outcome = 'caught';
            this.onCaught();
          });
        }
      });
    };
    if (pages.length) this.dialog.say(pages, ask); else ask();
  }

  /* ---------------- outcomes ---------------- */
  onCaught() {
    const c = this.battle.active('enemy');
    const where = addCaught(c);
    this.dialog.say(where === 'party'
      ? `${c.species} joined your party!`
      : [`Your party is full, so ${c.species} was teleported to the Teleport Machine.`, 'You can swap it in at any Creature Center.'],
    () => this.finish('caught'));
  }

  grantXp(then) {
    const seq = [];
    for (const { creature, amount } of this.battle.xpShares()) {
      seq.push({ type: 'text', text: `${displayName(creature)} gained ${amount} XP!`, apply: () => { creature.xp += amount; } });
      seq.push({ type: 'levels', creature });
    }
    this.playSequence(seq, then);
  }

  playSequence(seq, done) {
    const next = () => {
      if (!seq.length) { done(); return; }
      const step = seq.shift();
      if (step.type === 'text') { step.apply && step.apply(); if (step.sound) sfx(step.sound); this.dialog.say(step.text, next); }
      else if (step.type === 'levels') this.doLevels(step.creature, seq, next);
      else if (step.type === 'learn') this.doLearn(step.creature, step.move, next);
      else if (step.type === 'evolve') this.doEvolve(step.creature, next);
      else next();
    };
    next();
  }

  doLevels(creature, seq, next) {
    if (!canLevelUp(creature)) { next(); return; }
    const { newMoves } = levelUp(creature);
    if (creature === this.battle.active('player')) this.disp.player = this.shown.player = Math.max(0, creature.hp);
    const steps = [{ type: 'text', text: `${displayName(creature)} grew to Lv${creature.level}!`, sound: 'levelup' }];
    for (const m of newMoves) steps.push({ type: 'learn', creature, move: m.name });
    if (evolutionTarget(creature)) steps.push({ type: 'evolve', creature });
    steps.push({ type: 'levels', creature });
    seq.unshift(...steps);
    next();
  }

  doLearn(creature, moveName, next) {
    if (knows(creature, moveName)) { next(); return; }
    if (creature.moves.length < MAX_MOVES) {
      learnMove(creature, moveName);
      sfx('levelup');
      this.dialog.say(`${displayName(creature)} learned ${moveName}!`, next);
      return;
    }
    this.dialog.ask(
      [`${displayName(creature)} wants to learn ${moveName}.`, `But it already knows ${MAX_MOVES} moves. Forget one?`],
      ['Yes', 'No'],
      i => {
        if (i === 1) { this.dialog.say(`${displayName(creature)} did not learn ${moveName}.`, next); return; }
        this.phase = PH.PARTY;
        this.menu = new ListMenu({
          title: `Forget which move?`, x: 4, y: 20, w: 160,
          items: creature.moves.map(m => ({ label: m.name })),
          onPick: k => {
            const forgotten = creature.moves[k].name;
            learnMove(creature, moveName, k);
            this.menu = null; this.phase = PH.MSG;
            this.dialog.say([`1, 2 and... Poof! ${displayName(creature)} forgot ${forgotten}.`, `And... ${displayName(creature)} learned ${moveName}!`], next);
          },
          onCancel: () => { this.menu = null; this.phase = PH.MSG; this.dialog.say(`${displayName(creature)} did not learn ${moveName}.`, next); }
        });
      });
  }

  doEvolve(creature, next) {
    const to = evolutionTarget(creature);
    this.dialog.ask([`What? ${displayName(creature)} is evolving!`], ['Evolve', 'Stop'], i => {
      if (i === 1) { this.dialog.say(`${displayName(creature)} stopped evolving.`, next); return; }
      const from = creature.species;
      this.evo = { t: 0, dur: 2.2, from, to, creature };
      sfx('heal');
      this.wait(2.2, () => {
        evolve(creature, to);
        logCaught(to);   // record the new form in the Creature Log (the creature itself is already in the party)
        if (creature.shiny) { G.save.shinyCaught = G.save.shinyCaught || {}; G.save.shinyCaught[to] = true; }
        this.evo = null; this.flash = 1;
        sfx('levelup');
        this.dialog.say(`Congratulations! ${from} evolved into ${to}!`, () => {
          const seq = movesOnEvolution(from, to, creature.level).filter(m => !knows(creature, m.name))
            .map(m => ({ type: 'learn', creature, move: m.name }));
          this.playSequence(seq, next);
        });
      });
    });
  }

  win() {
    if (this.kind === 'trainer') {
      addCoins(this.trainer.reward);
      const pages = [`You defeated ${this.trainer.cls} ${this.trainer.name}!`, `${this.trainer.name}: ${this.trainer.defeat}`, `You got ${this.trainer.reward} coins for winning!`];
      this.dialog.say(pages, () => this.finish('trainer-win'));
    } else if (this.drop) {
      const it = heldItem(this.drop);
      addItem(this.drop, 1);
      sfx('caught');
      this.dialog.say([`The wild ${this.battle.active('enemy').species} dropped something!`, `You found a ${it.name}! (${it.consumable ? 'single use' : 'held item'} - give it to a creature from the Bag.)`], () => this.finish('win'));
    } else this.finish('win');
  }

  lose() {
    this.phase = PH.MSG;
    let pages;
    if (this.kind === 'trainer') {
      const paid = payCoins(this.trainer.reward);
      pages = [`${G.save.playerName} is out of creatures that can fight!`, `${G.save.playerName} paid ${paid} coins to ${this.trainer.name}...`, '...and hurried back to safety.'];
    } else if (this.kind === 'raid') {
      // No coin penalty for a raid: the boss just returns to its crystal.
      pages = [`${G.save.playerName} has no creatures left that can fight!`, `${this.battle.active('enemy').species} returned to its crystal.`, `${G.save.playerName} hurried back to safety...`];
    } else {
      const lost = loseWildPenalty();
      pages = [`${G.save.playerName} has no creatures left that can fight!`, `${G.save.playerName} dropped ${lost} coins in the panic...`, '...and hurried back to safety.'];
    }
    this.dialog.say(pages, () => this.finish('lose'));
  }

  finish(result) {
    if (this.phase === PH.END) return;
    this.phase = PH.END;
    this.onEnd && this.onEnd(result);
  }

  /* ---------------- event playback ---------------- */
  playQueue(done) { this._afterQueue = done; this.pump(); }

  pump() {
    const pf = this.pf();
    while (this.queue.length) {
      const e = this.queue.shift();
      switch (e.t) {
        case 'text':
          this.dialog.say(e.text, () => this.pump());
          return;
        case 'anim':
          if (e.kind === 'attack') { this.lunge = { side: e.side, t: 0, dur: 0.3 * pf }; this.wait(0.3 * pf, () => this.pump()); return; }
          if (e.kind === 'hit') { this.shake = 5; this.flash = 0.7; this.lastHitSide = e.side; sfx('hit'); this.wait(0.25 * pf, () => this.pump()); return; }
          if (e.kind === 'buff' || e.kind === 'debuff') {
            this.statFx = { side: e.side, up: e.kind === 'buff', t: 0, dur: 0.55 * pf };
            sfx(e.kind);
            this.wait(0.55 * pf, () => this.pump()); return;
          }
          break;
        case 'hp':
          // Only now does this bar move; wait for it to finish draining before the next message.
          this.shown[e.side] = Math.max(0, e.hp);
          this.waitHp = e.side;
          this.waitFn = () => this.pump();
          return;
        case 'faint':
          this.shown[e.side] = 0;
          this.faintAnim = { side: e.side, t: 0, dur: 0.6 * pf };
          sfx('faint');
          this.wait(0.7 * pf, () => this.pump());
          return;
        case 'switch':
          this.faint[e.side] = 0;
          this.disp[e.side] = this.shown[e.side] = this._hp(e.side);
          this.wait(0.35 * pf, () => this.pump());
          return;
        case 'disc':
          this.disc = { t: 0, wobbles: e.wobbles, caught: e.caught };
          sfx('throw');
          // throw 0.5s, then 0.55s per wobble, then the result
          this.wait((0.5 + 0.55 * Math.max(1, e.wobbles) + 0.3) * pf, () => {
            sfx(e.caught ? 'caught' : 'breakfree');
            if (!e.caught) this.disc = null;
            else this.disc.done = true;
            this.pump();
          });
          return;
      }
    }
    const cb = this._afterQueue; this._afterQueue = null; cb && cb();
  }

  /* ---------------- update ---------------- */
  update(dt) {
    const pf = this.pf();
    this.time += dt;
    if (this.intro > 0) this.intro = Math.max(0, this.intro - dt / (0.6 * pf));
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 25);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 3);
    if (this.lunge) { this.lunge.t += dt; if (this.lunge.t >= this.lunge.dur) this.lunge = null; }
    if (this.statFx) { this.statFx.t += dt; if (this.statFx.t >= this.statFx.dur) this.statFx = null; }
    if (this.faintAnim) {
      this.faintAnim.t += dt;
      this.faint[this.faintAnim.side] = Math.min(1, this.faintAnim.t / this.faintAnim.dur);
      if (this.faintAnim.t >= this.faintAnim.dur) this.faintAnim = null;
    }
    if (this.disc) {
      const before = this.disc.t;
      this.disc.t += dt;
      // wobble ticks
      const tw = 0.5 * pf, per = 0.55 * pf;
      for (let k = 0; k < this.disc.wobbles; k++) {
        const at = tw + per * k + per * 0.3;
        if (before < at && this.disc.t >= at) sfx('wobble');
      }
    }
    if (this.evo) this.evo.t += dt;
    if (this.sparkle) { this.sparkle.t += dt; if (this.sparkle.t >= this.sparkle.dur) this.sparkle = null; }

    // HP bars drain at a fixed, readable speed (about a full bar per second at Normal).
    for (const side of ['player', 'enemy']) {
      const c = this.battle.active(side);
      if (!c) continue;
      const target = this.shown[side];
      const rate = maxHp(c) / (1.0 * pf);
      const d = target - this.disp[side];
      if (Math.abs(d) <= rate * dt) this.disp[side] = target;
      else this.disp[side] += Math.sign(d) * rate * dt;
    }

    // Timers gate the event queue.
    if (this.waitHp) {
      const side = this.waitHp;
      if (this.disp[side] === this.shown[side]) {
        this.waitHp = null;
        const fn = this.waitFn; this.waitFn = null;
        this.waitT = 0.15 * pf;
        this.waitFn = fn;
      }
      return;
    }
    if (this.waitT > 0) {
      this.waitT -= dt;
      if (this.waitT <= 0) { this.waitT = 0; const fn = this.waitFn; this.waitFn = null; fn && fn(); }
      return;
    }
    if (this.dialog.active) { this.dialog.update(dt); return; }
    if (this.menu) this.menu.update(dt);
  }

  /* ---------------- draw ---------------- */
  draw() {
    const ctx = getCtx();
    clear('#a8d8ee');
    ctx.fillStyle = '#c4e6f4'; ctx.fillRect(0, 0, VIEW_W, 30);
    ctx.fillStyle = '#86c070'; ctx.fillRect(0, 84, VIEW_W, BOX_Y - 84);
    ctx.fillStyle = '#76b062'; ctx.fillRect(0, 84, VIEW_W, 3);

    const sx = this.shake ? (Math.random() * 2 - 1) * this.shake : 0;
    ctx.save(); ctx.translate(sx, 0);

    // bases
    ctx.fillStyle = 'rgba(40,80,30,0.25)';
    ctx.beginPath(); ctx.ellipse(L.enemyBase.x, L.enemyBase.y, L.enemyBase.rx, L.enemyBase.ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(L.playerBase.x, L.playerBase.y, L.playerBase.rx, L.playerBase.ry, 0, 0, Math.PI * 2); ctx.fill();

    const enemy = this.battle.active('enemy'), player = this.battle.active('player');
    const lungeOff = side => {
      if (!this.lunge || this.lunge.side !== side) return 0;
      const p = Math.sin(Math.PI * (this.lunge.t / this.lunge.dur));
      return (side === 'player' ? 1 : -1) * p * 10;
    };
    const slide = this.intro * 120;

    // Enemy (hidden inside the disc while it wobbles)
    if (enemy && !(this.disc && this.disc.t > 0.45 * this.pf())) {
      const f = this.faint.enemy;
      const blink = this.flash > 0 && this.lastHitSide === 'enemy';
      drawCreatureSprite(enemy.species, L.enemySprite.x + lungeOff('enemy') + slide, L.enemySprite.y + f * 30, L.enemySprite.size, false, (1 - f) * (blink ? 0.5 : 1), enemy.shiny);
    }
    if (player) {
      const f = this.faint.player;
      drawCreatureSprite(player.species, L.playerSprite.x + lungeOff('player') - slide, L.playerSprite.y + f * 30, L.playerSprite.size, true, 1 - f, player.shiny);
    }
    if (this.sparkle) this.drawSparkle();
    if (this.statFx) this.drawStatFx();
    if (this.disc) this.drawDisc();
    ctx.restore();

    if (this.evo) this.drawEvolution();

    if (this.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${this.flash * 0.6})`; ctx.fillRect(0, 0, VIEW_W, BOX_Y); }

    if (enemy && this.intro < 0.5) this.drawInfo(enemy, L.enemyInfo, false, this.disp.enemy);
    if (this.kind === 'trainer' && this.intro < 0.5) this.drawTeamDiscs();
    // The conditions some abilities depend on.
    const f = this.battle.field;
    const chip = `${f.night ? 'Night' : 'Day'}${f.weather ? ' \u00b7 ' + f.weather : ' \u00b7 Indoors'}`;
    text(chip, VIEW_W - 4, 2, { size: 6, color: '#3a4a60', align: 'right' });
    if (player && this.intro < 0.5) this.drawInfo(player, L.playerInfo, true, this.disp.player);

    // Bottom area: dialog, or menus.
    if (this.dialog.active) this.dialog.draw();
    else if (this.menu) {
      if (this.phase === PH.MENU) {
        panel(0, BOX_Y, 120, BOX_H);
        const lines = wrapText(`What will ${player.species} do?`, 106, 8);
        lines.slice(0, 3).forEach((ln, i) => text(ln, 8, BOX_Y + 7 + i * 11));
        this.menu.draw();
      } else if (this.phase === PH.FIGHT) {
        this.menu.draw();
        this.drawMoveInfo();
      } else {
        panel(0, BOX_Y, VIEW_W, BOX_H);
        this.menu.draw();
      }
    } else {
      panel(0, BOX_Y, VIEW_W, BOX_H);
    }
  }

  drawInfo(c, box, isPlayer, dispHp) {
    const ctx = getCtx();
    panel(box.x, box.y, box.w, box.h);
    text(displayName(c), box.x + 7, box.y + 6, { size: 8 });
    if (c.shiny) text('\u2605', box.x + box.w - 30, box.y + 6, { size: 8, color: '#e0a020', align: 'right' });
    // A Disc next to a wild creature's name means you've caught this species before.
    if (!isPlayer && this.kind === 'wild' && G.save.caught[c.species]) {
      drawMiniDisc(box.x + 11 + measure(displayName(c), 8), box.y + 10, 3.5, true);
    }
    text(`Lv${c.level}`, box.x + box.w - 7, box.y + 6, { size: 8, align: 'right' });
    // HP bar
    const barX = box.x + 26, barY = box.y + 18, barW = box.w - 33;
    text('HP', box.x + 8, box.y + 16, { size: 7, color: '#c08a20' });
    const pct = Math.max(0, Math.min(1, dispHp / maxHp(c)));
    ctx.fillStyle = '#3a3a48'; ctx.fillRect(barX - 1, barY - 1, barW + 2, 6);
    ctx.fillStyle = '#e8e8e8'; ctx.fillRect(barX, barY, barW, 4);
    ctx.fillStyle = pct > 0.5 ? '#3cc05a' : pct > 0.2 ? '#e8b830' : '#e04848';
    ctx.fillRect(barX, barY, barW * pct, 4);
    // Status condition tags (purple, like Search and Go).
    const st = this.battle.statusOf(isPlayer ? 'player' : 'enemy');
    let tx = box.x + 8;
    for (const name of Object.keys(st)) {
      const label = STATUS_CONDITIONS[name]?.short || name;
      const w = measure(label, 6) + 4;
      ctx.fillStyle = '#8a4fc0'; ctx.fillRect(tx, box.y + 24, w, 8);
      text(label, tx + 2, box.y + 25, { size: 6, color: '#fff' });
      tx += w + 2;
    }
    if (!isPlayer && this.kind === 'raid') text('RAID BOSS', box.x + box.w - 7, box.y + 24, { size: 6, color: '#b04040', align: 'right' });
    if (isPlayer) {
      text(`${Math.ceil(Math.max(0, dispHp))} / ${maxHp(c)}`, box.x + box.w - 7, box.y + 25, { size: 8, align: 'right' });
      // XP bar along the bottom
      ctx.fillStyle = '#3a3a48'; ctx.fillRect(box.x + 7, box.y + box.h - 7, box.w - 14, 3);
      ctx.fillStyle = '#48a0e8'; ctx.fillRect(box.x + 7, box.y + box.h - 7, (box.w - 14) * xpProgress(c), 3);
    }
  }

  drawMoveInfo() {
    const it = this.moveInfo && this.moveInfo[this.menu.index];
    const x = 150, w = VIEW_W - 150;
    panel(x, BOX_Y, w, BOX_H);
    if (!it) return;
    const def = it.def || {};
    const type = def.type || 'Status';
    const ctx = getCtx();
    ctx.fillStyle = TYPE_COLORS[type] || '#888';
    ctx.fillRect(x + 6, BOX_Y + 6, 46, 10);
    text(type, x + 29, BOX_Y + 7, { size: 7, color: '#fff', align: 'center' });
    text(`PP ${it.pp}/${def.pp ?? '?'}`, x + w - 6, BOX_Y + 7, { size: 7, align: 'right' });
    const power = def.power > 0 ? `Power ${def.power}${def.hits > 1 ? ' x' + def.hits : ''}` : 'No damage';
    text(power, x + 6, BOX_Y + 19, { size: 7 });
    if (def.power > 0) {
      const eff = effectiveness(type, this.enemyType);
      if (eff !== 1) text(eff > 1 ? 'Super eff.' : 'Resisted', x + w - 6, BOX_Y + 19, { size: 7, align: 'right', color: eff > 1 ? '#1a8a4a' : '#b04040' });
    }
    const fx = describeEffects(def) || (def.accuracy < 100 ? '' : '');
    const accTxt = def.accuracy < 100 ? `Acc ${def.accuracy}%` : '';
    text([fx, accTxt].filter(Boolean).join(', ') || '-', x + 6, BOX_Y + 30, { size: 7, color: '#555' });
  }

  /** One Disc per creature in the trainer's team; it greys out once that creature is knocked out. */
  drawTeamDiscs() {
    const team = this.battle.sides.enemy.party;
    const active = this.battle.active('enemy');
    const x0 = L.enemyInfo.x + 4, y = L.enemyInfo.y + L.enemyInfo.h + 7;
    const ctx = getCtx();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(x0 - 3, y - 6, team.length * 11 + 4, 12);
    team.forEach((c, i) => {
      // The active creature only greys out once its faint has played on screen.
      const out = isFainted(c) && (c !== active || this.shown.enemy === 0);
      drawMiniDisc(x0 + 3 + i * 11, y, 4, !out, out);
    });
  }

  drawSparkle() {
    const s = this.sparkle;
    const box = s.side === 'player' ? L.playerSprite : L.enemySprite;
    const cx = box.x + box.size / 2, cy = box.y + box.size / 2;
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * Math.PI * 2 + s.t * 2;
      const r = 10 + (s.t / s.dur) * box.size * 0.55;
      const alpha = 1 - s.t / s.dur;
      text('\u2726', cx + Math.cos(a) * r, cy + Math.sin(a) * r - 5, { size: 9, color: `rgba(255,220,90,${alpha})`, align: 'center' });
    }
  }

  drawStatFx() {
    const ctx = getCtx();
    const s = this.statFx;
    const box = s.side === 'player' ? L.playerSprite : L.enemySprite;
    const p = s.t / s.dur;
    ctx.fillStyle = s.up ? 'rgba(255,120,60,0.8)' : 'rgba(80,120,255,0.8)';
    for (let i = 0; i < 6; i++) {
      const px = box.x + 8 + i * (box.size - 16) / 5;
      const py = s.up ? box.y + box.size - p * box.size - (i % 2) * 8 : box.y + p * box.size + (i % 2) * 8;
      ctx.fillRect(px, py, 3, 6);
    }
  }

  drawDisc() {
    const ctx = getCtx();
    const pf = this.pf();
    const t = this.disc.t;
    const tx = L.enemySprite.x + L.enemySprite.size / 2, ty = L.enemySprite.y + L.enemySprite.size - 10;
    let x, y, ang = 0;
    if (t < 0.5 * pf) {
      const p = t / (0.5 * pf);
      x = 40 + (tx - 40) * p; y = 100 + (ty - 100) * p - Math.sin(Math.PI * p) * 50;
      ang = p * Math.PI * 4;
    } else {
      x = tx; y = ty;
      const w = (t - 0.5 * pf) / (0.55 * pf);
      if (!this.disc.done && w < this.disc.wobbles) ang = Math.sin(w * Math.PI * 2) * 0.5;
    }
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.fillStyle = '#e04848'; ctx.beginPath(); ctx.arc(0, 0, 6, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#f4f4f4'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI); ctx.fill();
    ctx.fillStyle = '#2b2b3a'; ctx.fillRect(-6, -0.75, 12, 1.5);
    ctx.beginPath(); ctx.arc(0, 0, 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (this.disc.done) text('\u2605', x + 7, y - 12, { size: 8, color: '#e8b830' });
  }

  drawEvolution() {
    const ctx = getCtx();
    const e = this.evo;
    ctx.fillStyle = '#101828'; ctx.fillRect(0, 0, VIEW_W, BOX_Y);
    // Alternate between the two forms faster and faster.
    const speed = 2 + e.t * 6;
    const showNew = Math.sin(e.t * speed * Math.PI) > 0;
    const size = 72;
    drawCreatureSprite(showNew ? e.to : e.from, (VIEW_W - size) / 2, 14, size, false, 1, e.creature.shiny);
    ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.25 * Math.sin(e.t * 12)})`;
    ctx.fillRect(0, 0, VIEW_W, BOX_Y);
  }
}
