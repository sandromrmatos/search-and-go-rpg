/**
 * Headless battle engine. It knows nothing about drawing: every turn returns
 * a list of events ({t:'text'}, {t:'hp'}, {t:'faint'} ...) that the battle UI
 * plays back, and that tools/sim.mjs simply ignores.
 *
 * Rules: plan section 6 (turn order, damage, crits, AI) and 5.4 (move effects).
 */
import { species, moveDef } from './data.js';
import { damageOf, effectiveness, catchChance, catchWobbles, xpGain } from './formulas.js';
import { stats, maxHp, isFainted } from './creature.js';
import { CRIT_CHANCE, STAT_STAGE_MAX, STAT_STAGE_MIN, STRUGGLE, ITEMS, SAME_TYPE_BONUS } from './config.js';

const STAT_LABEL = { attack: 'Attack', defence: 'Defence', speed: 'Speed' };
const freshVolatile = () => ({
  stages: { attack: 1, defence: 1, speed: 1 },
  blockedMove: null, blockedTurn: -1,
  rechargeTurn: -1,
  charging: null,
  guarded: 0
});
const fx = (move, kind) => move.effects.find(e => e.kind === kind);

export class Battle {
  /**
   * @param {object} o
   * @param {object[]} o.party     the player's creatures (live objects, mutated in place)
   * @param {object[]} o.enemies   wild creature (1) or trainer team
   * @param {'wild'|'trainer'} o.kind
   * @param {object} [o.trainer]   trainer row from trainers.csv
   */
  constructor({ party, enemies, kind = 'wild', trainer = null, rng = Math.random, playerName = 'You' }) {
    this.rng = rng;
    this.kind = kind;
    this.trainer = trainer;
    this.playerName = playerName;
    const first = party.findIndex(c => !isFainted(c));
    this.sides = {
      player: { party, index: Math.max(0, first), vol: freshVolatile() },
      enemy: { party: enemies, index: 0, vol: freshVolatile() }
    };
    this.turn = 1;
    this.runAttempts = 0;
    this.enemyPotions = trainer?.items?.potion || 0;
    this.outcome = null;          // 'win' | 'lose' | 'ran' | 'caught'
    this.participants = new Set([this.active('player').uid]);
  }

  /* ---------- helpers ---------- */
  active(side) { const s = this.sides[side]; return s.party[s.index]; }
  other(side) { return side === 'player' ? 'enemy' : 'player'; }
  label(side) {
    const c = this.active(side);
    if (side === 'player') return c.species;
    return this.kind === 'wild' ? `The wild ${c.species}` : `The foe's ${c.species}`;
  }
  effStat(side, stat) {
    const c = this.active(side);
    return Math.max(1, Math.floor(stats(c)[stat] * this.sides[side].vol.stages[stat]));
  }
  canContinue(side) { return this.sides[side].party.some(c => !isFainted(c)); }

  isMoveBlocked(side, name) {
    const v = this.sides[side].vol;
    return v.blockedMove === name && v.blockedTurn === this.turn;
  }
  /** Indices of moves the active creature can pick right now. */
  usableMoves(side) {
    const c = this.active(side);
    return c.moves.map((m, i) => i).filter(i => c.moves[i].pp > 0 && !this.isMoveBlocked(side, c.moves[i].name));
  }
  /** True when the creature has no choice this turn (recharging or releasing a charged move). */
  isLocked(side) {
    const v = this.sides[side].vol;
    return v.rechargeTurn === this.turn || !!v.charging;
  }
  moveFor(side, index) {
    const c = this.active(side);
    if (index < 0 || !c.moves[index]) return STRUGGLE;
    return moveDef(c.species, c.moves[index].name) || STRUGGLE;
  }

  /* ---------- AI (6.4) ---------- */
  expectedDamage(side, move) {
    if (move.power <= 0) return 0;
    const a = this.active(side), d = this.active(this.other(side));
    const eff = effectiveness(move.type, species(d.species).type);
    const stab = move.type === species(a.species).type ? SAME_TYPE_BONUS : 1;
    const level = a.level;
    const base = Math.floor(Math.floor((2 * level / 5 + 2) * move.power * this.effStat(side, 'attack') / this.effStat(this.other(side), 'defence')) / 50) + 2;
    return base * eff * stab * move.hits * 0.925 * (move.accuracy / 100);
  }

  chooseEnemyAction() {
    const side = 'enemy';
    const me = this.active(side);
    const foe = this.active('player');
    if (this.isLocked(side)) return { kind: 'auto' };
    const smart = this.kind === 'trainer';

    // Gym leader potion.
    if (smart && this.enemyPotions > 0 && me.hp / maxHp(me) < 0.25) return { kind: 'item', item: 'potion', target: this.sides.enemy.index };

    const usable = this.usableMoves(side);
    if (!usable.length) return { kind: 'move', index: -1 };
    const options = usable.map(i => ({ i, move: this.moveFor(side, i) }));
    const scored = options.map(o => {
      let score = this.expectedDamage(side, o.move);
      const recoil = fx(o.move, 'recoil');
      if (smart && recoil && score * recoil.value >= me.hp) score = -1;
      if (smart && (fx(o.move, 'recharge') || fx(o.move, 'charge')) && score < foe.hp && me.hp / maxHp(me) <= 0.5) score *= 0.2;
      return { ...o, score };
    });
    const best = scored.reduce((a, b) => (b.score > a.score ? b : a));

    if (!smart) {
      if (this.rng() < 0.3) return { kind: 'move', index: usable[Math.floor(this.rng() * usable.length)] };
      return { kind: 'move', index: best.i };
    }
    // Trainers: one stat move while healthy, if that stat hasn't been changed yet.
    if (me.hp / maxHp(me) > 0.6) {
      for (const o of options) {
        if (o.move.power > 0) continue;
        const b = fx(o.move, 'buff_self'), d = fx(o.move, 'debuff_target');
        if (b && this.sides.enemy.vol.stages[b.stat] === 1) return { kind: 'move', index: o.i };
        if (d && this.sides.player.vol.stages[d.stat] === 1) return { kind: 'move', index: o.i };
      }
    }
    const heal = options.find(o => fx(o.move, 'heal_self'));
    if (heal && me.hp / maxHp(me) < 0.4) return { kind: 'move', index: heal.i };
    if (best.score <= 0) {
      const dmg = scored.filter(s => s.move.power > 0);
      if (dmg.length) return { kind: 'move', index: dmg[0].i };
    }
    return { kind: 'move', index: best.i };
  }

  /* ---------- turn ---------- */
  /**
   * Resolves one full turn. `playerAction` is one of:
   *  {kind:'move', index}  {kind:'switch', to}  {kind:'item', item, target}
   *  {kind:'disc'}  {kind:'run'}  {kind:'auto'} (when locked)
   */
  resolveTurn(playerAction) {
    const ev = [];
    const enemyAction = this.chooseEnemyAction();
    const actions = [
      { side: 'player', a: this.isLocked('player') ? { kind: 'auto' } : playerAction },
      { side: 'enemy', a: enemyAction }
    ];

    // Non-move actions go first.
    for (const { side, a } of actions) {
      if (a.kind === 'switch') this.doSwitch(side, a.to, ev);
      else if (a.kind === 'item') this.doItem(side, a, ev);
      else if (a.kind === 'run') { if (this.doRun(ev)) return this.finishTurn(ev); }
      else if (a.kind === 'disc') { if (this.doDisc(ev)) return this.finishTurn(ev); }
    }

    // Then moves: priority first, then Speed (ties random).
    const movers = actions
      .filter(x => x.a.kind === 'move' || x.a.kind === 'auto')
      .map(x => ({ ...x, move: this.pendingMove(x.side, x.a) }));
    movers.forEach(m => { m.speed = this.effStat(m.side, 'speed'); m.prio = m.move?.priority || 0; m.tie = this.rng(); });
    movers.sort((x, y) => (y.prio - x.prio) || (y.speed - x.speed) || (y.tie - x.tie));

    for (const m of movers) {
      if (isFainted(this.active(m.side)) || isFainted(this.active(this.other(m.side)))) continue;
      this.act(m.side, m.a, m.move, ev);
    }
    return this.finishTurn(ev);
  }

  pendingMove(side, a) {
    const v = this.sides[side].vol;
    if (v.rechargeTurn === this.turn) return null;
    if (v.charging) return moveDef(this.active(side).species, v.charging) || STRUGGLE;
    if (a.kind !== 'move') return null;
    if (a.index >= 0 && (this.active(side).moves[a.index]?.pp ?? 0) <= 0) return STRUGGLE;
    return this.moveFor(side, a.index);
  }

  finishTurn(ev) {
    for (const s of Object.values(this.sides)) s.vol.guarded = 0;
    this.turn++;
    if (!this.outcome) {
      if (!this.canContinue('player')) this.outcome = 'lose';
    }
    return ev;
  }

  act(side, a, move, ev) {
    const v = this.sides[side].vol;
    if (v.rechargeTurn === this.turn) { ev.push({ t: 'text', text: `${this.label(side)} must recharge!` }); return; }
    if (!move) return;
    this.useMove(side, a.kind === 'move' ? a.index : this.active(side).moves.findIndex(m => m.name === v.charging), move, ev);
  }

  /* ---------- moves ---------- */
  useMove(side, index, move, ev) {
    const foeSide = this.other(side);
    const me = this.active(side), foe = this.active(foeSide);
    const v = this.sides[side].vol;
    const releasing = v.charging === move.name;

    if (!releasing) {
      if (move !== STRUGGLE && me.moves[index]) me.moves[index].pp = Math.max(0, me.moves[index].pp - 1);
      if (move === STRUGGLE) ev.push({ t: 'text', text: `${this.label(side)} has no moves left!` });
      if (fx(move, 'charge')) {
        v.charging = move.name;
        ev.push({ t: 'text', text: `${this.label(side)} used ${move.name}!` });
        ev.push({ t: 'text', text: `${this.label(side)} is gathering power!` });
        return;
      }
    } else {
      v.charging = null;
    }

    ev.push({ t: 'text', text: `${this.label(side)} used ${move.name}!` });
    if (fx(move, 'cooldown')) { v.blockedMove = move.name; v.blockedTurn = this.turn + 1; }

    // Accuracy.
    if (this.rng() * 100 >= move.accuracy) {
      ev.push({ t: 'text', text: 'But it missed!' });
      return;
    }

    if (move.power <= 0) { this.applyStatusMove(side, move, ev); return; }

    ev.push({ t: 'anim', kind: 'attack', side });
    const defType = species(foe.species).type;
    const eff = effectiveness(move.type, defType);
    const highCrit = fx(move, 'high_crit');
    const critChance = highCrit ? highCrit.value : CRIT_CHANCE;
    let total = 0, hitsLanded = 0;
    for (let h = 0; h < move.hits && !isFainted(foe); h++) {
      const crit = this.rng() < critChance;
      const roll = 0.85 + this.rng() * 0.15;
      let dmg = damageOf({
        level: me.level, power: move.power,
        attack: this.effStat(side, 'attack'), defence: this.effStat(foeSide, 'defence'),
        moveType: move.type, userType: species(me.species).type, defenderType: defType, crit, roll
      });
      const guard = this.sides[foeSide].vol.guarded;
      if (guard) dmg = Math.max(1, Math.floor(dmg * (1 - guard)));
      dmg = Math.min(dmg, foe.hp);
      foe.hp -= dmg;
      total += dmg;
      hitsLanded++;
      ev.push({ t: 'anim', kind: 'hit', side: foeSide });
      ev.push({ t: 'hp', side: foeSide, hp: foe.hp, max: maxHp(foe) });
      if (crit) ev.push({ t: 'text', text: 'A critical hit!' });
    }
    if (move.hits > 1) ev.push({ t: 'text', text: `Hit ${hitsLanded} time${hitsLanded === 1 ? '' : 's'}!` });
    if (eff > 1) ev.push({ t: 'text', text: "It's super effective!" });
    else if (eff < 1) ev.push({ t: 'text', text: "It's not very effective..." });
    if (this.sides[foeSide].vol.guarded) ev.push({ t: 'text', text: `${this.label(foeSide)} guarded against the hit!` });

    const drain = fx(move, 'drain');
    if (drain && total > 0 && !isFainted(me)) {
      const heal = Math.min(maxHp(me) - me.hp, Math.max(1, Math.ceil(total * drain.value)));
      if (heal > 0) {
        me.hp += heal;
        ev.push({ t: 'hp', side, hp: me.hp, max: maxHp(me) });
        ev.push({ t: 'text', text: `${this.label(side)} drained some health!` });
      }
    }

    const foeFainted = isFainted(foe);
    if (foeFainted) this.pushFaint(foeSide, ev);

    if (!foeFainted) {
      for (const e of move.effects) {
        if (e.kind === 'debuff_target' && this.rng() < e.chance) this.changeStat(foeSide, e.stat, -e.value, ev);
      }
    }
    for (const e of move.effects) {
      if (e.kind === 'self_debuff' && !isFainted(me)) this.changeStat(side, e.stat, -e.value, ev);
    }
    const recoil = fx(move, 'recoil');
    if (recoil && total > 0) {
      const r = Math.min(me.hp, Math.max(1, Math.ceil(total * recoil.value)));
      me.hp -= r;
      ev.push({ t: 'hp', side, hp: me.hp, max: maxHp(me) });
      ev.push({ t: 'text', text: `${this.label(side)} is hit with recoil!` });
      if (isFainted(me)) this.pushFaint(side, ev);
    }
    if (fx(move, 'recharge')) v.rechargeTurn = this.turn + 1;
  }

  applyStatusMove(side, move, ev) {
    const foeSide = this.other(side);
    const me = this.active(side);
    let did = false;
    for (const e of move.effects) {
      if (e.kind === 'buff_self') { this.changeStat(side, e.stat, e.value, ev); did = true; }
      else if (e.kind === 'debuff_target') {
        if (this.rng() < e.chance) { this.changeStat(foeSide, e.stat, -e.value, ev); did = true; }
      } else if (e.kind === 'guard') {
        this.sides[side].vol.guarded = e.value;
        ev.push({ t: 'text', text: `${this.label(side)} braced itself!` });
        did = true;
      } else if (e.kind === 'heal_self') {
        const heal = Math.min(maxHp(me) - me.hp, Math.ceil(maxHp(me) * e.value));
        if (heal > 0) {
          me.hp += heal;
          ev.push({ t: 'hp', side, hp: me.hp, max: maxHp(me) });
          ev.push({ t: 'text', text: `${this.label(side)} recovered health!` });
        } else ev.push({ t: 'text', text: `${this.label(side)}'s HP is already full!` });
        did = true;
      } else if (e.kind === 'cooldown') did = true;
    }
    if (!did) ev.push({ t: 'text', text: 'But nothing happened!' });
  }

  changeStat(side, stat, delta, ev) {
    const st = this.sides[side].vol.stages;
    const before = st[stat];
    const next = Math.min(STAT_STAGE_MAX, Math.max(STAT_STAGE_MIN, before * (1 + delta)));
    const who = this.label(side);
    if (Math.abs(next - before) < 1e-9) {
      ev.push({ t: 'text', text: `${who}'s ${STAT_LABEL[stat]} won't go any ${delta > 0 ? 'higher' : 'lower'}!` });
      return;
    }
    st[stat] = next;
    ev.push({ t: 'anim', kind: delta > 0 ? 'buff' : 'debuff', side });
    ev.push({ t: 'text', text: `${who}'s ${STAT_LABEL[stat]} ${delta > 0 ? 'rose' : 'fell'}! (${Math.round(Math.abs(delta) * 100)}%)` });
  }

  pushFaint(side, ev) {
    ev.push({ t: 'faint', side });
    ev.push({ t: 'text', text: `${this.label(side)} fainted!` });
    const v = this.sides[side].vol;
    v.charging = null;
  }

  /* ---------- other actions ---------- */
  doSwitch(side, to, ev) {
    const s = this.sides[side];
    const out = this.active(side);
    s.vol = freshVolatile();
    if (side === 'player') ev.push({ t: 'text', text: `Come back, ${out.species}!` });
    s.index = to;
    if (side === 'player') this.participants.add(this.active('player').uid);
    ev.push({ t: 'switch', side });
    ev.push({ t: 'text', text: side === 'player' ? `Go, ${this.active(side).species}!` : `${this.trainerTitle()} sent out ${this.active(side).species}!` });
  }

  /** After the player's active creature faints. */
  forceSwitch(to) {
    const ev = [];
    const s = this.sides.player;
    s.vol = freshVolatile();
    s.index = to;
    this.participants.add(this.active('player').uid);
    ev.push({ t: 'switch', side: 'player' });
    ev.push({ t: 'text', text: `Go, ${this.active('player').species}!` });
    return ev;
  }

  trainerTitle() { return this.trainer ? `${this.trainer.cls} ${this.trainer.name}` : 'The foe'; }

  /** Trainer sends the next creature. Returns null when the team is out. */
  nextEnemy() {
    const s = this.sides.enemy;
    const next = s.party.findIndex(c => !isFainted(c));
    if (next < 0) { this.outcome = 'win'; return null; }
    s.index = next;
    s.vol = freshVolatile();
    this.participants = new Set([this.active('player').uid]);
    return [{ t: 'switch', side: 'enemy' }, { t: 'text', text: `${this.trainerTitle()} sent out ${this.active('enemy').species}!` }];
  }

  doItem(side, a, ev) {
    const s = this.sides[side];
    const target = s.party[a.target];
    const item = ITEMS[a.item];
    if (side === 'enemy') {
      this.enemyPotions--;
      ev.push({ t: 'text', text: `${this.trainerTitle()} used a ${item.name}!` });
    } else {
      ev.push({ t: 'text', text: `${this.playerName} used a ${item.name}!` });
    }
    if (item.heal) {
      const heal = Math.min(maxHp(target) - target.hp, item.heal);
      target.hp += heal;
      if (target === this.active(side)) ev.push({ t: 'hp', side, hp: target.hp, max: maxHp(target) });
      ev.push({ t: 'text', text: `${target.species} recovered ${heal} HP.` });
    } else if (item.revive) {
      target.hp = Math.max(1, Math.floor(maxHp(target) * item.revive));
      ev.push({ t: 'text', text: `${target.species} was revived!` });
    }
  }

  doRun(ev) {
    if (this.kind !== 'wild') { ev.push({ t: 'text', text: "You can't run from a trainer battle!" }); return false; }
    const mine = this.effStat('player', 'speed'), theirs = this.effStat('enemy', 'speed');
    const chance = mine >= theirs ? 1 : 0.5 + 0.15 * this.runAttempts;
    this.runAttempts++;
    if (this.rng() < chance) {
      ev.push({ t: 'text', text: 'Got away safely!' });
      this.outcome = 'ran';
      return true;
    }
    ev.push({ t: 'text', text: "Couldn't get away!" });
    return false;
  }

  /** Returns true if the creature was caught (ends the turn). A miss lets the foe attack. */
  doDisc(ev) {
    const foe = this.active('enemy');
    const sp = species(foe.species);
    ev.push({ t: 'text', text: `${this.playerName} threw a Disc!` });
    const chance = catchChance(sp, foe.level, foe.hp, maxHp(foe));
    const caught = sp.catchable && this.rng() < chance;
    ev.push({ t: 'disc', wobbles: catchWobbles(chance, caught, this.rng), caught });
    if (caught) {
      ev.push({ t: 'text', text: `Gotcha! ${foe.species} was caught!` });
      this.outcome = 'caught';
      return true;
    }
    ev.push({ t: 'text', text: ['Oh no! It broke free!', 'Aww! It appeared to be caught!', 'Argh! Almost had it!'][Math.floor(this.rng() * 3)] });
    return false;
  }

  /* ---------- XP ---------- */
  /** XP for the enemy that just fainted, split between participants still standing. */
  xpShares() {
    const foe = this.active('enemy');
    const total = xpGain(species(foe.species), foe.level, this.kind === 'trainer');
    const takers = this.sides.player.party.filter(c => this.participants.has(c.uid) && !isFainted(c));
    if (!takers.length) return [];
    const each = Math.max(1, Math.floor(total / takers.length));
    return takers.map(c => ({ creature: c, amount: each }));
  }
}
