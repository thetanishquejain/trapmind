/*
 * roasts.js — the Trap Master roasts you, brutally, every time you die.
 *
 * pick(ctx) chooses one line from what just happened:
 *   - what killed you (cause) and how many times that thing has killed you,
 *   - how fast you died after spawning, whether you were close to the door,
 *   - how many times you've died in this room and in the whole run (it gets meaner as that climbs),
 *   - and lines the AI wrote about THIS death (setAiPack), used first when they arrive.
 * Placeholders: {n} = times this killed you, {t} = seconds alive, {room} = room name,
 *               {d} = deaths this run, {r} = deaths in this room.
 * Rules for every line: brutal and funny about how you PLAY. Never about looks, identity or real people.
 */
const Roasts = (() => {
  const BY_CAUSE = {
    floor_drop: [
      "The floor literally shook first. You thought it was applause?",
      "Bro stood on a shaking floor like it was a massage chair.",
      "The floor left you. Honestly, understandable.",
      "Jump EARLY. Two words. You flopped both.",
      "That floor gave you a warning. You gave it a body.",
    ],
    trapdoor: [
      "You sprinted onto a trapdoor like it owed you money.",
      "Trapdoor. Oldest trick in the book. You clearly don't read.",
      "Full speed into the unknown. A true explorer of being wrong.",
      "The floor opened and you just went 'ok' and fell.",
      "You fell for a hole. A HOLE. Cavemen avoided those.",
    ],
    crumble: [
      "You stopped on crumbling stone. Waiting for a bus?",
      "Standing still in a trap dungeon. Galaxy brain move.",
      "The floor held you longer than your attention span does.",
      "Rule one: keep moving. You failed rule one.",
    ],
    spikes_pop: [
      "Those spikes popped up a full second early. A SECOND, bro.",
      "Your reaction time is buffering. Still buffering.",
      "You ran into spikes like they sent you a friend request.",
      "The spikes didn't even try. You did all the work.",
      "Speedrunning the death screen, are we?",
    ],
    block_fall: [
      "A giant block shook above your head and you stayed for the show.",
      "Flattened. Finally you match your skill level: flat.",
      "You stood under a shaking rock. Darwin is taking notes.",
      "Pancake mode unlocked.",
    ],
    ceiling_spikes: [
      "Why. Did. You. Jump. There was NOTHING to jump over.",
      "Jumping on flat ground into ceiling spikes. Explain yourself.",
      "Bunny-hopping into knives. Main character syndrome.",
      "The ceiling has spikes. You have a jump button. Terrible combo.",
    ],
    fake_door: [
      "It said EXIT so you believed it. Do you also click 'free iPhone' ads?",
      "Wrong door. Wrong choice. Wrong player.",
      "You trusted a door. In MY dungeon. Adorable.",
      "The real exit watched that and cringed.",
    ],
    troll_spring: [
      "It literally said FREE RIDE. Nothing is free. Ask your parents.",
      "Boing, splat. Two sound effects, one genius.",
      "You launched yourself into the roof. Self-delivery.",
    ],
    mimic: [
      "A free life? HERE? You picked up a bomb because it looked cute.",
      "Greed killed you. It was heart-shaped. Poetic.",
      "You hugged a bomb. That's the whole sentence.",
    ],
    pit: [
      "You found the bottom. Of the pit and of the leaderboard.",
      "Down is not the exit. Down is never the exit.",
      "Gravity is undefeated. You made sure of it.",
    ],
    pit_spikes: ["You missed a giant, obvious spring. Glasses exist.", "Spring first, THEN fly. You skipped to the dying part."],
    roof_spikes: ["Too much bounce, too little brain.", "Reached for the stars, hit the spikes. Motivational."],
    crusher: [
      "The crusher has a rhythm. You have the rhythm of a falling fridge.",
      "Squished like a juice box. A sad, warm juice box.",
      "It slams every 2 seconds. You had 2 whole seconds.",
    ],
    fake_portal: [
      "The portal said EXIT. You believed a portal. In my dungeon.",
      "Teleported straight onto spikes. Express delivery.",
      "You picked the portal with the sign. Of course you did.",
    ],
    icicle: [
      "You walked under a giant icicle. In a dungeon. Why.",
      "Death from above. You never once looked up, did you.",
      "Bonked by a frozen toothpick. Legendary.",
      "The ceiling dropped one spike. One. Bullseye.",
    ],
    spike_wall: [
      "A wall chased you. A WALL. And it won the race.",
      "You got outrun by architecture.",
      "The spike wall moves at walking speed. You stopped to think. Fatal.",
      "Running away is the only skill this room tests. You failed it.",
    ],
    lava: [
      "The floor is lava. You literally lost the children's game.",
      "Lava rises slowly. You climbed slower. Impressive.",
      "Medium rare. Next time try well done.",
      "You had a whole room to climb. You chose to sightsee.",
    ],
    fake_floor: [
      "You stood on a drawing of a floor. Art critic, are we?",
      "That floor was fake. Like your confidence.",
      "Trust issues incoming. Good. You need them here.",
      "Looked solid. Wasn't. Story of your run.",
    ],
    arrow: [
      "An arrow. From a wall. At ankle height. You had one job: jump.",
      "You took an arrow to the knee. Retire, adventurer.",
      "The wall shot you. The WALL. It doesn't even have arms.",
      "There was a little hole in the wall. Holes do things here, bro.",
    ],
    invisible_block: [
      "BONK. You headbutted the air and the air won.",
      "Invisible block. You couldn't see it. I could. I laughed.",
      "You jumped into nothing and nothing hit back.",
      "Head, meet block. Block, meet the pit. Pit, meet you.",
    ],
    door_spikes: [
      "The door was RIGHT THERE. So were my spikes. Surprise!",
      "You walked up to the exit like a hero. Died like a tourist.",
      "Spikes at the door. I'm sorry. No I'm not.",
      "So close you could smell freedom. It smelled like spikes.",
    ],
    trap_crusher: ["So close to the door. My favourite way to watch you lose.", "Crushed next to the exit. Imagine losing like that. Oh wait, you did."],
    saw: ["You vs a spinning blade. Spoiler: blade won.", "The saw moves in a straight line. You couldn't predict a STRAIGHT LINE."],
    pendulum: ["A giant blade swinging. VISIBLY. And you strolled into it.", "Tick tock, you got chopped."],
    laser: ["The laser blinked to warn you. You blinked back and died.", "Red beam means death. That's kindergarten stuff."],
    bullet: ["The bullets are SLOW. You were slower.", "You could have jumped. You caught it with your face instead."],
    giveup: ["Rage quit a life? I'll count it. Happily.", "You gave up. Finally, something you're good at."],
    trap: ["Dead again. Shocking absolutely nobody.", "That one's a skill issue. Yours.", "Noted. Mocked. Screenshotted."],
  };
  const FAST = [                     // died within ~1.5s of spawning
    "{t} seconds. Your life was shorter than a YouTube ad.",
    "Respawned and died before the music changed.",
    "{t} seconds. I've seen loading bars with more stamina.",
    "Bro spawned just to die. Efficient, I guess.",
  ];
  const REPEAT = [                   // the same thing killed you 3+ times
    "{n} times. Same trap. Same you. Einstein had a word for this.",
    "Death {n} by the exact same thing. Is your memory on airplane mode?",
    "{n} deaths to one trap. It's not a trap anymore, it's your landlord.",
    "{n}. Even the trap feels bad now. I don't.",
  ];
  const NEAR_DOOR = [
    "You could touch the door. You touched death instead.",
    "SO close. I live for the 'so close' ones.",
    "The door was RIGHT THERE. Not that it would have helped.",
  ];
  const ESCALATE = [                 // 5+ deaths in this room
    "{r} deaths in {room}. I'm naming a pit after you.",
    "Death number {d}. Should I call your mom?",
    "{r} tries. I move the traps every time and you STILL walk into them.",
    "At this point the traps should pay you rent.",
    "{d} deaths. Want a tutorial? With crayons?",
    "Your death count is higher than your attendance.",
  ];
  const SHIELD = ["Your shield saved you. Enjoy your last free pass.", "Shield gone. Now it's just you. Scary. For you."];

  let aiPack = [];          // lines the AI wrote about this player's latest deaths
  let lastText = "";

  const pickFrom = (arr) => {
    const options = arr.filter((t) => t !== lastText);
    const list = options.length ? options : arr;
    return list[Math.floor(Math.random() * list.length)];
  };
  const fill = (t, c) => t
    .split("{n}").join(c.count || 1)
    .split("{t}").join((c.alive || 0).toFixed(1))
    .split("{room}").join(c.room || "this room")
    .split("{d}").join(c.total || c.deathsInRoom || 1)
    .split("{r}").join(c.deathsInRoom || 1);

  // c = { cause, count, alive, nearDoor, room, deathsInRoom, total }
  function pick(c) {
    let text, ai = false;
    if (aiPack.length && Math.random() < 0.75) { text = aiPack.shift(); ai = true; }
    else if (c.count >= 3 && Math.random() < 0.6) text = pickFrom(REPEAT);
    else if (c.deathsInRoom >= 5 && Math.random() < 0.45) text = pickFrom(ESCALATE);
    else if (c.alive < 1.5 && c.cause !== "giveup" && Math.random() < 0.6) text = pickFrom(FAST);
    else if (c.nearDoor && Math.random() < 0.6) text = pickFrom(NEAR_DOOR);
    else text = pickFrom(BY_CAUSE[c.cause] || BY_CAUSE.trap);
    lastText = text;
    return { text: fill(text, c), ai };
  }

  const shieldLine = () => pickFrom(SHIELD);
  function setAiPack(lines) { aiPack = (lines || []).filter((l) => typeof l === "string" && l.trim()).slice(0, 8); }
  function clearAiPack() { aiPack = []; }

  return { pick, shieldLine, setAiPack, clearAiPack, BY_CAUSE };
})();
if (typeof module === "object" && module.exports) module.exports = Roasts;
