/**
 * NPC and story scripts. Each is `fn(w, npc)` where `w` is the world facade
 * (say/ask/heal/openShop/battleTrainer/giveStarter) and `npc` is the data from
 * the map. Scripts drive the story gating described in the plan (section 3).
 */
import { G, flag, setFlag, addItem, bagCount } from './state.js';
import { START_DISCS } from './config.js';

export const SCRIPTS = {
  mum(w) {
    if (!flag('hasStarter')) {
      setFlag('talkedToMum');
      w.say([
        "Mum: Good morning, sleepyhead! Today's the big day.",
        "Mum: Professor Laurel next door has been waiting for you. She has a creature just for you!",
        "Mum: Off you go. Don't keep her waiting."
      ]);
    } else {
      w.say(["Mum: Look at you, a real adventurer! You and your creatures should rest a moment."],
        () => w.heal(() => w.say(['Mum: There! Your creatures are full of energy again. Take care out there!'])));
    }
  },

  prof(w) {
    if (flag('hasStarter')) {
      w.say(["Prof. Laurel: How is Babybara settling in? Remember: weaken wild creatures before you throw a Disc."]);
      return;
    }
    if (!flag('talkedToMum')) {
      w.say(["Prof. Laurel: Oh! You're here. Didn't your Mum want a word first? Go on, she's waiting.",
        "Prof. Laurel: ...Actually, you're here now. Let me set you up."]);
    }
    w.ask(
      ["Prof. Laurel: Every journey needs a partner.",
        "Prof. Laurel: This little one is a Babybara. Bred here in the lab - you won't find it in the wild.",
        "Prof. Laurel: Will you take good care of it?"],
      ['Yes!', 'Not yet'],
      (i) => {
        if (i === 1) { w.say(["Prof. Laurel: No rush. It'll be here."]); return; }
        setFlag('hasStarter');
        w.giveStarter('Babybara', 5, () => {
          addItem('disc', START_DISCS);
          w.say([
            `Prof. Laurel: Wonderful! Babybara is level 5.`,
            `Prof. Laurel: Take these ${START_DISCS} Discs too. Throw one at a weakened wild creature to catch it.`,
            "Prof. Laurel: A catch is never certain - the lower its health and level, the better your odds.",
            "Prof. Laurel: Now go and fill out that Creature Log. Adventure awaits!"
          ]);
        });
      });
  },

  gate(w) {
    if (flag('hasStarter')) {
      w.say(["Route 1 is just north. Mind the tall grass!"]);
    } else {
      w.say(["Hold on! You can't go into the tall grass without a creature of your own.",
        "Go and see Professor Laurel first - her lab is the building on the right."]);
    }
  },

  villager1(w) { w.say(["The Creature Center in the next city heals your team for free. A lifesaver!"]); },
  route1hint(w) { w.say(["Hiker: Different creatures come out at different times and in different weather. Keep an eye on the sky!"]); },
  bw_discs(w) { w.say(["You can buy more Discs at the shop - the building with the blue sign.", "I always keep a few Potions on me too."]); },
  bw_weather(w) { w.say(["Fisher: When it rains, you'll see creatures you'd never spot on a sunny day."]); },
  bw_night(w) { w.say(["Elder: Play long enough and day turns to night. Some creatures only stir after dark."]); },

  heal(w) {
    w.ask(["Nurse: Welcome! Shall I heal your creatures?"], ['Yes', 'No'], (i) => {
      if (i === 1) { w.say(["Nurse: Come back any time!"]); return; }
      w.say(["Nurse: OK, I'll take your creatures for a moment."],
        () => w.heal(() => w.say(["Nurse: Thank you for waiting. Your creatures are fighting fit!", 'Nurse: We hope to see you again!'])));
    });
  },

  shop(w) { w.openShop(); },

  teleport(w) {
    w.say(['It\'s a Teleport Machine. Creatures caught with a full party are kept here.'], () => w.openTeleport());
  },

  gate1(w) {
    if (flag('badge_colony')) w.say(["Guard: That's the Colony Badge! Route 3 is open. The hills get tougher from here."]);
    else w.say(['Guard: Route 3 is only open to trainers with the COLONY BADGE.', "Guard: Leader Bram's Gym is the big building on the left."]);
  },

  gate2(w) {
    if (flag('badge_starlight')) {
      w.say(['Guard: The Starlight Badge! Impressive.', "Guard: Sorry - the road north is still being built. That's the end of the demo. Thanks for playing!"]);
    } else {
      w.say(['Guard: Only trainers with the STARLIGHT BADGE may continue north.', "Guard: Leader Lyrae's Gym is in the middle of town."]);
    }
  },

  route3hint(w) {
    w.say(['Walker: The hills are where the Antheara colony\'s west scout lives.',
      'Walker: If you\'re lucky you might spot a Chimerasprout. They\'re rare - have Discs ready!']);
  },

  route4hint(w) {
    w.say(['Apprentice: Almost everything in Whispering Forest is Celestial. Wind moves hit them hard.',
      'Apprentice: They say a Verdanthorn only comes out when it rains...']);
  },

  lv_town1(w) {
    w.say(['Every Creature Center has a Teleport Machine in the corner.',
      'Catch a creature when your party is full and it goes there. You can swap them in any time.']);
  },

  lv_types(w) {
    const pages = [
      'Scholar: Let me teach you the type chart.',
      'Scholar: Mystic beats Wind. Wind beats Celestial. Celestial beats Mystic. Mechanic beats Neutral.',
      'Scholar: A super effective hit does 40% more damage. A resisted one does 30% less.',
      'Scholar: Neutral creatures shrug off Mystic and Celestial moves. Mechanic creatures shrug off Wind moves.',
      'Scholar: And Mechanic moves barely scratch Wind, Mystic or Celestial creatures.',
      "Scholar: Remember - it's the MOVE's type that counts, not the creature's."
    ];
    if (flag('gift_potion')) { w.say(pages); return; }
    w.say(pages, () => {
      setFlag('gift_potion'); addItem('potion', 1);
      w.say(['Scholar: Oh, and I found this on Route 4. You should have it.', 'You received a Potion!']);
    });
  },

  lv_moves(w) {
    const pages = [
      "Veteran: A move that matches its user's type hits 20% harder. Use that!",
      "Veteran: Strong moves usually have a catch. Recoil hurts the user, and Cooldown means you can't pick it next turn.",
      'Veteran: Recharge moves skip your whole next turn. Charge moves take a turn to wind up.',
      'Veteran: Priority moves always go first. Drain moves heal you by part of the damage.',
      'Veteran: Buffs stack, but a stat can only go so high - and switching out resets them.'
    ];
    if (flag('gift_discs')) { w.say(pages); return; }
    w.say(pages, () => {
      setFlag('gift_discs'); addItem('disc', 2);
      w.say(["Veteran: Here, I've got spare Discs. Take two!", 'You received 2 Discs!']);
    });
  },

  lv_spawns(w) {
    w.say([
      'Watcher: Day turns to night every hour you play, and the weather changes every 20 minutes.',
      'Watcher: Some creatures only come out at night, and some only in the rain.',
      'Watcher: The Creature Log shows what you own, what you have caught and how many of each you have defeated.',
      'Watcher: And a secret: defeat 50 of one creature and you are twice as likely to meet a shiny one. After 100, the odds double again!'
    ]);
  },

  // Trainers are handled by the world (line of sight + the 'trainer' script on talk).
  trainer(w, npc) { w.talkTrainer(npc); }
};
