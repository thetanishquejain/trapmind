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
 * Rules for every line: brutal about how you PLAY. Never about looks, identity, family or real people.
 */
const Roasts = (() => {
  const BY_CAUSE = {
    floor_drop: [
      "The floor shook for you. Literally shook. You stood there like a lamp.",
      "You watched the floor leave and thought 'I'll go with it'. Bold.",
      "The floor gave you a warning. You gave it a body.",
      "Jump EARLY. It's two words. You've failed both.",
    ],
    trapdoor: [
      "You sprinted onto a trapdoor like it was a red carpet.",
      "Trapdoor. The oldest trick in the book. You haven't read the book.",
      "Running full speed into the unknown. Inspiring. Fatal, but inspiring.",
      "The floor opened and you just... accepted it.",
    ],
    crumble: [
      "You stopped on crumbling stone. To think? About what?",
      "The floor held you for half a second. More patience than I have.",
      "Standing still in a trap dungeon. Galaxy-brain strategy.",
      "Keep moving. That was the whole puzzle. You failed the whole puzzle.",
    ],
    spikes_pop: [
      "You ran into spikes at full speed. The spikes didn't even move much.",
      "Those spikes popped up a full second before you arrived. A SECOND.",
      "Sprinting into spikes. Your ancestors survived for this?",
      "You have the reaction time of a loading screen.",
    ],
    block_fall: [
      "A giant block shook above your head and you stayed to watch.",
      "Flattened. You're finally the shape of your skill level.",
      "That block waited patiently. Like you do. That's the problem.",
      "You stood under a shaking rock. Natural selection called; it's busy.",
    ],
    ceiling_spikes: [
      "Why. Did. You. Jump. There was nothing to jump over.",
      "You jumped on flat ground into ceiling spikes. Explain yourself.",
      "Bunny-hopping into a ceiling of knives. Peak prisoner behaviour.",
      "The ceiling has spikes. You have a jump button. Bad combo.",
    ],
    fake_door: [
      "It said EXIT. You believed a sign. In MY dungeon.",
      "Wrong door. Wrong choice. Wrong prisoner.",
      "You trusted a door. I've never been prouder of a door.",
      "The real exit watched you do that. It's embarrassed for you.",
    ],
    troll_spring: [
      "It literally said FREE RIDE. Nothing here is free. Nothing.",
      "Boing, splat. You fell for a spring. Twice the humiliation, one death.",
      "You launched yourself into the roof spikes. Self-service death.",
    ],
    mimic: [
      "A free life? Here? You picked up a bomb because it looked friendly.",
      "Greed killed you. It was shaped like a heart. Poetic.",
      "You hugged a bomb. That's the whole sentence.",
    ],
    pit: [
      "You found the bottom. It was always going to be you.",
      "Down is not the exit. Down is never the exit.",
      "Gravity is undefeated. You're making sure of it.",
    ],
    pit_spikes: ["You missed a spring. A big, obvious spring.", "Spring first, THEN fly. You skipped to the dying part."],
    roof_spikes: ["Too much bounce, too little brain.", "You reached for the stars and found the roof."],
    crusher: [
      "The crusher has a rhythm. You have the rhythm of a dropped tray.",
      "Squished like a juice box. A sad, slow juice box.",
      "Every 2 seconds it slams. Every 2 seconds you could've moved.",
    ],
    trap_crusher: ["So close to the door. That's my favourite way to watch you lose.", "You ran under a crusher next to the exit. Of course you did."],
    saw: ["You and a spinning blade had a disagreement. Guess who won.", "The saw moves in a straight line. You couldn't predict a straight line."],
    pendulum: ["A giant swinging blade. Swinging. Visibly. And you walked into it.", "Tick, tock, you're toast."],
    laser: ["The laser blinked to warn you. You blinked back and died.", "Red beam means death. Kindergarten-level stuff."],
    bullet: ["The Warden shot you. Slow bullets. Very slow. Still hit.", "You could have jumped. You chose to catch it with your face."],
    giveup: ["Rage quit a life? I'll count it. Gladly.", "You gave up. Finally, something you're good at."],
    trap: ["Dead again. Shocking absolutely nobody.", "That one's a skill issue. Yours.", "Noted. Mocked. Filed."],
  };
  const FAST = [                     // died within ~1.5s of spawning
    "{t} seconds. You were alive for {t} seconds.",
    "Respawned and died before the music changed.",
    "That life was shorter than this sentence.",
    "{t} seconds. I've seen loading bars with more stamina.",
  ];
  const REPEAT = [                   // the same thing killed you 3+ times
    "{n} times. Same trap. Same you. Same result.",
    "Death {n} by the exact same thing. Do you have memory?",
    "{n} deaths to one trap. It's not a trap anymore, it's your home.",
    "{n}. Even the trap is embarrassed for you now.",
  ];
  const NEAR_DOOR = [
    "You could touch the door. You touched death instead.",
    "So close. I live for the 'so close' ones.",
    "The door was RIGHT THERE. Not that it helped.",
  ];
  const ESCALATE = [                 // 5+ deaths in this room
    "{r} deaths in {room}. I'm naming a pit after you.",
    "Death {d} of the run. I've stopped counting. No I haven't. {d}.",
    "{r} tries. I move the traps every time and you still walk into them.",
    "At this point the traps should be paying you rent.",
    "{d} deaths. Do you want me to build you a tutorial?",
  ];
  const SHIELD = ["Your shield saved you. Enjoy your last free pass.", "Shield gone. Now it's just you. Terrifying, for you."];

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
