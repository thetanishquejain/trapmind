/*
 * _trapnotes.js — the Trap Master's "library" and the retrieval step of RAG.
 *
 * RAG = Retrieval-Augmented Generation:
 *   1. Retrieve: turn the player's telemetry into tags (their habits, the traps that killed them,
 *      whether mercy is needed, the room).
 *   2. Score every note by how many tags it shares, keep the top 4.
 *   3. Augment: those notes go into Claude's prompt, so its trap plan and taunt are grounded in
 *      real facts about the traps and this player, not made up.
 *
 * Retrieval is tag matching: simple, fast, free, and easy to explain and debug.
 * (Files starting with "_" inside /api are not exposed as endpoints by Vercel.)
 */

const NOTES = [
  // --- one note per trap type: what it does and which habit it punishes
  { id: "spikes_pop", title: "Pop-up spikes", tags: ["spikes_pop", "rusher"],
    text: "Spikes hide flush with the floor and pop up a split second before a running player arrives. They punish players who sprint without looking. Beaten by slowing down and jumping over them.",
    line: "Running is a choice. So are spikes." },
  { id: "floor_drop", title: "Falling floor", tags: ["floor_drop", "jumps_late"],
    text: "The floor piece shakes and drops when the player gets close, leaving a pit. It punishes players who jump at the very last moment, because the edge is already gone. Beaten by jumping early.",
    line: "The floor got tired of waiting for you." },
  { id: "block_fall", title: "Falling block", tags: ["block_fall", "hesitant"],
    text: "A stone block hangs over the safe pad just before a trap slot and drops if the player stops there. It punishes players who stop to study a trap. Beaten by keeping moving.",
    line: "Standing still is just lying down slowly." },
  { id: "ceiling_spikes", title: "Ceiling spikes", tags: ["ceiling_spikes", "jump_spammer"],
    text: "Spikes drop from the dark only when the player jumps inside the slot. Walking through is safe. They punish players who jump at everything.",
    line: "Every jump is a question. The ceiling answers." },

  // --- habits: how to read them and how to mock them
  { id: "h-rusher", title: "Habit: rusher", tags: ["rusher"],
    text: "A rusher holds right and sprints. Their deaths are usually spikes they ran into. Put pop-up spikes where they are fastest, early in the room.",
    line: "You run like the door is going to leave. Oh wait, mine does." },
  { id: "h-late", title: "Habit: late jumper", tags: ["jumps_late"],
    text: "A late jumper waits until the edge before jumping. Falling floors that drop before the edge catch them every time.",
    line: "Last-second jumps. Bold. Wrong." },
  { id: "h-hesitant", title: "Habit: hesitant", tags: ["hesitant"],
    text: "A hesitant player stops in front of traps to think. A falling block over the pad where they wait turns thinking into dying.",
    line: "Take your time. The ceiling certainly is." },
  { id: "h-spammer", title: "Habit: jump spammer", tags: ["jump_spammer"],
    text: "A jump spammer jumps on flat ground out of nerves. Ceiling spikes in places that look harmless punish this the hardest.",
    line: "Bunny-hopping through my dungeon? Adorable." },

  // --- design rules the Trap Master follows
  { id: "mercy", title: "Mercy rule", tags: ["mercy"],
    text: "If one slot has killed the player many times, clear it or swap it for an easier trap. A player who feels stuck quits; a player who feels outsmarted tries again. Mention it smugly, as if it was generosity.",
    line: "I removed that trap. Not for you. It was getting bored." },
  { id: "surprise", title: "Surprise rule", tags: ["rebuild", "first"],
    text: "Put new traps in slots where the player has NOT died yet. Old death spots are where they are now careful; fresh spots are where they relax.",
    line: "You memorized my room. Cute. I redecorated." },
  { id: "fairness", title: "Fairness rule", tags: ["rebuild", "late_rebuild"],
    text: "Every trap must be learnable: the player should understand what killed them after one death. Do not stack more traps than the room allows.",
    line: "Fair is fair. I only cheat a little." },
  { id: "finale", title: "The Warden's room", tags: ["room5"],
    text: "In the last room the door runs away back to the start, so the player must cross every trap twice. Spent traps stay deadly on the way back.",
    line: "Leaving so soon? The door disagrees." },
];

// Turn the validated request into tags for retrieval.
function buildTags(v, habits, mercySlots) {
  const tags = new Set(["rebuild"]);
  for (const h of habits.slice(0, 2)) if (h.score > 0.15) tags.add(h.habit);
  for (const [slot, n] of Object.entries(v.telemetry.deathsBySlot)) {
    if (n > 0 && v.layout[slot] && v.layout[slot] !== "none") tags.add(v.layout[slot]);
  }
  if (mercySlots.length) tags.add("mercy");
  tags.add(v.rebuilds === 0 ? "first" : "late_rebuild");
  tags.add(`room${v.room}`);
  return [...tags];
}

function retrieve(tags, k = 4) {
  return NOTES
    .map((n) => ({ n, score: n.tags.filter((t) => tags.includes(t)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((x) => x.n);
}

module.exports = { NOTES, buildTags, retrieve };
