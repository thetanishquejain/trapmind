/*
 * trapmaster-client.js — the browser side of the Trap Master (the AI opponent).
 *
 * Three calls to /api/trapmaster, each with a local fallback so the game never waits forever:
 *   rebuild()  after you lose all 3 lives: a new trap layout aimed at your habits + a taunt.
 *   arm()      when you clear a room: plans the NEXT room around the habits it just saw + an intro line.
 *   react()    after EVERY death: plans the trap layout for the death after this one, plus brutal
 *              roasts about it. The game uses that plan on the next death, so nobody waits for the AI.
 *   roasts()   after your first death in a room: a pack of death roasts written for you (mixed into
 *              js/roasts.js).
 * If the server can't be reached (offline, opened as a file, timeout) the same rule-based planner
 * the server uses answers instead.
 */
const TrapMasterClient = (() => {
  const R = window.TrapRules;

  const HABIT_LINES = {
    rusher: "You sprint like the floor owes you money. Now it pops back.",
    jumps_late: "You always jump at the last second. The floor leaves first now.",
    hesitant: "You love standing still. So do my falling blocks.",
    jump_spammer: "You jump at everything. I hung spikes where your head goes.",
  };
  const ARM_LINES = {
    rusher: "I saw you sprint through the last room. Enjoy the spikes.",
    jumps_late: "Last-second jumper, right? The floors here leave early.",
    hesitant: "You like to stop and think. The blocks up there like that too.",
    jump_spammer: "Hop all you want. I hung spikes up there for you.",
  };

  async function post(body, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch("/api/trapmaster", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function localRebuild(roomId, layout, telemetry, diff) {
    const habits = R.detectHabits(telemetry.stats);
    const plan = R.planFallback(roomId, layout, telemetry.deathsBySlot, habits, diff);
    const mercy = plan.mercy.length ? ` I took out the trap at ${plan.mercy.join(", ")}. Don't thank me.` : "";
    return {
      layout: plan.layout,
      taunt: HABIT_LINES[plan.habit] || "I've been watching you. Try that again.",
      reason: (habits.some((h) => h.score > 0.15) ? `Your top habit: ${R.HABITS[plan.habit]}. I built the room around it.` : "You barely moved. I rebuilt the room on a hunch.") + mercy,
      habits, ai: false, sources: [],
    };
  }

  function localArm(roomId, telemetry, diff) {
    const habits = telemetry ? R.detectHabits(telemetry.stats) : [];
    const plan = R.armRoom(roomId, habits, diff);
    return {
      layout: plan.layout,
      line: plan.habit ? ARM_LINES[plan.habit] : R.roomById(roomId).tagline,
      habit: plan.habit, habits, ai: false,
    };
  }

  async function rebuild(roomId, layout, telemetry, rebuilds, diff) {
    try {
      const data = await post({ mode: "rebuild", room: roomId, layout, telemetry, rebuilds, diff }, 15000);
      const check = R.validateLayout(roomId, data.layout, diff);
      if (!check.ok) throw new Error(`bad layout from server: ${check.errors.join("; ")}`);
      return { ...data, layout: check.layout };
    } catch (err) {
      console.warn("[TrapMaster] rebuild: using local planner:", err.message);
      return localRebuild(roomId, layout, telemetry, diff);
    }
  }

  // Short timeout: this runs during the room-clear screen, so the player barely waits.
  async function arm(roomId, telemetry, diff) {
    try {
      const data = await post({ mode: "arm", room: roomId, telemetry, diff }, 4000);
      const check = R.validateLayout(roomId, data.layout, diff);
      if (!check.ok) throw new Error(`bad layout from server: ${check.errors.join("; ")}`);
      return { ...data, layout: check.layout };
    } catch (err) {
      console.warn("[TrapMaster] arm: using local planner:", err.message);
      return localArm(roomId, telemetry, diff);
    }
  }

  // Fire and forget: the lines join the roast pool when they arrive.
  async function roasts(roomId, telemetry, diff) {
    try {
      const data = await post({ mode: "roasts", room: roomId, telemetry, diff }, 10000);
      if (Array.isArray(data.roasts) && data.roasts.length) Roasts.setAiPack(data.roasts);
      return data;
    } catch (err) {
      console.warn("[TrapMaster] roasts: local lines only:", err.message);
      return { roasts: [], ai: false };
    }
  }

  // One request at a time; a death while one is in flight just uses the local reshuffle.
  let reacting = false;
  async function react(roomId, layout, telemetry, diff, death) {
    if (reacting) return null;
    reacting = true;
    try {
      const data = await post({ mode: "react", room: roomId, layout, telemetry, diff, death }, 7000);
      if (Array.isArray(data.roasts) && data.roasts.length) Roasts.setAiPack(data.roasts);
      if (!data.ai) return null;                 // the server only had the rule planner: local is the same
      const check = R.validateLayout(roomId, data.layout, diff);
      if (!check.ok) throw new Error(`bad layout from server: ${check.errors.join("; ")}`);
      return { ...data, layout: check.layout };
    } catch (err) {
      console.warn("[TrapMaster] react: local reshuffle only:", err.message);
      return null;
    } finally {
      reacting = false;
    }
  }

  return { rebuild, arm, roasts, react, localRebuild, localArm };
})();
