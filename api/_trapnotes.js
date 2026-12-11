/*
 * _trapnotes.js — the Trap Master's "library" and the retrieval step of RAG.
 *
 * RAG = Retrieval-Augmented Generation:
 *   1. Retrieve: turn the player's telemetry into tags (their habits, what killed them, the room,
 *      whether mercy is needed).
 *   2. Score every note by how many tags it shares, keep the top 5.
 *   3. Augment: those notes go into Gemini's prompt, so its trap plan, taunts and roasts are
 *      grounded in real facts about the traps, the room and this player, not made up.
 *
 * Retrieval is tag matching: simple, fast, free, and easy to explain and debug.
 * (Files starting with "_" inside /api are not exposed as endpoints by Vercel.)
 */

const NOTES = [
  // --- slot traps: what each does and which habit it punishes
  { id: "spikes_pop", title: "Pop-up spikes", tags: ["spikes_pop", "rusher"],
    text: "Spikes hide flush with the floor and pop up a split second before a running player arrives. They punish players who sprint without looking. Beaten by slowing down and jumping over them.",
    line: "Running is a choice. So are spikes." },
  { id: "floor_drop", title: "Falling floor", tags: ["floor_drop", "jumps_late"],
    text: "The floor piece shakes and drops when the player gets close, leaving a pit. It punishes players who jump at the very last moment, because the edge is already gone. Beaten by jumping early.",
    line: "The floor got tired of waiting for you." },
  { id: "block_fall", title: "Falling block", tags: ["block_fall", "hesitant"],
    text: "A stone block hangs over the slot and drops on anyone who lingers on it. It punishes players who stop to study a trap. Beaten by crossing quickly.",
    line: "Standing still is just lying down slowly." },
  { id: "ceiling_spikes", title: "Ceiling spikes", tags: ["ceiling_spikes", "jump_spammer"],
    text: "Spikes drop from above only when the player jumps inside the slot. Walking through is safe. They punish players who jump at everything.",
    line: "Every jump is a question. The ceiling answers." },
  { id: "trapdoor", title: "Trapdoor", tags: ["trapdoor", "rusher"],
    text: "The floor opens the instant the player is over it, with no warning. Only a jump clears it. It punishes players who sprint along the floor without looking.",
    line: "You ran onto my trapdoor like it was a welcome mat." },
  { id: "crumble", title: "Crumbling floor", tags: ["crumble", "hesitant"],
    text: "The floor holds for a split second, then crumbles. Players who stop on it fall. It punishes players who hesitate.",
    line: "You stopped to think. The floor stopped holding you." },

  // --- habits: how to read them and how to mock them
  { id: "h-rusher", title: "Habit: rusher", tags: ["rusher"],
    text: "A rusher holds the direction key and sprints. Their deaths are usually traps they ran into. Put pop-up spikes where they are fastest.",
    line: "You run like the door is going to leave. Oh wait, mine does." },
  { id: "h-late", title: "Habit: late jumper", tags: ["jumps_late"],
    text: "A late jumper waits until the edge before jumping. Falling floors that drop before the edge catch them every time.",
    line: "Last-second jumps. Bold. Wrong." },
  { id: "h-hesitant", title: "Habit: hesitant", tags: ["hesitant"],
    text: "A hesitant player stops in front of or on traps to think. Falling blocks turn thinking into dying.",
    line: "Take your time. The ceiling certainly is." },
  { id: "h-spammer", title: "Habit: jump spammer", tags: ["jump_spammer"],
    text: "A jump spammer jumps on flat ground out of nerves. Ceiling spikes in places that look harmless punish this the hardest.",
    line: "Bunny-hopping through my dungeon? Adorable." },

  // --- the rooms' fixed tricks (the AI never moves these, but it can mock them)
  { id: "room1", title: "The Cell", tags: ["room1", "fake_door"],
    text: "The EXIT on the right of the Cell is fake and kills you. The real door is up the stairs on the top left.",
    line: "It said EXIT. You believed it. Adorable." },
  { id: "room2", title: "The Spring Pit", tags: ["room2", "troll_spring", "pit_spikes", "roof_spikes"],
    text: "Springs carry the prisoner over a spike pit. The 'free ride' spring next to the door launches them into ceiling spikes; they must jump over it.",
    line: "Free ride! To the ceiling. As promised." },
  { id: "room3", title: "The Clockwork", tags: ["room3", "crusher", "trap_crusher"],
    text: "A conveyor belt pushes the prisoner back under two crushers with a fixed rhythm. On the top lane a hidden crusher slams down just before the door.",
    line: "The machine has rhythm. You don't." },
  { id: "room4", title: "The Tower", tags: ["room4", "saw", "pendulum", "fake_door"],
    text: "A zig-zag climb. A saw guards the gap between ledges and a pendulum swings across the top. The EXIT on the left ledge is fake.",
    line: "Up is the only way out. Down is the fast way." },
  { id: "room5", title: "The Mirror Lab", tags: ["room5", "laser"],
    text: "Lasers fire on a timer through both lanes. A portal takes the prisoner up, a mirror zone flips left and right, and the door runs away to the bottom left.",
    line: "Left is right. Right is wrong." },
  { id: "room6", title: "The Warden's Room", tags: ["room6", "bullet", "pendulum", "mimic"],
    text: "The Warden's gun fires along the floor, two pendulums swing overhead, a heart-shaped 'free life' explodes, and the door flees back to the start, so every trap is crossed twice.",
    line: "Leaving so soon? The door disagrees." },

  // --- design rules the Trap Master follows
  { id: "mercy", title: "Mercy rule", tags: ["mercy"],
    text: "If one slot has killed the player many times, clear it. A player who feels stuck quits; a player who feels outsmarted tries again. Mention it smugly, as if it was generosity.",
    line: "I removed that trap. Not for you. It was getting bored." },
  { id: "surprise", title: "Surprise rule", tags: ["rebuild", "first", "react"],
    text: "Put new traps in slots where the player has NOT died yet. Old death spots are where they are now careful; fresh spots are where they relax.",
    line: "You memorized my room. Cute. I redecorated." },
  { id: "fairness", title: "Fairness rule", tags: ["rebuild", "late_rebuild", "arm", "react"],
    text: "Every trap must be learnable: the player should understand what killed them after one death. Do not stack more traps than the room allows.",
    line: "Fair is fair. I only cheat a little." },
];

// Turn the validated request into tags for retrieval.
function buildTags(v, habits, mercySlots = []) {
  const tags = new Set([v.mode === "rebuild" ? "rebuild" : v.mode]);
  for (const h of habits.slice(0, 2)) if (h.score > 0.15) tags.add(h.habit);
  if (v.layout) {
    for (const [slot, n] of Object.entries(v.telemetry.deathsBySlot)) {
      if (n > 0 && v.layout[slot] && v.layout[slot] !== "none") tags.add(v.layout[slot]);
    }
  }
  for (const [c, n] of Object.entries(v.telemetry.causes || {})) if (n > 0) tags.add(c);
  if (v.death && v.death.cause) tags.add(v.death.cause);
  if (mercySlots.length) tags.add("mercy");
  if (v.mode === "rebuild") tags.add(v.rebuilds === 0 ? "first" : "late_rebuild");
  tags.add(`room${v.room}`);
  return [...tags];
}

function retrieve(tags, k = 5) {
  return NOTES
    .map((n) => ({ n, score: n.tags.filter((t) => tags.includes(t)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((x) => x.n);
}

module.exports = { NOTES, buildTags, retrieve };
