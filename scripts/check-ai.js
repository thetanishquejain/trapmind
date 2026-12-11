// Checks that the Trap Master can reach Gemini with your key, for all three AI jobs.
// Usage: put OPENROUTER_API_KEY=... and/or GEMINI_API_KEY=... in .env.local, then `npm run check-ai`.
// It prints what the AI answered (or why it fell back to the rule planner). The key is never printed.
const fs = require("fs");
for (const f of [".env.local", ".env"]) {
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const R = require("../js/trapmind-rules.js");
const api = require("../api/trapmaster.js");
const { hasKey, hasOpenRouter, OR_MODELS } = require("../api/_ai.js");
const gemini = require("../api/_gemini.js");

if (!hasKey()) {
  console.log("No OPENROUTER_API_KEY or GEMINI_API_KEY found (.env.local or environment). The game will use the rule planner.");
  process.exit(1);
}
if (hasOpenRouter()) console.log("OpenRouter key found. Models:", OR_MODELS.join(", "));
if (gemini.hasKey()) console.log("Gemini key found. Models:", gemini.MODELS.join(", "));

const telemetry = {
  stats: { avgSpeed: 150, moveRatio: 0.6, jumpsPerSec: 2.4, jumps: 36, flatJumps: 28, edgeJumps: 2, lateJumps: 0, idleNearTraps: 0 },
  deathsBySlot: { s1: 1, s3: 2, base: 0 }, causes: { spikes_pop: 2, floor_drop: 1 }, deaths: 3,
};
const call = (body) => new Promise((resolve) => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve(j); } };
  api({ method: "POST", body }, res);
});

(async () => {
  const jobs = [
    ["rebuild", { mode: "rebuild", room: 1, layout: R.ROOMS[0].defaultLayout, telemetry, rebuilds: 0 }],
    ["arm", { mode: "arm", room: 2, telemetry }],
    ["roasts", { mode: "roasts", room: 1, telemetry }],
  ];
  let ok = 0;
  for (const [name, body] of jobs) {
    const t0 = Date.now();
    const out = await call(body);
    const ms = Date.now() - t0;
    console.log(`\n[${name}] ${out.ai ? "AI (" + out.model + ")" : "RULE PLANNER (AI failed, see the error above)"} in ${ms} ms`);
    console.log(JSON.stringify({ ...out, habits: undefined }, null, 2));
    if (out.ai) ok++;
  }
  console.log(`\n${ok}/3 AI jobs answered by the AI.`);
  process.exit(ok === 3 ? 0 : 1);
})();
