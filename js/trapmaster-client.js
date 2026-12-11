/*
 * trapmaster-client.js — the browser side of the Trap Master.
 *
 * rebuild(): sends the telemetry summary to /api/trapmaster and returns a new trap layout + taunt.
 * If the server can't be reached (offline, opened as a file, timeout) it uses the same rule-based
 * planner the server falls back to, so the game never gets stuck waiting for the AI.
 */
const TrapMasterClient = (() => {
  const R = window.TrapRules;
  const TIMEOUT_MS = 15000;

  const HABIT_LINES = {
    rusher: "You sprint like the floor owes you money. Now it pops back.",
    jumps_late: "You always jump at the last second. The floor leaves first now.",
    hesitant: "You love standing still before a trap. So do my ceilings.",
    jump_spammer: "You jump at everything. I hung spikes where your head goes.",
  };

  function localPlan(roomId, layout, telemetry) {
    const habits = R.detectHabits(telemetry.stats);
    const plan = R.planFallback(roomId, layout, telemetry.deathsBySlot, habits);
    const mercy = plan.mercy.length ? ` I took out the trap at ${plan.mercy.join(", ")}. Don't thank me.` : "";
    return {
      layout: plan.layout,
      taunt: HABIT_LINES[plan.habit] || "I've been watching you. Try that again.",
      reason: `Top habit: ${plan.habit.replace("_", " ")}.${mercy}`,
      habits, ai: false, sources: [],
    };
  }

  async function rebuild(roomId, layout, telemetry, rebuilds) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch("/api/trapmaster", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ room: roomId, layout, telemetry, rebuilds }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const check = R.validateLayout(roomId, data.layout);
      if (!check.ok) throw new Error(`bad layout from server: ${check.errors.join("; ")}`);
      return { ...data, layout: check.layout };
    } catch (err) {
      console.warn("[TrapMaster] using local planner:", err.message);
      return localPlan(roomId, layout, telemetry);
    } finally {
      clearTimeout(timer);
    }
  }

  return { rebuild, localPlan };
})();
