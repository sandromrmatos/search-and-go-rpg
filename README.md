# Search and Go: Elemental Journey (v0.2)

A Red/Blue-style RPG demo built on the Elemental Awakening creatures, stats, type chart and moves from the `search-and-go` project. It runs from waking up at home to beating the second gym. Design doc: [`../search-and-go-rpg-plan.md`](../search-and-go-rpg-plan.md).

## Play it

You need a local web server (ES modules don't load from `file://`). Node is enough:

```
cd search-and-go-rpg
npm run serve          # then open http://localhost:8080
```

Any static server works (e.g. `python -m http.server`). On a phone, add it to the home screen to play full-screen as a PWA.

### Controls
- Move: arrow keys or WASD
- A (confirm / talk): Z or Enter
- B (cancel / back): X or Esc
- Menu: Shift or M
- On touch devices, use the on-screen D-pad and buttons.
- **Options** (title screen or Menu → Options): **Pace** Slow / Normal / Fast changes walking speed, text speed and battle animation speed. **Sound** turns the effects on or off.

### What's in the demo
Mossbrook (home) → Route 1 → Brightwater City → Route 2 → Pebblecrest (Center + Gym 1) → Route 3 → Whispering Forest (Route 4) → Lumenvale City (Center, Shop, 3 houses, Gym 2).

- Talk to Mum, get Babybara and 5 Discs from Prof. Laurel, catch creatures in the grass.
- **Gym 1** - Leader Bram, four Antheara at Lv7 → **Colony Badge**. Route 3 is closed until you have it.
- **Route 3** (Lv6–9): Antheara West, Minkpaw, Ponimetal, rare Chimerasprout, plus stronger Route 1–2 faces. Trainers Dale, Sora, Rhea.
- **Whispering Forest** (Lv8–11): Antheara South, everything else Celestial (Astromelon, Aloebud, Floretta, and an Epic Verdanthorn at 1%, only in rain). Trainers Pip, Nel, Tess.
- **Lumenvale**: the Scholar (type chart, gives a Potion once), the Veteran (move effects, gives 2 Discs once), the Watcher (weather, night and shiny odds).
- **Gym 2** - Stargazer Lio and Gardener Ivy block the way and step aside once beaten; Leader Lyrae (Lunamelon 16, Aloeflora 18, Lizaflora 19, Rosalia 19) → **Starlight Badge**. The guard north of town ends the demo.
- Day/night switches every 60 min of play; weather (Sunny/Cloudy/Rain) re-rolls every 20 min and changes what spawns.
- **Teleport Machine** in every Creature Center: catches made with a full party (6) go here. Withdraw, deposit (heals), swap and release. Your party always keeps one creature that can fight.
- **Creature Log**: filled Disc = you own one now, outlined Disc = caught before, plus how many you've defeated (KO) and your current shiny odds. Wild creatures you've already caught show a Disc next to their name in battle.

**Shinies:** each grass spawn has a 0.5% chance to be shiny, rising to **1% once you've defeated 50** of that species and **2% after 100** (`SHINY_CHANCE` / `SHINY_TIERS` in `js/config.js`). It uses the art from `assets/shiny/` (copied from `search-and-go/shiny`, same filenames) and arrives with a sparkle and chime. Stats, moves and catch odds are identical to the normal form. A caught shiny stays shiny when it evolves, shows a ★ in the party and battle boxes, and is marked in the Creature Log.

## Playing offline
After you've opened the game once while online, it works without a connection. The service worker (`sw.js`) stores the code, the CSV data and every creature image (normal and shiny, read from `data/species.csv`). Online it always fetches fresh files first, so updates appear on a normal refresh. On a phone, *Add to Home Screen* lets you launch it like an app.

## Saving and backups
The game autosaves every 10 seconds while you walk around, after every battle, and whenever the app is put away. Menu → Save writes everything straight away. The save uses the same layered approach as Search and Go (`js/persist.js`):

1. **Save files on your device** (desktop Chrome/Edge, Android Chrome): Options → Backups → *Link a save file*, plus an optional second file. The game writes them in turn, so a write that's cut off can only damage one. They survive clearing browser data.
2. **Browser database** (IndexedDB), with the browser asked not to clear it, plus an hourly snapshot (last 6 kept).
3. **Two alternating copies in localStorage**, a separate store from the database.
4. **A "save exists" marker**: if the save goes missing, the title screen offers to restore the newest backup instead of starting fresh.
5. **Download / import a `.json` backup** (Options → Backups), which works in every browser including iPhone Safari.

A new game with no creatures can never overwrite a save that has progress, unless you confirm "Start a new game" or restore a backup on purpose. *Restore an older copy* lists every copy it can find (files, browser copies, snapshots) with its date, creatures, badges and play time.

## Editing the game data

All creatures, moves, spawns and trainers live in editable CSVs in `data/`. Change one, refresh the page, and the game updates - there's no build step. Saved creatures re-read their move power/PP/effects from the CSV on load, so tweaks apply to existing saves too.

- **`data/species.csv`** - base stats, type, rarity, evolution target + level, growth curve, whether it's catchable, image file.
- **`data/learnsets.csv`** - one row per move per family. Columns: `Family, Level, Move, Learned By, Type, Power, Hits, Accuracy, PP, Priority, Effect 1 (+Stat/Value/Chance), Effect 2 (...), Min Level, Source, Notes`.
  - `Learned By` is `All` or a `|`-separated list of species (e.g. `Reddybara`) for stage-locked moves.
  - `Type` is one of Neutral/Mystic/Wind/Celestial/Mechanic, or `Status` for a typeless power-0 move. The move's type drives effectiveness.
  - Effects (per cell): `Buff Self`, `Debuff Target`, `Self Debuff` (need a Stat: Attack/Defence/Speed and a Value like `25%`), `Recoil`/`Drain`/`High Crit` (Value), `Cooldown`, `Recharge`, `Charge`, `Guard`, `Heal Self`.
  - Caps by the level a move is learned at (checked by `npm run validate`): buffs/debuffs 25% (Lv1–20) / 40% (Lv21–40) / 50% (Lv41+); Drain 30% / 40% / 50%.
- **`data/abilities.csv`** - one ability per family (several rows with the same `Ability` name combine). Columns:
  - `Effect`: `Deal Damage`, `Take Damage` (Value = how much less), `Stat Boost` (passive), `Stat After Attack`, `Stat After First Hit`, `Heal End Of Turn`, `Heal On Move`, `Crit Chance`, `Crit Immune`, `Crit Damage` (Value = the crit bonus, normally 25%).
  - Conditions (leave blank for "always"): `Move Type`, `Attacker Type` (the attacking creature's type, `|`-separated), `Target Type`, `Stat`, `Weather` (Clear, Cloudy, Rain - indoor battles have none), `Time` (Day, Night), `Min HP` (e.g. `50%`).
  - `Description`: the text shown in the game; `{value}` is replaced by the Value, so editing a number updates the text too.
  - More effects: `Inflict On Hit` (`Status` + `Chance`), `Status Immune`, `Faint Damage` (Value = share of the foe's remaining HP), `Stat End Of Turn`. Extra conditions: `Foe Min HP` (e.g. `100%` = foe at full HP) and `Max HP` (e.g. `60%` = at 60% of its HP or less). `{chance}` in the Description shows the Chance.
- **`data/helditems.csv`** - held items: `Consumable` (Yes = used up), `Type` (only that type can hold it), `Effect` (`Heal Below HP`, `Cure Status`, `Survive At Full HP`, `Stat Boost`, `KO Debuff`, `Mirror Debuff`, `Heal Bonus`), `Value`, `Stat`, `Trigger HP`, `Image` (in `assets/items`), `Description` (`{value}`/`{trigger}` fill in the numbers). Drop odds are `HELD_DROP` in `js/config.js`: after 50 wild defeats of a species, 2% permanent / 10% consumable per defeat. Give items from the Bag; take them back from Creatures.
- **`data/raids.csv`** - raid bosses: `Species`, `Level`, `HP Multiplier`, `Catch Chance` (per Disc, once it's knocked out), `Moves` (`|`-separated, from its learnset), `Place`, `Intro`.
- **Status conditions** (`STATUS_CONDITIONS` in `js/config.js`): Hallucination, Lock, Rust, Flux, Loop, Iced, Disorient - the same set as Search and Go. Give a move one with `Effect = Inflict`, the status name in the `Stat` column and an optional `Chance`.
- **`data/encounters.csv`** - per route, per species: `Level Odds` (e.g. `2:35|3:40|4:25`) and a spawn weight for each of the six time×weather columns.
- **`data/trainers.csv`** - `Team` as `Species:Level|...`, `Items` as `potion:1`, reward, the before/after lines, and `Badge` (the badge a gym leader gives).

### Checks
```
npm run validate     # learnset rules: 40-60% own type, buff caps, Min Lv, no dead moves
npm run checkmaps    # map geometry: widths, buildings, warps, every door/exit/sign/NPC reachable, and a grass-free path through every route
npm run sim [runs]   # headless balance: spawn rates, catch odds, trainer/gym win rates
```
`validate` and `checkmaps` also run in the browser at load; problems are logged to the console.

## How it's built
Vanilla JS ES modules, Canvas 2D at 240×160 scaled up, no framework or dependencies. `js/` holds the engine (data loading, formulas, battle), the overworld, the battle UI, menus and the shell. Creature battle sprites are the `search-and-go` images (the player's side is mirrored).

### Deviations from the plan
- **Maps** are authored as ASCII grids in `js/maps.js` instead of Tiled JSON - far easier to hand-edit for a demo. `map.js`-style loading could read Tiled later.
- **Overworld art** is simple drawn tiles/characters (no external tileset yet), as agreed.
- Everything else follows `../search-and-go-rpg-plan.md`, including the same-type ×1.2 bonus and the three "no dead move" rules you approved.
