/**
 * The overworld scene: grid movement, collisions, warps, signs, NPCs, trainer
 * line-of-sight, wild encounters, and the facade that scripts call into.
 *
 * Everything is timed in seconds (not frames) so the game runs at the same
 * speed on any refresh rate. Walking speed follows the Pace setting; the wild
 * encounter and heal sequences are a fixed 2 seconds.
 */
import { TILE, VIEW_W, VIEW_H, ENCOUNTER_RATE, ENCOUNTER_GRACE_STEPS, ITEMS, SHOP_STOCK } from './config.js';
import { MAPS, mapTile, isSolid, mapWidth, mapHeight, TILE_GRASS, TILE_LEDGE } from './maps.js';
import {
  G, flag, setFlag, isNightNow, weatherNow, conditionNow,
  giveCreature, healParty, addItem, addCoins, setRespawn, blackout, party, shinyChanceFor, partyAlive, bagCount
} from './state.js';
import { rollEncounter } from './formulas.js';
import { createCreature, createRaidBoss, isFainted } from './creature.js';
import { DB } from './data.js';
import { SCRIPTS } from './scripts.js';
import { getCtx, clear, drawMap, drawCharacter, drawBuildings, nightTint, forestTint, weatherOverlay, panel, text, drawCreatureSprite } from './render.js';
import { Dialog, ListMenu } from './ui.js';
import { pressed, anyHeldDir, consumeEdges } from './input.js';
import { openStartMenu, TeleportMenu, MoveTutorMenu } from './menus.js';
import { pace } from './settings.js';
import { sfx } from './audio.js';

const DIR_DELTA = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const ENCOUNTER_SEC = 2.0;
const HEAL_SEC = 2.0;
const SPOTTED_SEC = 0.9;

export class World {
  constructor(game) {
    this.game = game;
    this.dialog = new Dialog();
    this.menu = null;
    this.time = 0;
    this.busy = false;          // a script or sequence is running
    this.seq = null;            // timed sequence: { kind, t, dur, ... }
    this.fade = 0; this.fadeDir = 0; this.onFade = null;
    this.graceSteps = ENCOUNTER_GRACE_STEPS;
    // A save from an older map layout might put the player inside a wall: send them somewhere safe.
    if (!MAPS[G.save.respawn?.map]) G.save.respawn = { map: 'mossbrook', x: 4, y: 6 };
    let { map, x, y } = G.save;
    if (!MAPS[map] || isSolid(MAPS[map], x, y)) ({ map, x, y } = G.save.respawn);
    this.loadMap(map, x, y, G.save.dir || 'down');
  }

  get map() { return MAPS[this.mapId]; }

  loadMap(id, tx, ty, dir = 'down') {
    this.mapId = id;
    this.tx = tx; this.ty = ty; this.dir = dir;
    this.px = tx * TILE; this.py = ty * TILE;
    this.moving = false; this.stepT = 0; this.stepFrom = [tx, ty]; this.ledgeJump = false;
    G.save.map = id; G.save.x = tx; G.save.y = ty; G.save.dir = dir;
    // Entering any Creature Center makes it the place you wake up after a loss.
    if (MAPS[id].isCenter) setRespawn(id, 4, 4);
  }

  /** Weather and time for battle abilities. Indoors there's no weather. */
  field() {
    const w = weatherNow();
    return { weather: this.map.indoor ? null : (w === 'Sunny' ? 'Clear' : w), night: isNightNow() };
  }

  /** Raid battle against a boss from raids.csv. Once caught it can't be fought again. */
  startRaid(id) {
    const raid = DB.raids.get(id);
    if (!raid) return;
    if (!partyAlive()) { this.say(["Your creatures can't fight! Heal them at the Creature Center first."]); return; }
    this.busy = true;
    sfx('encounter');
    this.seq = {
      kind: 'encounter', t: 0, dur: 2.0,
      done: () => {
        const boss = createRaidBoss(raid);
        this.game.startBattle({ enemies: [boss], kind: 'raid', raid, field: this.field() }, result => {
          if (result === 'caught') {
            setFlag('raid_' + raid.id);
            this.busy = false;
            this.say([`${raid.species} is yours! The crystal's light fades...`]);
            return;
          }
          this.afterBattle(result);
        });
      }
    };
  }

  openMoveTutor(cb) {
    this.busy = true;
    this.menu = new MoveTutorMenu(() => { this.menu = null; this.busy = false; cb && cb(); });
  }

  openTeleport(cb) {
    this.busy = true;
    this.menu = new TeleportMenu(() => { this.menu = null; this.busy = false; cb && cb(); });
  }

  /* ---------------- facade for scripts ---------------- */
  say(pages, cb) { this.busy = true; this.dialog.say(pages, () => { this.busy = false; cb && cb(); }); }
  ask(pages, choices, cb) { this.busy = true; this.dialog.ask(pages, choices, (i, l) => { this.busy = false; cb && cb(i, l); }); }

  /** Plays the 2-second heal (sound + light-up animation), then heals and calls cb. */
  heal(cb) {
    this.busy = true;
    sfx('heal');
    this.seq = {
      kind: 'heal', t: 0, dur: HEAL_SEC, count: Math.max(1, party().length),
      done: () => { healParty(); this.busy = false; cb && cb(); }
    };
  }

  giveStarter(speciesName, level, cb) { const r = giveCreature(speciesName, level); sfx('caught'); cb && cb(r); }

  openShop(cb) {
    this.busy = true;
    this.menu = new ShopMenu(() => { this.menu = null; this.busy = false; cb && cb(); }, this.map.stock || SHOP_STOCK);
  }

  talkTrainer(npc) {
    const t = DB.trainers.get(npc.trainer);
    if (flag('beat_' + npc.trainer)) { this.say(`${t.name}: ${t.after || 'Good battle!'}`); return; }
    this.trainerBattle(npc);
  }

  /* ---------------- update ---------------- */
  update(dt) {
    this.time += dt;
    if (this.fadeDir !== 0) { this.updateFade(dt); return; }
    if (this.seq) { this.updateSeq(dt); return; }
    if (this.dialog.active) { this.dialog.update(dt); return; }
    if (this.menu) { this.menu.update(dt); return; }
    if (this.busy) return;

    if (this.moving) { this.advanceStep(dt); return; }

    if (pressed('start')) { sfx('select'); this.menu = openStartMenu(this, () => { this.menu = null; }); return; }
    if (pressed('a')) { this.interact(); return; }

    const d = anyHeldDir();
    if (d) this.tryMove(d);
    // Walking reads held keys, so drop the queued presses: otherwise the arrow
    // used to walk up to someone moves the cursor of the next question or menu.
    consumeEdges();
  }

  updateSeq(dt) {
    const s = this.seq;
    s.t += dt;
    if (s.t >= s.dur) { this.seq = null; s.done && s.done(); }
  }

  tryMove(d) {
    this.dir = d; G.save.dir = d;
    const [dx, dy] = DIR_DELTA[d];
    const nx = this.tx + dx, ny = this.ty + dy;
    const destTile = mapTile(this.map, nx, ny);
    if (destTile === TILE_LEDGE && d !== 'down') return;

    const exit = this.exitAt(nx, ny, d);
    if (exit) { this.doExit(exit); return; }
    if (this.npcAt(nx, ny) || isSolid(this.map, nx, ny)) return;

    this.stepFrom = [this.tx, this.ty];
    this.tx = nx; this.ty = ny; this.moving = true; this.stepT = 0;
    this.ledgeJump = destTile === TILE_LEDGE;
  }

  advanceStep(dt) {
    const dur = pace().walk * (this.ledgeJump ? 1.4 : 1);
    this.stepT += dt;
    const t = Math.min(1, this.stepT / dur);
    const [fx, fy] = this.stepFrom;
    this.px = (fx + (this.tx - fx) * t) * TILE;
    this.py = (fy + (this.ty - fy) * t) * TILE;
    if (t >= 1) {
      this.moving = false;
      this.px = this.tx * TILE; this.py = this.ty * TILE;
      G.save.x = this.tx; G.save.y = this.ty;
      this.onArrive();
    }
  }

  onArrive() {
    this.ledgeJump = false;
    const warp = (this.map.warps || []).find(w => w.x === this.tx && w.y === this.ty);
    if (warp) { if (this.warpAllowed(warp)) this.doWarp(warp); return; }

    if (this.graceSteps > 0) this.graceSteps--;
    else if (mapTile(this.map, this.tx, this.ty) === TILE_GRASS && this.map.route && Math.random() < ENCOUNTER_RATE) {
      this.wildEncounter();
      return;
    }
    this.checkTrainerSight();
  }

  warpAllowed(warp) {
    if (this.mapId === 'player_house_down' && !flag('talkedToMum') && this.tx === 4 && this.ty === 6) {
      this.say(['Mum: Not so fast! Come and talk to me before you head out.']);
      this.bounceBack();
      return false;
    }
    // Gyms only open once every trainer on the routes before them is beaten.
    const left = (warp.requiresTrainers || []).filter(id => !flag('beat_' + id));
    if (left.length) {
      const names = left.map(id => { const t = DB.trainers.get(id); return t ? `${t.cls} ${t.name}` : id; });
      sfx('bump');
      this.say([
        `The Gym door is locked. A sign reads: "Challengers must first defeat every trainer on ${warp.lockedRoute}."`,
        `Still to beat: ${names.join(', ')}.`
      ]);
      this.bounceBack();
      return false;
    }
    return true;
  }

  doExit(exit) {
    if (this.mapId === 'mossbrook' && exit.to === 'route1' && !flag('hasStarter')) {
      sfx('bump');
      this.say(["Wait! It's dangerous to go into the tall grass without a creature.", '(Go and see Professor Laurel first.)']);
      return;
    }
    if (exit.requires && !flag(exit.requires)) {
      sfx('bump');
      this.say(exit.lockedText || ["You can't go this way yet."]);
      return;
    }
    this.fadeTo(() => { this.loadMap(exit.to, exit.tx, exit.ty, exit.dir); this.graceSteps = ENCOUNTER_GRACE_STEPS; });
  }

  doWarp(warp) {
    sfx('door');
    this.fadeTo(() => { this.loadMap(warp.to, warp.tx, warp.ty, warp.dir || 'down'); this.graceSteps = ENCOUNTER_GRACE_STEPS; });
  }

  bounceBack() {
    const [dx, dy] = DIR_DELTA[this.dir];
    this.tx -= dx; this.ty -= dy;
    this.px = this.tx * TILE; this.py = this.ty * TILE;
    G.save.x = this.tx; G.save.y = this.ty;
  }

  /* ---------------- wild encounters ---------------- */
  wildEncounter() {
    const roll = rollEncounter(this.map.route, conditionNow());
    if (!roll) return;
    // 0.5%, rising to 1% after 50 and 2% after 100 of this species defeated.
    const shiny = Math.random() < shinyChanceFor(roll.species);
    this.busy = true;
    sfx('encounter');
    // Stop on the spot for 2 seconds: "!" over the player, the grass rustles,
    // then the screen flashes and closes in before the battle starts.
    this.seq = {
      kind: 'encounter', t: 0, dur: ENCOUNTER_SEC,
      done: () => {
        const enemy = createCreature(roll.species, roll.level, Math.random, { shiny });
        this.game.startBattle({ enemies: [enemy], kind: 'wild', field: this.field() }, result => this.afterBattle(result));
      }
    };
  }

  afterBattle(result) {
    this.graceSteps = ENCOUNTER_GRACE_STEPS;
    if (result === 'lose') {
      blackout();
      this.loadMap(G.save.map, G.save.x, G.save.y, 'down');
      this.busy = false;
      this.say(['Your creatures were healed. Be careful out there!']);
      return;
    }
    this.busy = false;
  }

  /* ---------------- NPCs and trainers ---------------- */
  /** Gym trainers with `aside` step out of the way once beaten. */
  npcPos(n) {
    if (n.aside && n.trainer && flag('beat_' + n.trainer)) return n.aside;
    return n;
  }
  npcAt(x, y) { return (this.map.npcs || []).find(n => { const p = this.npcPos(n); return p.x === x && p.y === y; }); }

  interact() {
    const [dx, dy] = DIR_DELTA[this.dir];
    const fx = this.tx + dx, fy = this.ty + dy;
    const npc = this.npcAt(fx, fy);
    if (npc) {
      npc.dir = { up: 'down', down: 'up', left: 'right', right: 'left' }[this.dir];
      const fn = SCRIPTS[npc.script];
      if (fn) fn(this, npc);
      return;
    }
    const sign = (this.map.signs || []).find(s => s.x === fx && s.y === fy);
    if (!sign) return;
    if (sign.script && SCRIPTS[sign.script]) SCRIPTS[sign.script](this, sign);
    else this.say(sign.text);
  }

  checkTrainerSight() {
    for (const npc of this.map.npcs || []) {
      if (!npc.trainer || !npc.sight || flag('beat_' + npc.trainer)) continue;
      const [dx, dy] = DIR_DELTA[npc.dir];
      for (let d = 1; d <= npc.sight; d++) {
        const cx = npc.x + dx * d, cy = npc.y + dy * d;
        if (isSolid(this.map, cx, cy) || this.npcAt(cx, cy)) break;
        if (cx === this.tx && cy === this.ty) {
          this.busy = true;
          sfx('spotted');
          this.seq = { kind: 'spotted', t: 0, dur: SPOTTED_SEC, npc, done: () => this.trainerBattle(npc) };
          return;
        }
      }
    }
  }

  trainerBattle(npc) {
    const t = DB.trainers.get(npc.trainer);
    this.say([`${t.cls} ${t.name}: ${t.intro}`], () => {
      this.busy = true;
      const enemies = t.team.map(m => createCreature(m.species, m.level));
      this.game.startBattle({ enemies, kind: 'trainer', trainer: t, field: this.field() }, result => {
        if (result === 'trainer-win') {
          setFlag('beat_' + npc.trainer);
          if (t.badge) {
            setFlag('badge_' + t.badge.toLowerCase());
            if (!G.save.badges.includes(t.badge)) G.save.badges.push(t.badge);
            this.busy = false;
            this.say([`${t.name}: ${t.after}`, `You received the ${t.badge.toUpperCase()} BADGE!`]);
            sfx('caught');
            return;
          }
          this.busy = false;
          this.say([`${t.name}: ${t.after}`]);
          return;
        }
        this.afterBattle(result);
      });
    });
  }

  /* ---------------- helpers ---------------- */
  exitAt(nx, ny, d) {
    for (const ex of this.map.exits || []) {
      if (ex.edge === 'north' && d === 'up' && ny < 0 && ex.x.includes(nx)) return ex;
      if (ex.edge === 'south' && d === 'down' && ny >= mapHeight(this.map) && ex.x.includes(nx)) return ex;
    }
    return null;
  }

  fadeTo(cb) { this.fadeDir = 1; this.onFade = cb; }
  updateFade(dt) {
    this.fade += this.fadeDir * dt * 4;
    if (this.fadeDir === 1 && this.fade >= 1) { this.fade = 1; const cb = this.onFade; this.onFade = null; cb && cb(); this.fadeDir = -1; }
    else if (this.fadeDir === -1 && this.fade <= 0) { this.fade = 0; this.fadeDir = 0; }
  }

  /* ---------------- draw ---------------- */
  draw() {
    const ctx = getCtx();
    const cx = clampCam(Math.round(this.px - VIEW_W / 2 + TILE / 2), mapWidth(this.map) * TILE, VIEW_W);
    const cy = clampCam(Math.round(this.py - VIEW_H / 2 + TILE / 2), mapHeight(this.map) * TILE, VIEW_H);
    this.cam = { cx, cy };

    clear(this.map.indoor ? '#101018' : '#4a7a3a');
    drawMap(this.map, cx, cy, this.time * 60);
    drawBuildings(this.map, cx, cy, !this.map.indoor && isNightNow());
    // A raid boss hovers in its crystal until it's caught.
    if (this.map.raid && !flag('raid_' + this.map.raid)) {
      const raid = DB.raids.get(this.map.raid);
      if (raid) {
        const bob = Math.sin(this.time * 2) * 2;
        drawCreatureSprite(raid.species, 4 * TILE - cx - 4, 1 * TILE - cy - 6 + bob, 56, false, 0.8 + 0.2 * Math.sin(this.time * 3));
      }
    }

    for (const npc of this.map.npcs || []) {
      const p = this.npcPos(npc);
      drawCharacter(p.x * TILE - cx, p.y * TILE - cy, npc.sprite, p === npc ? npc.dir : 'down', 0);
    }

    const walkFrame = this.moving ? (Math.floor((this.stepT / pace().walk) * 2) % 2) : 0;
    const hop = this.ledgeJump ? -Math.sin(Math.PI * Math.min(1, this.stepT / (pace().walk * 1.4))) * 6 : 0;
    const ppx = Math.round(this.px - cx), ppy = Math.round(this.py - cy + hop);
    drawCharacter(ppx, ppy, 'player', this.dir, walkFrame);

    // Tall grass covers the player's feet.
    if (!this.moving && mapTile(this.map, this.tx, this.ty) === TILE_GRASS) {
      ctx.fillStyle = '#2f7d3a';
      for (let i = 0; i < 3; i++) ctx.fillRect(ppx + 2 + i * 5, ppy + 11, 3, 5);
    }

    if (!this.map.indoor) {
      if (this.map.forest) forestTint();
      if (isNightNow()) nightTint(0.4);
      weatherOverlay(weatherNow(), this.time * 60);
    }

    if (this.seq) this.drawSeq(ppx, ppy);

    if (!(this.seq && this.seq.kind === 'encounter')) this.drawHud();
    if (this.menu) this.menu.draw();
    if (this.dialog.active) this.dialog.draw();

    if (this.fade > 0) { ctx.fillStyle = `rgba(0,0,0,${this.fade})`; ctx.fillRect(0, 0, VIEW_W, VIEW_H); }
  }

  drawSeq(ppx, ppy) {
    const ctx = getCtx();
    const s = this.seq;
    if (s.kind === 'encounter') {
      // 0-0.7s: "!" bubble and rustling grass
      if (s.t < 0.9) {
        const bob = Math.sin(s.t * 20) * 1;
        bubble(ppx + 8, ppy - 6 + bob);
        ctx.fillStyle = '#3c9048';
        for (let i = 0; i < 4; i++) {
          const a = s.t * 30 + i * 1.6;
          ctx.fillRect(ppx + 8 + Math.cos(a) * 10, ppy + 12 + Math.sin(a) * 3, 2, 2);
        }
      }
      // 0.7-1.3s: flashes
      if (s.t >= 0.7 && s.t < 1.3) {
        const on = Math.floor((s.t - 0.7) / 0.1) % 2 === 0;
        ctx.fillStyle = on ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      }
      // 1.3-2.0s: black bars close in from top and bottom
      if (s.t >= 1.3) {
        const p = Math.min(1, (s.t - 1.3) / 0.7);
        const bands = 8, bh = VIEW_H / bands;
        ctx.fillStyle = '#000';
        for (let i = 0; i < bands; i++) {
          const w = VIEW_W * p;
          if (i % 2 === 0) ctx.fillRect(0, i * bh, w, bh + 0.5);
          else ctx.fillRect(VIEW_W - w, i * bh, w, bh + 0.5);
        }
      }
    } else if (s.kind === 'spotted') {
      const { cx, cy } = this.cam;
      bubble(s.npc.x * TILE - cx + 8, s.npc.y * TILE - cy - 6 + Math.sin(s.t * 18));
    } else if (s.kind === 'heal') {
      // A soft glow that pulses, with one light per party creature turning on in turn.
      const pulse = 0.25 + 0.2 * Math.sin(s.t * 10);
      ctx.fillStyle = `rgba(255,240,200,${pulse})`;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      const n = s.count, w = n * 18 + 16, x0 = (VIEW_W - w) / 2, y0 = 30;
      panel(x0, y0, w, 40);
      text('Healing...', VIEW_W / 2, y0 + 6, { align: 'center' });
      for (let i = 0; i < n; i++) {
        const lit = s.t > (i + 1) * (s.dur * 0.75 / n);
        const x = x0 + 12 + i * 18, y = y0 + 26;
        ctx.fillStyle = lit ? '#e04848' : '#9a9aa8';
        ctx.beginPath(); ctx.arc(x, y, 5, Math.PI, 0); ctx.fill();
        ctx.fillStyle = lit ? '#fff' : '#c8c8d0';
        ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI); ctx.fill();
        if (lit) { ctx.fillStyle = `rgba(255,255,160,${0.5 + 0.5 * Math.sin(s.t * 14 + i)})`; ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill(); }
      }
    }
  }

  drawHud() {
    const label = this.map.name;
    panel(2, 2, Math.max(60, label.length * 5 + 14), 14);
    text(label, 7, 5, { size: 7 });
  }
}

function clampCam(v, mapPx, viewPx) {
  if (mapPx <= viewPx) return Math.round((mapPx - viewPx) / 2);
  return Math.max(0, Math.min(v, mapPx - viewPx));
}

function bubble(x, y) {
  const ctx = getCtx();
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#2b2b3a'; ctx.lineWidth = 1;
  ctx.fillRect(x - 5, y - 12, 10, 12); ctx.strokeRect(x - 5 + 0.5, y - 12 + 0.5, 9, 11);
  text('!', x, y - 11, { size: 9, color: '#e04848', align: 'center' });
}

/* ---------------- Shop ---------------- */
class ShopMenu {
  constructor(onClose, stock = SHOP_STOCK) { this.onClose = onClose; this.stock = stock.filter(id => ITEMS[id]); this.msgT = 0; this.build(); }
  build() {
    const items = this.stock.map(id => ({ label: `${ITEMS[id].name}  ${ITEMS[id].price}c` }));
    items.push({ label: 'Leave' });
    this.menu = new ListMenu({
      title: `Coins: ${G.save.coins}`, x: 4, y: 20, w: 150, items,
      onPick: i => this.buy(this.stock[i] || null),
      onCancel: () => this.onClose()
    });
  }
  buy(id) {
    if (!id) { this.onClose(); return; }
    const item = ITEMS[id];
    if (G.save.coins < item.price) { this.msg = "You can't afford that!"; this.msgT = 1.5; sfx('bump'); return; }
    addCoins(-item.price); addItem(id, 1);
    this.msg = `Bought a ${item.name}!`; this.msgT = 1.5;
    const keep = this.menu.index; this.build(); this.menu.index = keep;
  }
  update(dt) { if (this.msgT > 0) this.msgT -= dt; this.menu.update(dt); }
  draw() {
    this.menu.draw();
    const id = this.stock[this.menu.index];
    if (this.msgT > 0) { panel(4, VIEW_H - 22, VIEW_W - 8, 18); text(this.msg, 10, VIEW_H - 17); }
    else if (id) { panel(4, VIEW_H - 22, VIEW_W - 8, 18); text(`${ITEMS[id].desc}  (you have ${bagCount(id)})`, 10, VIEW_H - 17, { size: 7 }); }
  }
}
