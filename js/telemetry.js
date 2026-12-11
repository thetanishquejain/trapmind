/*
 * telemetry.js — watches HOW the player plays, so the Trap Master has something to learn from.
 *
 * Collected per room (kept across rebuilds of the same room):
 *   avgSpeed        average horizontal speed while moving (px/s)
 *   moveRatio       share of play time spent moving (0-1)             -> "rusher"
 *   jumpsPerSec     jumps per second of play                          -> "jump_spammer"
 *   jumps           total jumps
 *   flatJumps       jumps with no trap slot just ahead or underneath  -> "jump_spammer"
 *   edgeJumps       jumps taken up to 140px before an active trap slot
 *   lateJumps       ...of those, jumps taken in the last 25px         -> "jumps_late"
 *   idleNearTraps   seconds spent standing still right before a trap  -> "hesitant"
 *                   (only after the player has moved this life, so standing at spawn doesn't count)
 *   deathsBySlot    { s1: 2, s3: 1, base: 1 } where you died ("base" = the room's fixed tricks)
 *   causes          { saw: 2, floor_drop: 1 } what killed you
 *
 * Nothing leaves the browser except this small summary, sent to /api/trapmaster on a rebuild.
 */
const Telemetry = (() => {
  const { TRAP_TYPES, roomById } = window.TrapRules;
  let s = null;
  let slots = [];          // [[id, {x, y, w, dir}], ...] for the current room

  function startRoom(roomId) {
    slots = Object.entries(roomById(roomId).slots);
    s = {
      roomId, playTime: 0, moveTime: 0, moveDist: 0, jumps: 0, flatJumps: 0, edgeJumps: 0, lateJumps: 0,
      idleNearTraps: 0, deaths: 0, deathsBySlot: {}, causes: {}, lastDeath: null, movedThisLife: false,
    };
  }

  // The slot whose zone (slot plus a 40px margin each side, on that floor level) contains (x, y).
  function slotAt(x, y) {
    for (const [id, sl] of slots) {
      if (x >= sl.x - 40 && x <= sl.x + sl.w + 40 && y > sl.y - 200 && y < sl.y + 120) return id;
    }
    return null;
  }

  // The nearest active slot ahead of the player on the floor they stand on (in the direction they face).
  function slotAhead(p, layout) {
    let best = null;
    const feet = p.y + p.h;
    for (const [id, sl] of slots) {
      if (layout[id] === "none" || Math.abs(sl.y - feet) > 40) continue;
      const dist = p.face >= 0 ? sl.x - (p.x + p.w) : p.x - (sl.x + sl.w);
      if (dist >= -10 && (!best || dist < best.dist)) best = { id, dist };
    }
    return best;
  }

  // Called on every respawn.
  function newLife() { if (s) s.movedThisLife = false; }

  function tick(dt, p, layout) {
    if (!s) return;
    s.playTime += dt;
    const speed = Math.abs(p.vx);
    if (speed > 40) { s.moveTime += dt; s.moveDist += speed * dt; s.movedThisLife = true; }
    if (s.movedThisLife && p.grounded && speed < 20) {
      const a = slotAhead(p, layout);
      if (a && a.dist >= -10 && a.dist < 120) s.idleNearTraps += dt;
    }
  }

  function onJump(p, layout) {
    if (!s) return;
    s.jumps++;
    const a = slotAhead(p, layout);
    const under = slotAt(p.x + p.w / 2, p.y + p.h);
    if (a && a.dist <= 140) {
      s.edgeJumps++;
      if (a.dist < 25) s.lateJumps++;
    } else if (!under || layout[under] === "none") {
      s.flatJumps++;
    }
  }

  function onDeath(x, y, cause) {
    if (!s) return null;
    // Deaths to a slot trap count for that slot; anything else is the room's fixed tricks ("base").
    const isSlotTrap = cause && TRAP_TYPES[cause];
    const slot = (isSlotTrap && slotAt(x, y)) || "base";
    s.causes[cause || "trap"] = (s.causes[cause || "trap"] || 0) + 1;
    s.deaths++;
    s.deathsBySlot[slot] = (s.deathsBySlot[slot] || 0) + 1;
    s.lastDeath = slot;
    return { slot, count: s.deathsBySlot[slot], causeCount: s.causes[cause || "trap"] };
  }

  function stats() {
    return {
      avgSpeed: s.moveTime > 0 ? Math.round(s.moveDist / s.moveTime) : 0,
      moveRatio: s.playTime > 0 ? Math.round((s.moveTime / s.playTime) * 100) / 100 : 0,
      jumpsPerSec: s.playTime > 0 ? Math.round((s.jumps / s.playTime) * 100) / 100 : 0,
      jumps: s.jumps, flatJumps: s.flatJumps, edgeJumps: s.edgeJumps, lateJumps: s.lateJumps,
      idleNearTraps: Math.round(s.idleNearTraps * 10) / 10,
    };
  }

  // The payload for /api/trapmaster.
  function summary() {
    return { stats: stats(), deathsBySlot: { ...s.deathsBySlot }, causes: { ...s.causes }, deaths: s.deaths, lastDeath: s.lastDeath };
  }

  const labelOf = (type) => (TRAP_TYPES[type] ? TRAP_TYPES[type].label : "trap");

  return { startRoom, newLife, tick, onJump, onDeath, summary, slotAt, labelOf };
})();
