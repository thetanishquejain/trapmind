/*
 * roasts.js — the Trap Master roasts you every time you die.
 *
 * pick(ctx) chooses one line from what just happened:
 *   - what killed you (cause), how many times that thing has killed you,
 *   - how fast you died after spawning, whether you were close to the door,
 *   - and lines written by the AI for THIS player (setAiPack), mixed in once they arrive.
 * Placeholders: {n} = times this killed you, {t} = seconds alive, {room} = room name.
 */
const Roasts = (() => {
  const BY_CAUSE = {
    floor_drop: [
      "The floor left. You stayed. Tragic.",
      "Gravity: 1. You: 0.",
      "That floor had commitment issues. So do your jumps.",
      "You jumped late. The floor didn't wait.",
    ],
    spikes_pop: [
      "Spikes don't run. You should learn from them.",
      "You sprinted into that like it owed you money.",
      "Pop! That was the sound of your plan.",
      "Slow down. The spikes aren't going anywhere. That's the point.",
    ],
    block_fall: [
      "Stand still, they said. It's safe, they said.",
      "You stopped to think. The block didn't.",
      "Flattened. Very aerodynamic now.",
      "That block waited all day for someone like you.",
    ],
    ceiling_spikes: [
      "Why did you jump there? Genuinely asking.",
      "You jumped. The ceiling jumped back.",
      "Not every gap needs a hop, bunny.",
      "Look up. Too late. Look up next time.",
    ],
    fake_door: [
      "It said EXIT. You believed it. Adorable.",
      "Rule one of my dungeon: never trust a door.",
      "Wrong door, genius.",
      "That door has fooled smarter prisoners. Not many, though.",
    ],
    troll_spring: [
      "Free ride! To the ceiling. As promised.",
      "It literally said free ride. Where did you think it went?",
      "Boing. Splat. Classic combo.",
    ],
    mimic: [
      "A free life? In MY dungeon? Bless you.",
      "You picked up a bomb because it was heart-shaped.",
      "Greed: the number one killer of prisoners.",
    ],
    pit: ["You found the bottom. Congratulations.", "Down is not the exit.", "The pit says thanks for visiting."],
    pit_spikes: ["You missed the spring. The spikes didn't miss you.", "Spring first, then fly. You skipped a step."],
    roof_spikes: ["Reached for the stars. Found spikes.", "Too much bounce."],
    crusher: ["Squished. Like a juice box.", "The machine has rhythm. You don't.", "Timing. Look it up."],
    trap_crusher: ["Almost at the door. Almost.", "You ran under a crusher. In a dungeon. Called Trapmind."],
    saw: ["The saw has one job. It did it.", "You and the saw had a disagreement. The saw won."],
    pendulum: ["Tick. Tock. Splat.", "You walked into a giant swinging blade. On purpose?"],
    laser: ["Laser: on. You: off.", "The red beam was the hint."],
    bullet: ["The Warden says hi. With bullets.", "Jump. Over. The. Bullets."],
    giveup: ["Quitting a life? Bold strategy.", "You gave up. I respect the honesty."],
    trap: ["Ouch.", "Noted.", "Skill issue, probably."],
  };
  const FAST = [                     // died within ~1.5s of spawning
    "{t} seconds. A new personal record.",
    "That was the shortest life in dungeon history.",
    "You didn't even warm up.",
  ];
  const REPEAT = [                   // the same thing killed you 3+ times
    "{n} times. Same trap. Same you.",
    "Death number {n} by the exact same thing. Consistency!",
    "I'm starting to think you like that trap.",
    "{n}. Even the trap is getting bored.",
  ];
  const NEAR_DOOR = [
    "So close. That's my favourite kind of death.",
    "The door could smell you. Then it couldn't.",
    "Almost free. Almost.",
  ];
  const SHIELD = ["Your shield saved you. It won't do it twice.", "Shield gone. Now we're even."];

  let aiPack = [];          // lines the AI wrote for this player in this room
  let lastText = "";

  const pickFrom = (arr) => {
    const options = arr.filter((t) => t !== lastText);
    const list = options.length ? options : arr;
    return list[Math.floor(Math.random() * list.length)];
  };
  const fill = (t, c) => t.replace("{n}", c.count || 1).replace("{t}", (c.alive || 0).toFixed(1)).replace("{room}", c.room || "this room");

  // c = { cause, count, alive, nearDoor, room, deathsInRoom }
  function pick(c) {
    let text, ai = false;
    if (aiPack.length && c.deathsInRoom >= 2 && Math.random() < 0.6) { text = aiPack.shift(); ai = true; }
    else if (c.count >= 3 && Math.random() < 0.7) text = pickFrom(REPEAT);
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
