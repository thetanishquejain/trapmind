/*
 * trapmind-rules.js — the rules of TRAPMIND, shared by the browser and the server.
 *
 * Loaded by index.html (sets window.TrapRules) and required by api/trapmaster.js,
 * so the game and the AI agree on exactly the same rooms, trap slots, limits and difficulty.
 *
 * How a room works
 *   - Every room has its own hand-made geometry and fixed tricks (js/rooms.js) plus 3-4 TRAP SLOTS.
 *     A slot is a piece of floor; the Trap Master decides what hides in it.
 *   - A "layout" says which trap sits in each slot: { s1: "floor_drop", s2: "none", ... }.
 *   - When you enter a room the Trap Master ARMS it: it starts from the room's hand-made layout and
 *     plants a trap aimed at the habit it saw in the previous room.
 *   - While you have lives left the layout never changes, so you can learn it (Trap Adventure loop).
 *   - Lose all 3 lives and the Trap Master REBUILDS the room against how you died.
 *   - validateLayout() checks every layout (from the AI or the rule planner) before the game uses it.
 *
 * Why any layout is beatable: every trap type is beatable on its own (see `beat`), a slot holds
 * one trap, and slots are never closer than one safe step apart.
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
    block_fall:     { label: "falling block",  counters: "hesitant",     beat: "cross it quickly: the block drops on anyone who lingers" },
    ceiling_spikes: { label: "ceiling spikes", counters: "jump_spammer", beat: "walk through it: the spikes only catch you if you jump" },
    trapdoor:       { label: "trapdoor",       counters: "rusher",       beat: "jump over it: it opens the instant you step on it" },
    crumble:        { label: "crumbling floor", counters: "hesitant",    beat: "keep moving: it crumbles under anyone who stands on it" },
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
  // Slot = { x, y, w, dir }: a floor piece at (x, y) of width w; dir = the way the player walks over it
  // (1 = rightwards, -1 = leftwards). The geometry around the slots is in js/rooms.js.
  const g = (x, dir = 1, w = 90) => ({ x, y: 480, w, dir });   // ground slot
  const ROOMS = [
    { id: 1, name: "THE CELL", tagline: "The exit is right there. Obviously.", par: 25,
      minActive: 2, maxActive: 2,
      slots: { s1: g(190), s2: g(420), s3: { x: 560, y: 270, w: 90, dir: -1 }, s4: { x: 300, y: 270, w: 90, dir: -1 } },
      defaultLayout: { s1: "floor_drop", s2: "none", s3: "spikes_pop", s4: "none" } },
    { id: 2, name: "THE SPRING PIT", tagline: "Bounce or bleed.", par: 20,
      minActive: 2, maxActive: 2,
      slots: { s1: g(150), s2: { x: 540, y: 380, w: 90, dir: 1 }, s3: { x: 760, y: 380, w: 80, dir: 1 } },
      defaultLayout: { s1: "spikes_pop", s2: "floor_drop", s3: "none" } },
    { id: 3, name: "THE CLOCKWORK", tagline: "Everything here moves. Except you, apparently.", par: 30,
      minActive: 2, maxActive: 3,
      slots: { s1: g(170), s2: g(560), s3: g(690), s4: { x: 300, y: 270, w: 90, dir: -1 } },
      defaultLayout: { s1: "block_fall", s2: "spikes_pop", s3: "none", s4: "ceiling_spikes" } },
    { id: 4, name: "THE TOWER", tagline: "Up is the only way out. Down is the fast way.", par: 40,
      minActive: 3, maxActive: 3,
      slots: { s1: g(260), s2: { x: 470, y: 340, w: 90, dir: -1 }, s3: { x: 560, y: 190, w: 90, dir: 1 }, s4: { x: 740, y: 190, w: 90, dir: 1 } },
      defaultLayout: { s1: "floor_drop", s2: "ceiling_spikes", s3: "spikes_pop", s4: "none" } },
    { id: 5, name: "THE MIRROR LAB", tagline: "Left is right. Right is wrong.", par: 40,
      minActive: 3, maxActive: 3,
      slots: { s1: g(200), s2: g(560), s3: { x: 620, y: 260, w: 90, dir: -1 }, s4: { x: 250, y: 260, w: 90, dir: -1 } },
      defaultLayout: { s1: "spikes_pop", s2: "floor_drop", s3: "block_fall", s4: "none" } },
    { id: 6, name: "THE WARDEN'S ROOM", tagline: "The Warden's door does not like visitors.", par: 45,
      minActive: 3, maxActive: 4,
      slots: { s1: g(170), s2: g(350), s3: g(530), s4: g(710) },
      defaultLayout: { s1: "floor_drop", s2: "block_fall", s3: "ceiling_spikes", s4: "trapdoor" } },
    { id: 7, name: "THE GAUNTLET", tagline: "Don't look back. Seriously.", par: 25,
      minActive: 2, maxActive: 2,
      slots: { s1: g(200), s2: g(380), s3: g(560), s4: g(740) },
      defaultLayout: { s1: "spikes_pop", s2: "none", s3: "floor_drop", s4: "none" } },
    { id: 8, name: "THE ICICLE HALL", tagline: "Nice ceiling, right?", par: 25,
      minActive: 1, maxActive: 2,
      slots: { s1: g(250), s2: g(520), s3: g(760) },
      defaultLayout: { s1: "none", s2: "trapdoor", s3: "spikes_pop" } },
    { id: 9, name: "THE FALSE FLOOR", tagline: "Trust nothing. Especially the floor.", par: 25,
      minActive: 1, maxActive: 1,
      slots: { s1: g(470), s2: g(690) },
      defaultLayout: { s1: "spikes_pop", s2: "none" } },
    { id: 10, name: "THE ELEVATOR", tagline: "Going up? Not with that attitude.", par: 35,
      minActive: 1, maxActive: 2,
      slots: { s1: g(300), s2: { x: 250, y: 200, w: 90, dir: -1 } },
      defaultLayout: { s1: "floor_drop", s2: "spikes_pop" } },
    { id: 11, name: "THE BLINK", tagline: "Now you see the floor. Now you don't.", par: 30,
      minActive: 1, maxActive: 1,
      slots: { s1: g(90), s2: g(800) },
      defaultLayout: { s1: "spikes_pop", s2: "none" } },
    { id: 12, name: "THE FLOOD", tagline: "The floor is lava. Literally.", par: 35,
      minActive: 1, maxActive: 2,
      slots: { s1: g(400), s2: { x: 310, y: 270, w: 90, dir: -1 }, s3: { x: 610, y: 340, w: 90, dir: -1 } },
      defaultLayout: { s1: "floor_drop", s2: "none", s3: "crumble" } },
    { id: 13, name: "THE BUTTON", tagline: "Press the button. Which one? Good question.", par: 30,
      minActive: 2, maxActive: 2,
      slots: { s1: g(140), s2: g(440), s3: g(700) },
      defaultLayout: { s1: "none", s2: "spikes_pop", s3: "trapdoor" } },
    { id: 14, name: "THE CONVEYOR", tagline: "The floor has places to be. So do you.", par: 30,
      minActive: 1, maxActive: 2,
      slots: { s1: g(420), s2: g(800) },
      defaultLayout: { s1: "trapdoor", s2: "spikes_pop" } },
    { id: 15, name: "THE CANNONS", tagline: "Duck. Oh wait, you can't.", par: 40,
      minActive: 2, maxActive: 2,
      slots: { s1: g(250), s2: g(550), s3: { x: 450, y: 340, w: 90, dir: -1 } },
      defaultLayout: { s1: "spikes_pop", s2: "floor_drop", s3: "none" } },
    { id: 16, name: "THE PORTALS", tagline: "Three portals. One exit. Zero hints.", par: 30,
      minActive: 1, maxActive: 2,
      slots: { s1: g(150), s2: g(420), s3: { x: 780, y: 150, w: 90, dir: 1 } },
      defaultLayout: { s1: "none", s2: "spikes_pop", s3: "trapdoor" } },
    { id: 17, name: "THE ICE TOWER", tagline: "Climb. Look up. Climb. Look up.", par: 40,
      minActive: 1, maxActive: 2,
      slots: { s1: g(300), s2: { x: 620, y: 340, w: 90, dir: -1 } },
      defaultLayout: { s1: "floor_drop", s2: "crumble" } },
    { id: 18, name: "THE CHASE", tagline: "It's faster this time.", par: 25,
      minActive: 1, maxActive: 2,
      slots: { s1: g(300), s2: g(510) },
      defaultLayout: { s1: "none", s2: "trapdoor" } },
    { id: 19, name: "THE LASER GRID", tagline: "Timing is everything. You have none.", par: 35,
      minActive: 1, maxActive: 2,
      slots: { s1: g(200), s2: g(520) },
      defaultLayout: { s1: "spikes_pop", s2: "floor_drop" } },
    { id: 20, name: "THE TRAP MASTER", tagline: "The final room. Probably.", par: 50,
      minActive: 2, maxActive: 3,
      slots: { s1: g(400), s2: g(640), s3: g(780), s4: g(260) },
      defaultLayout: { s1: "crumble", s2: "spikes_pop", s3: "none", s4: "none" } },
  ];

  const LIVES_PER_ROOM = 3;
  const MERCY_DEATHS = 4;   // a slot that killed you this often gets cleared (so you don't quit)

  // ------------------------------------------------------------ difficulty
  // hazard     = speed multiplier for moving hazards (saws, crushers, lasers, turrets, pendulums)
  // react      = multiplier on how long traps shake before they strike (bigger = more time to react)
  // rebuilds   = how many times the Trap Master may rebuild a room before it wins
  // extraTraps = extra active traps the Trap Master may add (still capped by the room's slots)
  const DIFFICULTY = {
    easy:   { id: "easy",   label: "EASY",   hazard: 0.95, react: 1.25, rebuilds: Infinity, extraTraps: 0, scoreMult: 0.75, blurb: "Endless deaths. Slower traps." },
    normal: { id: "normal", label: "NORMAL", hazard: 1.2,  react: 0.85, rebuilds: Infinity, extraTraps: 1, scoreMult: 1.0,  blurb: "Endless deaths. The intended suffering." },
    hard:   { id: "hard",   label: "HARD",   hazard: 1.45, react: 0.65, rebuilds: 2, extraTraps: 2, scoreMult: 1.6,  blurb: "Every slot armed. 2 rebuilds, then the Warden wins." },
  };
  const difficultyById = (id) => DIFFICULTY[id] || DIFFICULTY.normal;

  function roomById(id) { return ROOMS.find((r) => r.id === id) || null; }
  const slotIds = (room) => Object.keys(room.slots);
  const activeCount = (layout) => Object.values(layout).filter((t) => t !== "none").length;
  function maxActiveFor(room, diff) {
    return Math.min(slotIds(room).length, room.maxActive + (difficultyById(diff).extraTraps || 0));
  }

  // ------------------------------------------------------------ validation
  // Returns { ok, layout, errors }. The game and server only ever use a layout that passes.
  function validateLayout(roomId, layout, diff = "normal") {
    const room = roomById(roomId);
    const errors = [];
    if (!room) return { ok: false, errors: ["unknown room"] };
    if (!layout || typeof layout !== "object") return { ok: false, errors: ["layout is not an object"] };
    const out = {};
    for (const slot of slotIds(room)) {
      const t = layout[slot];
      if (!TYPE_IDS.includes(t)) { errors.push(`slot ${slot}: bad type ${JSON.stringify(t)}`); continue; }
      out[slot] = t;
    }
    for (const k of Object.keys(layout)) if (!(k in room.slots)) errors.push(`unknown slot ${k}`);
    if (errors.length) return { ok: false, errors };
    const n = activeCount(out);
    const max = maxActiveFor(room, diff);
    if (n < room.minActive || n > max) errors.push(`needs ${room.minActive}-${max} traps, got ${n}`);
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
  const countersOf = (habit) => TYPE_IDS.filter((t) => TRAP_TYPES[t].counters === habit);
  const PLAYABLE_TYPES = TYPE_IDS.filter((t) => t !== "none");
  const pickOne = (arr, rnd) => arr[Math.floor(rnd() * arr.length)];
  const knownHabits = (habits) => (habits || []).filter((h) => h.score > 0.15).map((h) => h.habit);

  function fitToLimits(room, layout, top, diff) {
    const slots = slotIds(room);
    const max = maxActiveFor(room, diff);
    while (activeCount(layout) > max) layout[slots.find((x) => layout[x] !== "none")] = "none";
    for (const s of slots) {
      if (activeCount(layout) >= room.minActive) break;
      if (layout[s] === "none") layout[s] = top;
    }
    return layout;
  }

  // ------------------------------------------------------------ rule-based planner (fallback brain)
  // REBUILD after losing all lives:
  // 1. Mercy: clear any slot that killed you MERCY_DEATHS+ times.
  // 2. Counter: put the trap that punishes your strongest habit into slots you haven't died in.
  // 3. Fill/trim to the room's min/max. 4. Always change at least one slot.
  function planFallback(roomId, current, deathsBySlot = {}, habits = [], diff = "normal") {
    const room = roomById(roomId);
    const layout = { ...current };
    const slots = slotIds(room);
    const mercy = [];
    for (const s of slots) {
      if ((deathsBySlot[s] || 0) >= MERCY_DEATHS && layout[s] !== "none") { layout[s] = "none"; mercy.push(s); }
    }
    const order = knownHabits(habits);
    if (!order.length) order.push("rusher");
    const top = counterOf(order[0]);

    // Swap one existing trap to the top counter, so the rebuild always feels personal.
    const swap = slots.find((s) => layout[s] !== "none" && layout[s] !== top && !mercy.includes(s));
    if (swap) layout[swap] = top;

    // Empty slots the player did NOT die in are the best surprise spots.
    const empty = slots.filter((s) => layout[s] === "none" && !mercy.includes(s))
      .sort((a, b) => (deathsBySlot[a] || 0) - (deathsBySlot[b] || 0));
    const max = maxActiveFor(room, diff);
    let i = 0;
    for (const s of empty) {
      if (activeCount(layout) >= max) break;
      layout[s] = counterOf(order[i % order.length]);
      i++;
    }
    fitToLimits(room, layout, top, diff);
    // Still identical? Move one trap to a fresh slot (or change its type).
    if (slots.every((s) => layout[s] === current[s])) {
      const from = slots.find((s) => layout[s] !== "none" && !mercy.includes(s));
      const to = slots.find((s) => layout[s] === "none" && !mercy.includes(s));
      if (from && to) { layout[to] = layout[from]; layout[from] = "none"; }
      else if (from) layout[from] = TYPE_IDS.find((t) => t !== "none" && t !== layout[from]);
    }
    return { layout, mercy, habit: order[0] };
  }

  // RESHUFFLE after EVERY death (the rule-based version; the AI version is checked by the same rules).
  // death = { slot, cause } where slot is the slot that killed you or "base" (a fixed room trick).
  // 1. The trap that just killed you turns into something else: you learned it, so it's gone.
  // 2. Another trap moves to a slot you haven't seen trapped yet.
  // 3. Every 2nd death in the room, one more trap (up to the room's max).
  // 4. Mercy still clears a slot that killed you MERCY_DEATHS+ times. Always changes something.
  function reshuffle(roomId, current, death = {}, deathsBySlot = {}, habits = [], diff = "normal", deathsInRoom = 1, rnd = Math.random) {
    const room = roomById(roomId);
    const slots = slotIds(room);
    const layout = { ...current };
    const mercy = [];
    for (const s of slots) {
      if ((deathsBySlot[s] || 0) >= MERCY_DEATHS && layout[s] !== "none") { layout[s] = "none"; mercy.push(s); }
    }
    const order = knownHabits(habits);
    const habit = order[0] || "rusher";
    const favs = countersOf(habit);
    const max = maxActiveFor(room, diff);
    const free = (s) => !mercy.includes(s);

    // 1. the killer changes shape
    if (death.slot && slots.includes(death.slot) && layout[death.slot] !== "none" && free(death.slot)) {
      const was = layout[death.slot];
      const options = PLAYABLE_TYPES.filter((t) => t !== was);
      const fav = favs.filter((t) => t !== was);
      layout[death.slot] = fav.length && rnd() < 0.6 ? pickOne(fav, rnd) : pickOne(options, rnd);
    }
    // 2. another trap relocates
    const movable = slots.filter((s) => layout[s] !== "none" && s !== death.slot && free(s));
    const empty = slots.filter((s) => layout[s] === "none" && free(s));
    if (movable.length && empty.length) {
      const from = pickOne(movable, rnd), to = pickOne(empty, rnd);
      layout[to] = rnd() < 0.5 ? layout[from] : pickOne(favs.length ? favs : PLAYABLE_TYPES, rnd);
      layout[from] = "none";
    }
    // 3. escalate
    if (deathsInRoom % 2 === 0 && activeCount(layout) < max) {
      const spots = slots.filter((s) => layout[s] === "none" && free(s));
      if (spots.length) layout[pickOne(spots, rnd)] = pickOne(favs.length ? favs : PLAYABLE_TYPES, rnd);
    }
    fitToLimits(room, layout, favs[0] || "spikes_pop", diff);
    // 4. never hand back the same room
    if (slots.every((s) => layout[s] === current[s])) {
      const s = slots.find((x) => layout[x] !== "none" && free(x)) || slots.find(free);
      if (s) layout[s] = pickOne(PLAYABLE_TYPES.filter((t) => t !== layout[s]), rnd);
      fitToLimits(room, layout, favs[0] || "spikes_pop", diff);
    }
    const moved = slots.filter((s) => layout[s] !== current[s]).length;
    return { layout, mercy, habit, moved };
  }

  // ARM a room on entry: start from the hand-made layout and plant the counter to the habit the
  // player showed in the previous room. No habit data yet -> the hand-made layout as is.
  function armRoom(roomId, habits, diff = "normal") {
    const room = roomById(roomId);
    const layout = { ...room.defaultLayout };
    const slots = slotIds(room);
    const known = knownHabits(habits);
    const changed = [];
    if (!known.length) return { layout: fitToLimits(room, layout, "spikes_pop", diff), habit: null, changed };
    const top = counterOf(known[0]);
    if (difficultyById(diff).extraTraps) {            // hard: also fill an empty slot with it
      const empty = slots.filter((s) => layout[s] === "none");
      if (empty.length) { const s = empty[empty.length - 1]; layout[s] = top; changed.push(s); }
    }
    if (!Object.values(layout).includes(top)) {       // make sure the counter is in the room
      const s = slots.filter((x) => layout[x] !== "none").pop();
      if (s) { layout[s] = top; changed.push(s); }
    }
    return { layout: fitToLimits(room, layout, top, diff), habit: known[0], changed };
  }

  // ------------------------------------------------------------ scoring
  const SCORE = { roomBase: 300, perRoom: 100, timePerSec: 10, perLife: 150, flawless: 300, perShard: 100, beatRebuild: 250 };
  function roomScore({ roomIndex, time, par, lives, deaths, shards, rebuilds, diff }) {
    const parts = {
      clear: SCORE.roomBase + SCORE.perRoom * roomIndex,
      speed: Math.max(0, Math.round((par - time) * SCORE.timePerSec)),
      lives: lives * SCORE.perLife,
      flawless: deaths === 0 ? SCORE.flawless : 0,
      shards: shards * SCORE.perShard,
      outsmarted: rebuilds * SCORE.beatRebuild,
    };
    const raw = Object.values(parts).reduce((a, b) => a + b, 0);
    return { parts, total: Math.round(raw * difficultyById(diff).scoreMult) };
  }

  return {
    TRAP_TYPES, TYPE_IDS, HABITS, ROOMS, DIFFICULTY, SCORE,
    LIVES_PER_ROOM, MERCY_DEATHS,
    roomById, slotIds, activeCount, maxActiveFor, difficultyById,
    validateLayout, detectHabits, planFallback, armRoom, reshuffle, counterOf, countersOf, roomScore,
  };
});
