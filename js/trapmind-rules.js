/*
 * trapmind-rules.js — the rules of TRAPMIND, shared by the browser and the server.
 *
 * Loaded by index.html (sets window.TrapRules) and required by api/trapmaster.js,
 * so the game and the AI agree on exactly the same rooms, trap slots and limits.
 *
 * How a room works
 *   - Every room has fixed, hand-made tricks (in game.js) plus 4 TRAP SLOTS on the floor.
 *   - A "layout" says which trap sits in each slot: { s1: "floor_drop", s2: "none", ... }.
 *   - Rooms start with a hand-made default layout. While you have lives left it never changes,
 *     so you can learn it (the Trap Adventure 2 loop).
 *   - Lose all 3 lives and the Trap Master (Claude, or the rule planner below) picks a new layout
 *     aimed at your habits. validateLayout() checks every layout before the game uses it.
 *
 * Why any layout is beatable: slots are 180px apart, every trap type is beatable on its own,
 * and a slot holds only one trap, so any mix of types is beatable too.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TrapRules = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ------------------------------------------------------------ trap types
  // counters = the player habit each trap punishes. beat = how to survive it.
  const TRAP_TYPES = {
    none:           { label: "nothing",        counters: null },
    spikes_pop:     { label: "pop-up spikes",  counters: "rusher",       beat: "slow down before the slot and jump over the spikes" },
    floor_drop:     { label: "falling floor",  counters: "jumps_late",   beat: "jump early: the floor drops before you reach its edge" },
    block_fall:     { label: "falling block",  counters: "hesitant",     beat: "keep moving under it, then hop over the block once it lands" },
    ceiling_spikes: { label: "ceiling spikes", counters: "jump_spammer", beat: "walk through it: the spikes only catch you if you jump" },
  };
  const TYPE_IDS = Object.keys(TRAP_TYPES);

  // ------------------------------------------------------------ habits
  const HABITS = {
    rusher:       "holds right and sprints without looking",
    jumps_late:   "jumps at the very last moment, right at the edge",
    hesitant:     "stops and waits before traps",
    jump_spammer: "jumps all the time, even on flat ground",
  };

  // ------------------------------------------------------------ rooms
  // Slot x = left edge of a 90px-wide floor piece. Difficulty grows with minActive/maxActive.
  const SLOT_X = { s1: 170, s2: 350, s3: 530, s4: 710 };
  const SLOT_W = 90;
  const ROOMS = [
    { id: 1, name: "THE CELL",          minActive: 1, maxActive: 2,
      defaultLayout: { s1: "floor_drop", s2: "none", s3: "spikes_pop", s4: "none" } },
    { id: 2, name: "THE HALL",          minActive: 2, maxActive: 3,
      defaultLayout: { s1: "spikes_pop", s2: "floor_drop", s3: "none", s4: "floor_drop" } },
    { id: 3, name: "THE ARMORY",        minActive: 2, maxActive: 3,
      defaultLayout: { s1: "block_fall", s2: "ceiling_spikes", s3: "spikes_pop", s4: "none" } },
    { id: 4, name: "THE LIBRARY",       minActive: 3, maxActive: 4,
      defaultLayout: { s1: "ceiling_spikes", s2: "floor_drop", s3: "block_fall", s4: "none" } },
    { id: 5, name: "THE WARDEN'S ROOM", minActive: 3, maxActive: 4,
      defaultLayout: { s1: "floor_drop", s2: "block_fall", s3: "ceiling_spikes", s4: "spikes_pop" } },
  ];

  const LIVES_PER_ROOM = 3;
  const MAX_REBUILDS = 3;   // lose a room's lives again after this many rebuilds => game over
  const MERCY_DEATHS = 4;   // a slot that killed you this often gets cleared (so you don't quit)

  function roomById(id) { return ROOMS.find((r) => r.id === id) || null; }
  const activeCount = (layout) => Object.values(layout).filter((t) => t !== "none").length;

  // ------------------------------------------------------------ validation
  // Returns { ok, layout, errors }. The game and server only ever use a layout that passes.
  function validateLayout(roomId, layout) {
    const room = roomById(roomId);
    const errors = [];
    if (!room) return { ok: false, errors: ["unknown room"] };
    if (!layout || typeof layout !== "object") return { ok: false, errors: ["layout is not an object"] };
    const out = {};
    for (const slot of Object.keys(SLOT_X)) {
      const t = layout[slot];
      if (!TYPE_IDS.includes(t)) { errors.push(`slot ${slot}: bad type ${JSON.stringify(t)}`); continue; }
      out[slot] = t;
    }
    for (const k of Object.keys(layout)) if (!(k in SLOT_X)) errors.push(`unknown slot ${k}`);
    if (errors.length) return { ok: false, errors };
    const n = activeCount(out);
    if (n < room.minActive || n > room.maxActive) errors.push(`needs ${room.minActive}-${room.maxActive} traps, got ${n}`);
    return { ok: errors.length === 0, layout: out, errors };
  }

  // ------------------------------------------------------------ habits from telemetry
  // stats come from the browser (js/telemetry.js). Returns habits sorted strongest first.
  const clamp01 = (v) => Math.max(0, Math.min(1, v || 0));
  function detectHabits(stats) {
    const s = stats || {};
    // Each score is 0-1. Thresholds were tuned by playing: a calm player moves ~60% of the time
    // and jumps ~0.5 times a second.
    const scores = {
      rusher:       ((s.moveRatio || 0) - 0.6) / 0.35,
      jumps_late:   s.edgeJumps >= 2 ? (s.lateJumps || 0) / s.edgeJumps : 0,
      hesitant:     (s.idleNearTraps || 0) / 3,
      jump_spammer: Math.max(((s.jumpsPerSec || 0) - 0.6) / 0.9, s.jumps >= 3 ? ((s.flatJumps || 0) / s.jumps) * 1.4 : 0),
    };
    // A jump spammer is also always moving; the more specific habit should win.
    scores.rusher = clamp01(scores.rusher) * (1 - 0.5 * clamp01(scores.jump_spammer));
    return Object.entries(scores)
      .map(([habit, score]) => ({ habit, score: Math.round(clamp01(score) * 100) / 100 }))
      .sort((a, b) => b.score - a.score);
  }

  const counterOf = (habit) => TYPE_IDS.find((t) => TRAP_TYPES[t].counters === habit);

  // ------------------------------------------------------------ rule-based planner (fallback brain)
  // 1. Mercy: clear any slot that killed you MERCY_DEATHS+ times.
  // 2. Counter: put the trap that punishes your strongest habit into slots you haven't died in.
  // 3. Fill/trim to the room's min/max.
  function planFallback(roomId, current, deathsBySlot = {}, habits = []) {
    const room = roomById(roomId);
    const layout = { ...current };
    const slots = Object.keys(SLOT_X);
    const mercy = [];
    for (const s of slots) {
      if ((deathsBySlot[s] || 0) >= MERCY_DEATHS && layout[s] !== "none") { layout[s] = "none"; mercy.push(s); }
    }
    const order = habits.filter((h) => h.score > 0.15).map((h) => h.habit);
    if (!order.length) order.push("rusher");
    const top = counterOf(order[0]);

    // Swap one existing trap to the top counter, so the rebuild always feels personal.
    const swap = slots.find((s) => layout[s] !== "none" && layout[s] !== top && !mercy.includes(s));
    if (swap) layout[swap] = top;

    // Empty slots the player did NOT die in are the best surprise spots.
    const empty = slots.filter((s) => layout[s] === "none" && !mercy.includes(s))
      .sort((a, b) => (deathsBySlot[a] || 0) - (deathsBySlot[b] || 0));
    let i = 0;
    for (const s of empty) {
      if (activeCount(layout) >= room.maxActive) break;
      layout[s] = counterOf(order[i % order.length]);
      i++;
    }
    while (activeCount(layout) > room.maxActive) layout[slots.find((x) => layout[x] !== "none")] = "none";
    for (const s of slots) {
      if (activeCount(layout) >= room.minActive) break;
      if (layout[s] === "none") layout[s] = top;
    }
    return { layout, mercy, habit: order[0] };
  }

  return {
    TRAP_TYPES, TYPE_IDS, HABITS, SLOT_X, SLOT_W, ROOMS,
    LIVES_PER_ROOM, MAX_REBUILDS, MERCY_DEATHS,
    roomById, activeCount, validateLayout, detectHabits, planFallback, counterOf,
  };
});
