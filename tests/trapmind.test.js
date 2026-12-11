// Tests for the TRAPMIND rules, the fallback planner, RAG retrieval and the /api/trapmaster checks.
// Run: npm test   (no API key needed: the API test runs the rule-planner path)
const assert = require("assert");
const R = require("../js/trapmind-rules.js");
const { retrieve, buildTags } = require("../api/_trapnotes.js");
const api = require("../api/trapmaster.js");

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ok  ", name); }
  catch (e) { console.error("  FAIL", name, "\n       ", e.message); process.exitCode = 1; }
}

(async () => {
  await test("every room's default layout is valid", () => {
    for (const room of R.ROOMS) assert.ok(R.validateLayout(room.id, room.defaultLayout).ok, room.name);
  });

  await test("validateLayout rejects unknown types, unknown slots and too many traps", () => {
    assert.ok(!R.validateLayout(1, { s1: "lava", s2: "none", s3: "none", s4: "none" }).ok);
    assert.ok(!R.validateLayout(1, { s1: "none", s2: "none", s3: "none", s4: "none", s9: "none" }).ok);
    assert.ok(!R.validateLayout(1, { s1: "spikes_pop", s2: "spikes_pop", s3: "spikes_pop", s4: "none" }).ok); // room 1 max 2
  });

  await test("detectHabits spots a rusher and a jump spammer", () => {
    assert.strictEqual(R.detectHabits({ moveRatio: 0.97, jumpsPerSec: 0.3, jumps: 2 })[0].habit, "rusher");
    assert.strictEqual(R.detectHabits({ moveRatio: 0.97, jumpsPerSec: 2.5, jumps: 20 })[0].habit, "jump_spammer");
    assert.strictEqual(R.detectHabits({ moveRatio: 0.4, idleNearTraps: 4, jumps: 2 })[0].habit, "hesitant");
    assert.strictEqual(R.detectHabits({ moveRatio: 0.7, jumpsPerSec: 0.5, jumps: 6, edgeJumps: 5, lateJumps: 5 })[0].habit, "jumps_late");
  });

  await test("planFallback always returns a valid layout for every room and habit", () => {
    for (const room of R.ROOMS) for (const habit of Object.keys(R.HABITS)) {
      const plan = R.planFallback(room.id, room.defaultLayout, { s1: 1 }, [{ habit, score: 0.9 }]);
      const check = R.validateLayout(room.id, plan.layout);
      assert.ok(check.ok, `${room.name}/${habit}: ${check.errors}`);
    }
  });

  await test("planFallback uses the counter trap and applies mercy", () => {
    const plan = R.planFallback(1, { s1: "floor_drop", s2: "none", s3: "spikes_pop", s4: "none" },
      { s1: 5 }, [{ habit: "hesitant", score: 0.8 }]);
    assert.strictEqual(plan.layout.s1, "none");                 // mercy cleared the killer slot
    assert.ok(Object.values(plan.layout).includes("block_fall")); // counter to "hesitant"
  });

  await test("RAG retrieves notes that match the player's habit", () => {
    const notes = retrieve(["jumps_late", "rebuild", "first"]);
    assert.ok(notes.some((n) => n.id === "floor_drop" || n.id === "h-late"));
  });

  await test("API validate() rejects bad input", () => {
    assert.ok(api.validate(null).error);
    assert.ok(api.validate({ room: 99 }).error);
    assert.ok(api.validate({ room: 1, layout: { s1: "lava" } }).error);
  });

  await test("API checkPlan() blocks unchanged or rule-breaking layouts and enforces mercy", () => {
    const v = api.validate({ room: 1, layout: R.ROOMS[0].defaultLayout, telemetry: {} });
    assert.strictEqual(api.checkPlan(v, { layout: R.ROOMS[0].defaultLayout }, []), null);
    assert.strictEqual(api.checkPlan(v, { layout: { s1: "spikes_pop", s2: "spikes_pop", s3: "spikes_pop", s4: "none" } }, []), null);
    const fixed = api.checkPlan(v, { layout: { s1: "floor_drop", s2: "block_fall", s3: "none", s4: "none" } }, ["s1"]);
    assert.deepStrictEqual(fixed, { s1: "none", s2: "block_fall", s3: "none", s4: "none" });
  });

  await test("API handler answers with the rule planner when there is no key", async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    let out = null, code = 0;
    const res = { status(c) { code = c; return this; }, json(o) { out = o; } };
    await api({ method: "POST", body: { room: 2, layout: R.ROOMS[1].defaultLayout, rebuilds: 0,
      telemetry: { stats: { avgSpeed: 260, moveRatio: 0.95, jumpsPerSec: 0.4, jumps: 4, flatJumps: 0, edgeJumps: 3, lateJumps: 1, idleNearTraps: 0 },
        deathsBySlot: { s1: 2, s2: 1 }, deaths: 3 } } }, res);
    if (saved) process.env.ANTHROPIC_API_KEY = saved;
    assert.strictEqual(code, 200);
    assert.strictEqual(out.ai, false);
    assert.ok(R.validateLayout(2, out.layout).ok);
    assert.ok(out.taunt && out.reason && out.sources.length);
  });

  console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
})();
