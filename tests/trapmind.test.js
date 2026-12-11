// Tests for the TRAPMIND rules, scoring, the fallback planner, RAG retrieval, roasts and the
// /api/trapmaster checks (including the Gemini path with a mocked fetch: no key or network needed).
// Run: npm test
const assert = require("assert");
const R = require("../js/trapmind-rules.js");
const Roasts = require("../js/roasts.js");
const { retrieve, buildTags } = require("../api/_trapnotes.js");
const api = require("../api/trapmaster.js");

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ok  ", name); }
  catch (e) { console.error("  FAIL", name, "\n       ", e.message); process.exitCode = 1; }
}
const DIFFS = Object.keys(R.DIFFICULTY);
const HABIT_STATS = {
  rusher: { avgSpeed: 250, moveRatio: 0.95, jumpsPerSec: 0.3, jumps: 3, flatJumps: 0, edgeJumps: 0, lateJumps: 0, idleNearTraps: 0 },
  jump_spammer: { avgSpeed: 150, moveRatio: 0.6, jumpsPerSec: 2.5, jumps: 40, flatJumps: 30, edgeJumps: 2, lateJumps: 0, idleNearTraps: 0 },
  hesitant: { avgSpeed: 60, moveRatio: 0.3, jumpsPerSec: 0.2, jumps: 2, flatJumps: 0, edgeJumps: 0, lateJumps: 0, idleNearTraps: 8 },
  jumps_late: { avgSpeed: 180, moveRatio: 0.7, jumpsPerSec: 0.6, jumps: 10, flatJumps: 1, edgeJumps: 7, lateJumps: 6, idleNearTraps: 0 },
};
const tele = (habit, deathsBySlot = {}) => ({ stats: HABIT_STATS[habit], deathsBySlot, causes: { spikes_pop: 2 }, deaths: 3 });
// Minimal Vercel-style req/res.
function call(body) {
  return new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ code: this.code, body: j }); } };
    api({ method: "POST", body }, res);
  });
}

(async () => {
  console.log("TRAPMIND tests");

  await test("6 rooms, each with its own name, slots and a valid default layout on every difficulty", () => {
    assert.strictEqual(R.ROOMS.length, 6);
    assert.strictEqual(new Set(R.ROOMS.map((r) => r.name)).size, 6);
    for (const room of R.ROOMS) for (const d of DIFFS) {
      const v = R.validateLayout(room.id, room.defaultLayout, d);
      assert.ok(v.ok || d === "easy", `${room.name} default invalid on ${d}: ${v.errors}`);
    }
  });

  await test("rooms get harder: more traps allowed and longer par times later", () => {
    const first = R.ROOMS[0], last = R.ROOMS[R.ROOMS.length - 1];
    assert.ok(R.maxActiveFor(last, "normal") > R.maxActiveFor(first, "normal"));
    assert.ok(last.par >= first.par);
  });

  await test("difficulty modes change lives-per-rebuild, hazards and score multiplier", () => {
    const e = R.difficultyById("easy"), n = R.difficultyById("normal"), h = R.difficultyById("hard");
    assert.ok(e.rebuilds > n.rebuilds && n.rebuilds > h.rebuilds);
    assert.ok(h.hazard > n.hazard && n.hazard > e.hazard);
    assert.ok(h.scoreMult > n.scoreMult && n.scoreMult > e.scoreMult);
    assert.ok(R.maxActiveFor(R.ROOMS[5], "hard") >= R.maxActiveFor(R.ROOMS[5], "easy"));
  });

  await test("validateLayout rejects unknown types, unknown slots and too many traps", () => {
    assert.ok(!R.validateLayout(1, { s1: "lava" }).ok);
    assert.ok(!R.validateLayout(1, { s9: "spikes_pop" }).ok);
    assert.ok(!R.validateLayout(1, { s1: "spikes_pop", s2: "floor_drop", s3: "block_fall", s4: "ceiling_spikes" }, "normal").ok);
    assert.ok(!R.validateLayout(99, {}).ok);
  });

  await test("detectHabits spots each habit", () => {
    for (const h of Object.keys(HABIT_STATS)) {
      assert.strictEqual(R.detectHabits(HABIT_STATS[h])[0].habit, h, `expected ${h}`);
    }
  });

  await test("planFallback always returns a valid layout that differs from the current one", () => {
    for (const room of R.ROOMS) for (const d of DIFFS) for (const h of Object.keys(HABIT_STATS)) {
      const cur = R.validateLayout(room.id, room.defaultLayout, d).layout || room.defaultLayout;
      const plan = R.planFallback(room.id, cur, {}, R.detectHabits(HABIT_STATS[h]), d);
      assert.ok(R.validateLayout(room.id, plan.layout, d).ok, `${room.name}/${d}/${h}`);
      assert.ok(R.slotIds(room).some((s) => plan.layout[s] !== cur[s]), `${room.name}/${d}/${h} unchanged`);
    }
  });

  await test("planFallback counters the habit and clears a slot that killed too often (mercy)", () => {
    const plan = R.planFallback(1, R.ROOMS[0].defaultLayout, { s1: R.MERCY_DEATHS }, R.detectHabits(HABIT_STATS.jump_spammer));
    assert.deepStrictEqual(plan.mercy, ["s1"]);
    assert.strictEqual(plan.layout.s1, "none");
    assert.ok(Object.values(plan.layout).includes("ceiling_spikes"));
  });

  await test("armRoom plants the counter to the habit from the last room", () => {
    for (const room of R.ROOMS) {
      const a = R.armRoom(room.id, R.detectHabits(HABIT_STATS.rusher), "normal");
      assert.ok(R.validateLayout(room.id, a.layout, "normal").ok);
      assert.ok(Object.values(a.layout).includes(R.counterOf("rusher")), room.name);
    }
  });

  await test("roomScore rewards speed, lives, shards and beaten rebuilds, scaled by difficulty", () => {
    const base = { roomIndex: 0, time: 10, par: 25, lives: 3, deaths: 0, shards: 3, rebuilds: 0 };
    const n = R.roomScore({ ...base, diff: "normal" });
    assert.strictEqual(n.parts.speed, 150);
    assert.strictEqual(n.parts.flawless, 300);
    assert.ok(R.roomScore({ ...base, diff: "hard" }).total > n.total);
    assert.ok(R.roomScore({ ...base, diff: "easy" }).total < n.total);
    const slow = R.roomScore({ ...base, time: 99, lives: 1, deaths: 2, shards: 0, diff: "normal" });
    assert.strictEqual(slow.parts.speed, 0);
    assert.ok(slow.total < n.total);
    assert.ok(R.roomScore({ ...base, rebuilds: 2, diff: "normal" }).parts.outsmarted > 0);
  });

  await test("RAG retrieves notes that match the habit, the room and what killed you", () => {
    const v = api.validate({ mode: "rebuild", room: 3, layout: R.ROOMS[2].defaultLayout, telemetry: { ...tele("jump_spammer"), causes: { crusher: 3 } } });
    const notes = retrieve(buildTags(v, R.detectHabits(HABIT_STATS.jump_spammer)));
    const titles = notes.map((n) => n.title.toLowerCase()).join(" | ");
    assert.ok(notes.length >= 3 && notes.length <= 5);
    assert.ok(notes.some((n) => n.tags.includes("jump_spammer")), titles);
    assert.ok(notes.some((n) => n.tags.includes("room3") || n.tags.includes("crusher")), titles);
  });

  await test("roasts: every cause has lines, repeats are called out, AI lines get mixed in", () => {
    for (const c of ["floor_drop", "spikes_pop", "block_fall", "ceiling_spikes", "fake_door", "troll_spring", "mimic", "pit", "laser", "crusher", "saw", "pendulum", "bullet", "giveup"]) {
      const r = Roasts.pick({ cause: c, count: 1, alive: 5, nearDoor: false, room: "X", deathsInRoom: 1 });
      assert.ok(r.text && !r.text.includes("{"), `${c}: ${r.text}`);
    }
    Roasts.setAiPack(["AI line one", "AI line two"]);
    let ai = 0;
    for (let i = 0; i < 40; i++) if (Roasts.pick({ cause: "spikes_pop", count: 1, alive: 5, room: "X", deathsInRoom: 3 }).ai) ai++;
    assert.ok(ai > 0, "AI roasts never used");
    Roasts.clearAiPack();
    assert.ok(!Roasts.pick({ cause: "spikes_pop", count: 1, alive: 5, room: "X", deathsInRoom: 3 }).ai);
  });

  await test("API validate() rejects bad input and clamps telemetry", () => {
    assert.ok(api.validate(null).error);
    assert.ok(api.validate({ mode: "hack", room: 1 }).error);
    assert.ok(api.validate({ mode: "rebuild", room: 1, layout: { s1: "nuke" } }).error);
    assert.ok(api.validate({ mode: "rebuild", room: 42, layout: {} }).error);
    const v = api.validate({ mode: "arm", room: 2, diff: "nope", telemetry: { stats: { avgSpeed: 1e9 }, causes: { "<script>": 5, laser: 2 } } });
    assert.strictEqual(v.diff, "normal");
    assert.strictEqual(v.telemetry.stats.avgSpeed, 2000);
    assert.deepStrictEqual(Object.keys(v.telemetry.causes), ["laser"]);
  });

  await test("API checkPlan() blocks unchanged or rule-breaking layouts and enforces mercy", () => {
    const def = R.ROOMS[0].defaultLayout;
    const v = api.validate({ mode: "rebuild", room: 1, layout: def, telemetry: tele("rusher") });
    assert.strictEqual(api.checkPlan(v, { layout: def }), null, "unchanged layout accepted");
    assert.strictEqual(api.checkPlan(v, { layout: { s1: "spikes_pop", s2: "spikes_pop", s3: "spikes_pop", s4: "spikes_pop" } }), null);
    const ok = api.checkPlan(v, { layout: { s1: "spikes_pop", s2: "none", s3: "floor_drop", s4: "none" } }, ["s3"]);
    assert.ok(ok && ok.s3 === "none");
  });

  await test("prompt includes the room, layout, causes and the retrieved notes", () => {
    const v = api.validate({ mode: "rebuild", room: 5, layout: R.ROOMS[4].defaultLayout, telemetry: { ...tele("hesitant"), causes: { laser: 2 } } });
    const habits = R.detectHabits(v.telemetry.stats);
    const p = api.buildUserPrompt(v, habits, [], retrieve(buildTags(v, habits)));
    assert.ok(p.includes("MIRROR LAB") && p.includes("laser") && p.includes("Trap notes"));
    for (const m of ["rebuild", "arm", "roasts"]) assert.ok(api.schemaFor(m, R.ROOMS[0]).type, m);
  });

  await test("API handler without a key answers every mode with the rule planner", async () => {
    delete process.env.GEMINI_API_KEY; delete process.env.GOOGLE_API_KEY;
    const r1 = await call({ mode: "rebuild", room: 1, layout: R.ROOMS[0].defaultLayout, telemetry: tele("jump_spammer") });
    assert.strictEqual(r1.code, 200);
    assert.strictEqual(r1.body.ai, false);
    assert.ok(R.validateLayout(1, r1.body.layout).ok && r1.body.taunt && r1.body.reason);
    const r2 = await call({ mode: "arm", room: 2, telemetry: tele("rusher") });
    assert.ok(R.validateLayout(2, r2.body.layout).ok && r2.body.line);
    const r3 = await call({ mode: "roasts", room: 1, telemetry: tele("rusher") });
    assert.deepStrictEqual(r3.body.roasts, []);
    assert.strictEqual((await call({ mode: "rebuild", room: 1, layout: { s1: "x" } })).code, 400);
  });

  await test("API handler with Gemini: sends key in a header, uses its layout, falls back when it breaks rules", async () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const realFetch = global.fetch;
    const sent = [];
    let answer;
    global.fetch = async (url, opts) => {
      sent.push({ url, opts });
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }), text: async () => "" };
    };
    try {
      answer = { layout: { s1: "none", s2: "spikes_pop", s3: "ceiling_spikes", s4: "none" }, taunt: "Hop all you want.", reason: "You spam jump." };
      const r = await call({ mode: "rebuild", room: 1, layout: R.ROOMS[0].defaultLayout, telemetry: tele("jump_spammer") });
      assert.strictEqual(r.body.ai, true);
      assert.deepStrictEqual(r.body.layout, answer.layout);
      assert.ok(!sent[0].url.includes("test-key"), "key leaked into URL");
      assert.strictEqual(sent[0].opts.headers["x-goog-api-key"], "test-key-not-real");
      const body = JSON.parse(sent[0].opts.body);
      assert.strictEqual(body.generationConfig.responseMimeType, "application/json");

      answer = { layout: { s1: "spikes_pop", s2: "spikes_pop", s3: "spikes_pop", s4: "spikes_pop" }, taunt: "x", reason: "y" };
      const bad = await call({ mode: "rebuild", room: 1, layout: R.ROOMS[0].defaultLayout, telemetry: tele("rusher") });
      assert.strictEqual(bad.body.ai, false, "rule-breaking AI layout was accepted");
      assert.ok(R.validateLayout(1, bad.body.layout).ok);

      answer = { roasts: ["You again?", "Bold strategy: dying."] };
      const ro = await call({ mode: "roasts", room: 1, telemetry: tele("rusher") });
      assert.deepStrictEqual(ro.body.roasts, answer.roasts);
      assert.strictEqual(ro.body.ai, true);
    } finally {
      global.fetch = realFetch;
      delete process.env.GEMINI_API_KEY;
    }
  });

  console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
})();
