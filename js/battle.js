/**
 * Headless battle engine. It knows nothing about drawing: every turn returns
 * a list of events ({t:'text'}, {t:'hp'}, {t:'faint'} ...) that the battle UI
 * plays back, and that tools/sim.mjs simply ignores.
 *
 * Rules: plan section 6 (turn order, damage, crits, AI) and 5.4 (move effects).
 */
import { species, moveDef, abilityOf, heldItem } from './data.js';
import { damageOf, effectiveness, catchChance, catchWobbles, xpGain } from './formulas.js';
import { stats, maxHp, isFainted } from './creature.js';
import { CATCH_CAP, STATUS_CONDITIONS, CRIT_CHANCE, CRIT_MULT, STAT_STAGE_MAX, STAT_STAGE_MIN, STRUGGLE, ITEMS, SAME_TYPE_BONUS } from './config.js';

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
  /**
   * `field` is the battle's surroundings for abilities: weather 'Clear' | 'Cloudy'
   * | 'Rain' | null (indoors) and night true/false.
   */
  constructor({ party, enemies, kind = 'wild', trainer = null, rng = Math.random, playerName = 'You', field = null }) {
    this.field = { weather: null, night: false, ...(field || {}) };
    this.firstHitDone = new Set();   // "first time it hits..." abilities, per creature
    this.status = new Map();         // creature uid -> status conditions (kept when switching out)
    this.lastMoveIdx = new Map();    // creature uid -> slot of the move it used last (for Loop)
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
    if (this.kind === 'raid') return `The raid boss ${c.species}`;
    return this.kind === 'wild' ? `The wild ${c.species}` : `The foe's ${c.species}`;
  }
  effStat(side, stat) {
    const c = this.active(side);
    if (stat === 'speed' && this.statusOf(side).Iced) return 1;   // Iced: Speed counts as 1
    let mult = this.sides[side].vol.stages[stat];
    for (const e of this.abilityFx(side, 'stat_boost')) if (e.stat === stat) mult *= 1 + e.value;
    const it = this.held(side, 'stat_boost');
    if (it && it.stats.includes(stat)) mult *= 1 + it.value;
    return Math.max(1, Math.floor(stats(c)[stat] * mult));
  }

  /* ---------- abilities (data/abilities.csv) ---------- */
  ability(side) { const c = this.active(side); return c ? abilityOf(c.species) : null; }
  /** Effects of this kind on the active creature's ability whose weather/time conditions hold now. */
  abilityFx(side, kind) {
    const ab = this.ability(side);
    if (!ab) return [];
    return ab.effects.filter(e => e.kind === kind
      && (!e.weather || e.weather === this.field.weather)
      && (!e.time || e.time === (this.field.night ? 'Night' : 'Day')));
  }
  /** Combined ability multiplier for `side` hitting the other side with `move`. */
  abilityDamageMult(side, move, defenderHpBefore = null) {
    const foeSide = this.other(side);
    const me = this.active(side), foe = this.active(foeSide);
    let m = 1;
    const hp = defenderHpBefore ?? foe.hp;
    const foeShare = hp / maxHp(foe), myShare = me.hp / maxHp(me);
    for (const e of this.abilityFx(side, 'deal')) {
      if (e.moveTypes.length && !e.moveTypes.includes(move.type)) continue;
      if (e.foeMinHp && foeShare < e.foeMinHp - 1e-9) continue;   // e.g. First Strike: foe at full HP
      if (e.minHp && myShare < e.minHp - 1e-9) continue;
      if (myShare > e.maxHp + 1e-9) continue;
      m *= 1 + e.value;
    }
    for (const e of this.abilityFx(foeSide, 'take')) {
      if (e.moveTypes.length && !e.moveTypes.includes(move.type)) continue;
      if (e.attackerTypes.length && !e.attackerTypes.includes(species(me.species).type)) continue;
      if (e.minHp && foeShare < e.minHp - 1e-9) continue;       // e.g. Hard Shell at full HP
      if (foeShare > e.maxHp + 1e-9) continue;                   // e.g. Second Wind at 60% or less
      m *= Math.max(0, 1 - e.value);
    }
    return m;
  }
  abilityText(side) { return `${this.label(side)}'s ${this.ability(side).name}`; }

  /* ---------- held items (data/helditems.csv) ---------- */
  /** The active creature's held item, optionally only if it has this effect. */
  held(side, effect = null) {
    const c = this.active(side);
    const it = c && heldItem(c.held);
    if (!it || (it.type && it.type !== species(c.species).type)) return null;
    return !effect || it.effect === effect ? it : null;
  }
  useUpHeld(side) { const c = this.active(side); if (c && heldItem(c.held)?.consumable) c.held = null; }
  /** Recovery Crystal: heals once HP falls below the trigger. */
  checkHeldHeal(side, ev) {
    const c = this.active(side), it = this.held(side, 'heal_below');
    if (!it || !c || isFainted(c) || c.hp / maxHp(c) >= it.trigger) return;
    const heal = Math.min(maxHp(c) - c.hp, Math.max(1, Math.ceil(maxHp(c) * it.value)));
    c.hp += heal;
    ev.push({ t: 'hp', side, hp: c.hp, max: maxHp(c) });
    ev.push({ t: 'text', text: `${this.label(side)} used its ${it.name} and recovered HP!` });
    this.useUpHeld(side);
  }
  /** Celestial Gem: extra healing on top of a move that heals. */
  heldHealBonus(side) {
    const c = this.active(side), it = this.held(side, 'heal_bonus');
    return it ? Math.ceil(maxHp(c) * it.value) : 0;
  }
  /** Heals the active creature by a share of its max HP because of its ability. */
  abilityHeal(side, pct, ev) {
    const me = this.active(side);
    if (!me || isFainted(me)) return;
    const heal = Math.min(maxHp(me) - me.hp, Math.max(1, Math.ceil(maxHp(me) * pct)));
    if (heal <= 0) return;
    me.hp += heal;
    ev.push({ t: 'hp', side, hp: me.hp, max: maxHp(me) });
    ev.push({ t: 'text', text: `${this.abilityText(side)} restored some HP!` });
  }
  canContinue(side) { return this.sides[side].party.some(c => !isFainted(c)); }

  isMoveBlocked(side, name) {
    const v = this.sides[side].vol;
    return v.blockedMove === name && v.blockedTurn === this.turn;
  }

  /* ---------- status conditions ---------- */
  /** The active creature's statuses: { Iced: {left}, Loop: {index, left}, Lock: true, ... } */
  statusOf(side) {
    const c = this.active(side);
    if (!c) return {};
    if (!this.status.has(c.uid)) this.status.set(c.uid, {});
    return this.status.get(c.uid);
  }
  hasStatus(side, name) { return !!this.statusOf(side)[name]; }

  /** Why a move slot can't be picked right now, or null. */
  blockReason(side, index) {
    const c = this.active(side);
    const m = c.moves[index];
    if (!m) return 'none';
    if (m.pp <= 0) return 'pp';
    if (this.isMoveBlocked(side, m.name)) return 'cooldown';
    const st = this.statusOf(side);
    const def = moveDef(c.species, m.name);
    if (st.Loop && st.Loop.index != null && index !== st.Loop.index) return 'Loop';
    if (st.Disorient && index === 3) return 'Disorient';
    if (st.Lock && def && def.effects.some(e => e.kind === 'buff_self')) return 'Lock';
    if (st.Rust && def && def.effects.some(e => e.kind === 'debuff_target')) return 'Rust';
    return null;
  }

  /** Gives `side`'s active creature a status. `quiet` skips "already has it" messages (chance-based). */
  inflict(side, name, ev, { quiet = false, source = null } = {}) {
    const c = this.active(side);
    if (!c || isFainted(c)) return false;
    const who = this.label(side);
    if (this.abilityFx(side, 'status_immune').length) {
      if (!quiet) ev.push({ t: 'text', text: `${who}'s ${this.ability(side).name} protects it from status conditions!` });
      return false;
    }
    const st = this.statusOf(side);
    if (st[name]) { if (!quiet) ev.push({ t: 'text', text: `${who} already has ${name}!` }); return false; }
    const def = STATUS_CONDITIONS[name];
    if (name === 'Iced') st.Iced = { left: def.turns };
    else if (name === 'Loop') st.Loop = { index: this.lastMoveIdx.get(c.uid) ?? null, left: def.turns };
    else st[name] = true;
    ev.push({ t: 'anim', kind: 'debuff', side });
    ev.push({ t: 'text', text: `${source ? source + ': ' : ''}${who} was given ${name}! ${def.blurb}` });
    // Clarity Coin: cures it straight away, then it's used up.
    const coin = this.held(side, 'cure_status');
    if (coin) {
      delete st[name];
      ev.push({ t: 'text', text: `${who} used its ${coin.name} and was cured of ${name}!` });
      this.useUpHeld(side);
    }
    return true;
  }

  /** Indices of moves the active creature can pick right now. */
  usableMoves(side) {
    const c = this.active(side);
    return c.moves.map((m, i) => i).filter(i => !this.blockReason(side, i));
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
    return base * eff * stab * this.abilityDamageMult(side, move) * move.hits * 0.925 * (move.accuracy / 100);
  }

  chooseEnemyAction() {
    const side = 'enemy';
    const me = this.active(side);
    const foe = this.active('player');
    if (this.isLocked(side)) return { kind: 'auto' };
    const smart = this.kind === 'trainer' || this.kind === 'raid';   // raid bosses fight like trainers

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
        const s = fx(o.move, 'inflict');
        if (s && !this.hasStatus('player', s.status) && !this.abilityFx('player', 'status_immune').length) return { kind: 'move', index: o.i };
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
      else if (a.kind === 'disc') { if (this.doDisc(ev, a.item)) return this.finishTurn(ev); }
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
    // End-of-turn abilities (e.g. Sunbathe, Simmer), only while the battle is still on.
    if (!this.outcome) {
      for (const side of ['player', 'enemy']) {
        const c = this.active(side);
        if (!c || isFainted(c)) continue;
        for (const e of this.abilityFx(side, 'heal_end_turn')) this.abilityHeal(side, e.value, ev);
        for (const e of this.abilityFx(side, 'stat_end_turn')) this.changeStat(side, e.stat, e.value, ev, this.abilityText(side));
      }
      // Iced and Loop wear off after a few turns.
      for (const side of ['player', 'enemy']) {
        const c = this.active(side);
        if (!c || isFainted(c)) continue;
        const st = this.statusOf(side);
        for (const name of ['Iced', 'Loop']) {
          if (!st[name]) continue;
          if (--st[name].left <= 0) { delete st[name]; ev.push({ t: 'text', text: `${this.label(side)}'s ${name} wore off.` }); }
        }
      }
    }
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
    if (this.hasStatus(side, 'Flux') && this.rng() < STATUS_CONDITIONS.Flux.chance) {
      ev.push({ t: 'text', text: `${this.label(side)} is in Flux and can't move!` });
      return;
    }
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
      if (index >= 0 && move !== STRUGGLE) {
        this.lastMoveIdx.set(me.uid, index);
        const loop = this.statusOf(side).Loop;
        if (loop && loop.index == null) loop.index = index;   // given Loop before it had moved
      }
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
    // Hallucination: sometimes the attack lands on the user instead.
    if (this.hasStatus(side, 'Hallucination') && this.rng() < STATUS_CONDITIONS.Hallucination.chance) {
      const myType = species(me.species).type;
      let dmg = damageOf({
        level: me.level, power: move.power, attack: this.effStat(side, 'attack'), defence: this.effStat(side, 'defence'),
        moveType: move.type, userType: myType, defenderType: myType, roll: 0.85 + this.rng() * 0.15
      }) * move.hits;
      dmg = Math.min(dmg, me.hp);
      me.hp -= dmg;
      ev.push({ t: 'text', text: `${this.label(side)} is hallucinating... it attacked itself!` });
      ev.push({ t: 'anim', kind: 'hit', side });
      ev.push({ t: 'hp', side, hp: me.hp, max: maxHp(me) });
      if (isFainted(me)) this.pushFaint(side, ev);
      else this.checkHeldHeal(side, ev);
      if (fx(move, 'recharge')) v.rechargeTurn = this.turn + 1;
      return;
    }
    const defType = species(foe.species).type;
    const eff = effectiveness(move.type, defType);
    const highCrit = fx(move, 'high_crit');
    const critChance = Math.max(highCrit ? highCrit.value : CRIT_CHANCE, ...this.abilityFx(side, 'crit_chance').map(e => e.value));
    const critImmune = this.abilityFx(foeSide, 'crit_immune').length > 0;
    const critBoost = this.abilityFx(side, 'crit_damage');
    const critMult = critBoost.length ? 1 + Math.max(...critBoost.map(e => e.value)) : CRIT_MULT;
    let total = 0, hitsLanded = 0;
    for (let h = 0; h < move.hits && !isFainted(foe); h++) {
      const crit = !critImmune && this.rng() < critChance;
      const roll = 0.85 + this.rng() * 0.15;
      let dmg = damageOf({
        level: me.level, power: move.power,
        attack: this.effStat(side, 'attack'), defence: this.effStat(foeSide, 'defence'),
        moveType: move.type, userType: species(me.species).type, defenderType: defType, crit, roll,
        critMult, extra: this.abilityDamageMult(side, move, foe.hp)
      });
      const guard = this.sides[foeSide].vol.guarded;
      if (guard) dmg = Math.max(1, Math.floor(dmg * (1 - guard)));
      // Sturdy Sigil: a hit from full HP that would knock it out leaves it on 1 HP.
      let sturdy = false;
      if (dmg >= foe.hp && foe.hp === maxHp(foe) && foe.hp > 1 && this.held(foeSide, 'survive_full')) { dmg = foe.hp - 1; sturdy = true; }
      dmg = Math.min(dmg, foe.hp);
      foe.hp -= dmg;
      total += dmg;
      hitsLanded++;
      ev.push({ t: 'anim', kind: 'hit', side: foeSide });
      ev.push({ t: 'hp', side: foeSide, hp: foe.hp, max: maxHp(foe) });
      if (crit) ev.push({ t: 'text', text: 'A critical hit!' });
      if (sturdy) ev.push({ t: 'text', text: `${this.label(foeSide)} hung on with its ${this.held(foeSide).name}!` });
    }
    this.checkHeldHeal(foeSide, ev);
    if (move.hits > 1) ev.push({ t: 'text', text: `Hit ${hitsLanded} time${hitsLanded === 1 ? '' : 's'}!` });
    if (eff > 1) ev.push({ t: 'text', text: "It's super effective!" });
    else if (eff < 1) ev.push({ t: 'text', text: "It's not very effective..." });
    if (this.sides[foeSide].vol.guarded) ev.push({ t: 'text', text: `${this.label(foeSide)} guarded against the hit!` });

    const drain = fx(move, 'drain');
    if (drain && total > 0 && !isFainted(me)) {
      const heal = Math.min(maxHp(me) - me.hp, Math.max(1, Math.ceil(total * drain.value)) + this.heldHealBonus(side));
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
        if (e.kind === 'debuff_target' && this.rng() < e.chance) this.changeStat(foeSide, e.stat, -e.value, ev, null, { byFoe: true });
        if (e.kind === 'inflict' && this.rng() < e.chance) this.inflict(foeSide, e.status, ev, { quiet: true });
      }
      // The target's ability can strike back at the attacker (e.g. Frost Touch).
      if (total > 0 && !isFainted(me)) {
        for (const e of this.abilityFx(foeSide, 'inflict_on_hit')) {
          if (this.rng() < e.chance) this.inflict(side, e.status, ev, { quiet: true, source: this.abilityText(foeSide) });
        }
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
      else this.checkHeldHeal(side, ev);
    }
    if (fx(move, 'recharge')) v.rechargeTurn = this.turn + 1;

    // Abilities that trigger after the user's attack lands.
    if (total > 0 && !isFainted(me)) {
      for (const e of this.abilityFx(side, 'stat_after_first_hit')) {
        if (e.targetTypes.length && !e.targetTypes.includes(defType)) continue;
        if (this.firstHitDone.has(me.uid)) continue;
        this.firstHitDone.add(me.uid);
        this.changeStat(side, e.stat, e.value, ev, this.abilityText(side));
      }
      for (const e of this.abilityFx(side, 'stat_after_attack')) this.changeStat(side, e.stat, e.value, ev, this.abilityText(side));
      for (const e of this.abilityFx(side, 'heal_on_move')) {
        if (!e.moveTypes.length || e.moveTypes.includes(move.type)) this.abilityHeal(side, e.value, ev);
      }
    }
  }

  applyStatusMove(side, move, ev) {
    const foeSide = this.other(side);
    const me = this.active(side);
    let did = false;
    for (const e of move.effects) {
      if (e.kind === 'buff_self') { this.changeStat(side, e.stat, e.value, ev); did = true; }
      else if (e.kind === 'debuff_target') {
        if (this.rng() < e.chance) { this.changeStat(foeSide, e.stat, -e.value, ev, null, { byFoe: true }); did = true; }
      } else if (e.kind === 'guard') {
        this.sides[side].vol.guarded = e.value;
        ev.push({ t: 'text', text: `${this.label(side)} braced itself!` });
        did = true;
      } else if (e.kind === 'heal_self') {
        const heal = Math.min(maxHp(me) - me.hp, Math.ceil(maxHp(me) * e.value) + this.heldHealBonus(side));
        if (heal > 0) {
          me.hp += heal;
          ev.push({ t: 'hp', side, hp: me.hp, max: maxHp(me) });
          ev.push({ t: 'text', text: `${this.label(side)} recovered health!` });
        } else ev.push({ t: 'text', text: `${this.label(side)}'s HP is already full!` });
        did = true;
      } else if (e.kind === 'inflict') {
        if (this.rng() < e.chance) this.inflict(foeSide, e.status, ev);
        else ev.push({ t: 'text', text: 'But it failed!' });
        did = true;
      } else if (e.kind === 'cooldown') did = true;
    }
    if (!did) ev.push({ t: 'text', text: 'But nothing happened!' });
  }

  /** `source` (e.g. "Antheara East's Colony March") names an ability that caused the change. */
  changeStat(side, stat, delta, ev, source = null, { byFoe = false, onFoe = false } = {}) {
    const st = this.sides[side].vol.stages;
    const before = st[stat];
    const next = Math.min(STAT_STAGE_MAX, Math.max(STAT_STAGE_MIN, before * (1 + delta)));
    const who = this.label(side);
    if (Math.abs(next - before) < 1e-9) {
      // An ability quietly does nothing at the cap, rather than repeating the message every attack.
      if (!source) ev.push({ t: 'text', text: `${who}'s ${STAT_LABEL[stat]} won't go any ${delta > 0 ? 'higher' : 'lower'}!` });
      return;
    }
    st[stat] = next;
    ev.push({ t: 'anim', kind: delta > 0 ? 'buff' : 'debuff', side });
    const pct = `(${Math.round(Math.abs(delta) * 100)}%)`;
    const verb = delta > 0 ? 'raised' : 'lowered';
    ev.push({ t: 'text', text: source
      ? (onFoe ? `${source} ${verb} ${who}'s ${STAT_LABEL[stat]}! ${pct}` : `${source} ${verb} its ${STAT_LABEL[stat]}! ${pct}`)
      : `${who}'s ${STAT_LABEL[stat]} ${delta > 0 ? 'rose' : 'fell'}! ${pct}` });
    // Mystic Shield: a drop caused by the opponent is copied back onto the opponent.
    // (The copy isn't marked byFoe, so two Shields can't bounce it back and forth.)
    const shield = delta < 0 && byFoe ? this.held(side, 'mirror_debuff') : null;
    const other = this.other(side), oc = this.active(other);
    if (shield && oc && !isFainted(oc)) this.changeStat(other, stat, delta, ev, `${who}'s ${shield.name}`, { onFoe: true });
  }

  pushFaint(side, ev) {
    ev.push({ t: 'faint', side });
    ev.push({ t: 'text', text: `${this.label(side)} fainted!` });
    const v = this.sides[side].vol;
    v.charging = null;
    // Parting Shot: hits back for a share of the opponent's remaining HP as it faints.
    const otherSide = this.other(side);
    const foe = this.active(otherSide);
    if (foe && !isFainted(foe)) {
      for (const e of this.abilityFx(side, 'faint_damage')) {
        if (isFainted(foe)) break;
        const dmg = Math.min(foe.hp, Math.max(1, Math.round(foe.hp * e.value)));
        foe.hp -= dmg;
        ev.push({ t: 'text', text: `${this.abilityText(side)} hit back!` });
        ev.push({ t: 'anim', kind: 'hit', side: otherSide });
        ev.push({ t: 'hp', side: otherSide, hp: foe.hp, max: maxHp(foe) });
        if (isFainted(foe)) { ev.push({ t: 'faint', side: otherSide }); ev.push({ t: 'text', text: `${this.label(otherSide)} fainted!` }); }
        else this.checkHeldHeal(otherSide, ev);
      }
      // Neutral Gem: as it goes down, it weakens the opponent.
      const gem = this.held(side, 'ko_debuff');
      if (gem && !isFainted(foe)) {
        for (const stat of gem.stats) this.changeStat(otherSide, stat, -gem.value, ev, `${this.label(side)}'s ${gem.name}`, { onFoe: true });
      }
    }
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
    if (this.kind === 'trainer') { ev.push({ t: 'text', text: "You can't run from a trainer battle!" }); return false; }
    if (this.kind === 'raid') {   // leaving a raid always works; the boss waits in its crystal
      ev.push({ t: 'text', text: 'You backed away from the crystal...' });
      this.outcome = 'ran';
      return true;
    }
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
  doDisc(ev, itemId = 'disc') {
    const foe = this.active('enemy');
    const sp = species(foe.species);
    const disc = ITEMS[itemId] || ITEMS.disc;
    ev.push({ t: 'text', text: `${this.playerName} threw ${/^[AEIOU]/i.test(disc.name) ? 'an' : 'a'} ${disc.name}!` });
    // Better Discs multiply the chance, up to the usual cap (or the near-certain odds of a low-level catch).
    const base = catchChance(sp, foe.level, foe.hp, maxHp(foe));
    const chance = Math.max(base, Math.min(CATCH_CAP, base * (disc.catchMult || 1)));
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
    const total = xpGain(species(foe.species), foe.level, this.kind !== 'wild') * (this.kind === 'raid' ? 2 : 1);
    const takers = this.sides.player.party.filter(c => this.participants.has(c.uid) && !isFainted(c));
    if (!takers.length) return [];
    const each = Math.max(1, Math.floor(total / takers.length));
    return takers.map(c => ({ creature: c, amount: each }));
  }
}
