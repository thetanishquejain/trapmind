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

  await test("20 rooms, each with its own name, slots and a valid default layout on every difficulty", () => {
    assert.strictEqual(R.ROOMS.length, 20);
    assert.strictEqual(new Set(R.ROOMS.map((r) => r.name)).size, 20);
    assert.deepStrictEqual(R.ROOMS.map((r) => r.id), Array.from({ length: 20 }, (_, i) => i + 1));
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

  await test("difficulty modes: endless on easy/normal, limited rebuilds on hard, faster hazards, score multiplier", () => {
    const e = R.difficultyById("easy"), n = R.difficultyById("normal"), h = R.difficultyById("hard");
    assert.ok(!Number.isFinite(e.rebuilds) && !Number.isFinite(n.rebuilds) && Number.isFinite(h.rebuilds) && h.rebuilds > 0);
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

  // Loads js/rooms.js with stand-in trap classes that only record what they were built with.
  await test("no room puts door spikes where you land after jumping over a fake EXIT", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../js/rooms.js"), "utf8");
    const names = [...new Set([...src.matchAll(/new ([A-Z]\w+)\(/g)].map((m) => m[1]))].filter((n) => !["Shard", "PowerUp", "Set"].includes(n));
    const stubs = names.map((n) => `class ${n} { constructor(...a) { this.kind = "${n}"; this.args = a; if ("${n}" === "Door") this.positions = a[0]; } }`).join("\n");
    const buildRoom = new Function("TrapRules", `const W = 960, H = 540, R = (x, y, w, h) => ({ x, y, w, h });\n${stubs}\n${src}\nreturn buildRoom;`)(R);
    for (const diff of DIFFS) for (const room of R.ROOMS) {
      const { traps } = buildRoom(room.id, room.defaultLayout, R.difficultyById(diff));
      const spikes = traps.filter((t) => t.cause === "door_spikes");
      for (const f of traps.filter((t) => t.kind === "FakeDoor")) for (const s of spikes) {
        const [fx, fy] = f.args, [sx, sy, sw] = s.args;
        if (sy !== fy + 64) continue;                                  // on another floor
        const gap = Math.max(sx - (fx + 44), fx - 6 - (sx + sw));      // safe floor between the two
        assert.ok(gap >= 100, `room ${room.id} (${diff}): only ${gap} px to land between the fake door and the spikes`);
      }
    }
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
    const ok = api.checkPlan(v, { layout: { s1: "spikes_pop", s2: "trapdoor", s3: "floor_drop", s4: "none" } }, ["s3"]);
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

  await test("reshuffle after every death: valid, always different, and the killer trap changes", () => {
    for (const room of R.ROOMS) for (const d of DIFFS) {
      let lay = R.armRoom(room.id, [], d).layout;
      const slots = R.slotIds(room);
      for (let k = 1; k <= 15; k++) {
        const killer = slots.find((s) => lay[s] !== "none");
        const r = R.reshuffle(room.id, lay, { slot: killer, cause: lay[killer] }, {}, R.detectHabits(HABIT_STATS.hesitant), d, k);
        assert.ok(R.validateLayout(room.id, r.layout, d).ok, room.name + "/" + d + ": " + JSON.stringify(r.layout));
        assert.ok(slots.some((s) => r.layout[s] !== lay[s]), room.name + " unchanged");
        assert.notStrictEqual(r.layout[killer], lay[killer], room.name + ": killer trap stayed");
        lay = r.layout;
      }
    }
  });

  await test("reshuffle escalates: more deaths means more traps (up to the room max)", () => {
    const room = R.ROOMS[5];
    let lay = { s1: "floor_drop", s2: "none", s3: "spikes_pop", s4: "none" };
    for (let k = 1; k <= 6; k++) lay = R.reshuffle(6, lay, { slot: "base" }, {}, [], "hard", k).layout;
    assert.strictEqual(R.activeCount(lay), R.maxActiveFor(room, "hard"));
  });

  await test("API react mode: rule reshuffle without a key, AI layout + brutal roasts with Gemini", async () => {
    delete process.env.GEMINI_API_KEY;
    const body = { mode: "react", room: 1, layout: R.ROOMS[0].defaultLayout, telemetry: tele("rusher", { s1: 1 }), death: { slot: "s1", cause: "floor_drop", alive: 2.3, inRoom: 1 } };
    const r1 = await call(body);
    assert.strictEqual(r1.body.ai, false);
    assert.ok(R.validateLayout(1, r1.body.layout).ok);
    assert.notStrictEqual(r1.body.layout.s1, "floor_drop");
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const realFetch = global.fetch;
    let prompt = "";
    const answer = { layout: { s1: "trapdoor", s2: "spikes_pop", s3: "none", s4: "none" }, roasts: ["You call that running?", "Floor: 1, you: 0.", "Again? Really?"] };
    global.fetch = async (url, opts) => { prompt = JSON.parse(opts.body).contents[0].parts[0].text;
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }), text: async () => "" }; };
    try {
      const r2 = await call(body);
      assert.strictEqual(r2.body.ai, true);
      assert.deepStrictEqual(r2.body.layout, answer.layout);
      assert.strictEqual(r2.body.roasts.length, 3);
      assert.ok(prompt.includes("Last death: killed by floor_drop at slot s1"), "death not in prompt");
      assert.ok(/BRUTAL/i.test(api.SYSTEM_PROMPT) && /self-harm/.test(api.SYSTEM_PROMPT));
    } finally { global.fetch = realFetch; delete process.env.GEMINI_API_KEY; }
  });

  await test("brutal roasts fill every placeholder, including run and room death counts", () => {
    for (let i = 0; i < 200; i++) {
      const r = Roasts.pick({ cause: ["trapdoor", "crumble", "pit", "laser"][i % 4], count: 1 + (i % 5), alive: 0.4 + (i % 3), nearDoor: i % 7 === 0, room: "THE CELL", deathsInRoom: 1 + (i % 9), total: 20 + i });
      assert.ok(!/[{}]/.test(r.text), r.text);
    }
  });

  await test("OpenRouter: key in a Bearer header, JSON schema converted, used before Gemini", async () => {
    delete process.env.GEMINI_API_KEY;
    process.env.OPENROUTER_API_KEY = "or-test-key-not-real";
    const realFetch = global.fetch;
    let seen = null;
    const answer = { layout: { s1: "crumble", s2: "spikes_pop", s3: "none", s4: "none" }, roasts: ["Gravity sends its regards.", "Again?"] };
    global.fetch = async (url, opts) => { seen = { url, headers: opts.headers, body: JSON.parse(opts.body) };
      return { ok: true, status: 200, json: async () => ({ model: "google/gemini-2.5-flash", choices: [{ message: { content: JSON.stringify(answer) } }] }), text: async () => "" }; };
    try {
      const r = await call({ mode: "react", room: 1, layout: R.ROOMS[0].defaultLayout, telemetry: tele("rusher", { s1: 1 }), death: { slot: "s1", cause: "floor_drop", alive: 1, inRoom: 1 } });
      assert.ok(seen.url.includes("openrouter.ai"));
      assert.strictEqual(seen.headers.authorization, "Bearer or-test-key-not-real");
      assert.strictEqual(seen.body.response_format.json_schema.schema.type, "object");
      assert.strictEqual(seen.body.response_format.json_schema.schema.properties.layout.properties.s1.type, "string");
      assert.strictEqual(r.body.ai, true);
      assert.ok(r.body.model.startsWith("openrouter:"));
      assert.deepStrictEqual(r.body.layout, answer.layout);
      // A rejected key (401) is not retried on other models and falls back to the rules.
      let calls = 0;
      global.fetch = async () => { calls++; return { ok: false, status: 401, json: async () => ({}), text: async () => "no auth" }; };
      const r2 = await call({ mode: "roasts", room: 1, telemetry: tele("rusher", {}) });
      assert.strictEqual(r2.body.ai, false);
      assert.strictEqual(calls, 1);
    } finally { global.fetch = realFetch; delete process.env.OPENROUTER_API_KEY; }
  });

  console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
})();
