/*
 * /api/trapmaster — the AI Trap Master (Vercel serverless function).
 *
 * Called when the player loses all 3 lives in a room. Flow:
 *   browser telemetry -> validate -> detect habits -> RAG: retrieve trap notes -> Claude plans a
 *   new trap layout + taunt (structured JSON output) -> validate the layout against the room rules
 *   -> enforce mercy -> { layout, taunt, reason, ai: true, sources }.
 *
 * If there's no API key, Claude errors, or Claude returns a layout that breaks the rules, the
 * rule-based planner (js/trapmind-rules.js) answers instead (ai: false), so the game never breaks.
 * The API key only ever lives on the server (Vercel env var ANTHROPIC_API_KEY).
 */
const Anthropic = require("@anthropic-ai/sdk");
const Rules = require("../js/trapmind-rules.js");
const { buildTags, retrieve } = require("./_trapnotes.js");

const MODEL = process.env.TRAPMASTER_MODEL || "claude-opus-5-5";
const SLOTS = Object.keys(Rules.SLOT_X);
const PLAYABLE = Rules.TYPE_IDS;

const SYSTEM_PROMPT = `You are the Trap Master, the smug AI warden of TRAPMIND, a rage-bait trap platformer.
A prisoner runs left to right through a room toward the exit door. The floor has 4 trap slots (s1..s4, left to right).
The prisoner just lost all 3 lives in this room. Your job: redesign the room's traps to beat THIS player's habits, then taunt them.

Rules you must follow:
1. Each slot holds exactly one trap type from this list: ${PLAYABLE.join(", ")}. "none" means a safe floor.
2. The number of non-"none" slots must be within the room's min and max.
3. Any slot listed under "mercy" must be "none" (it has killed the player too often; a stuck player quits).
4. Counter the player's strongest habit, using the trap notes. Prefer slots where the player has not died yet (surprise).
5. Change at least one slot from the current layout.
6. taunt: one short in-character line, at most 18 words, mocking a habit or death the data actually shows. Family friendly.
7. reason: one plain sentence (at most 25 words) telling the player what you changed and why, as a smug hint.
8. Never invent facts that are not in the data or notes.`;

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    layout: {
      type: "object",
      properties: Object.fromEntries(SLOTS.map((s) => [s, { type: "string", enum: PLAYABLE }])),
      required: SLOTS,
      additionalProperties: false,
    },
    taunt: { type: "string" },
    reason: { type: "string" },
  },
  required: ["layout", "taunt", "reason"],
  additionalProperties: false,
};

const num = (v, max) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0);

// Only accept the exact shape the game sends; everything else is dropped or clamped.
function validate(body) {
  if (!body || typeof body !== "object") return { error: "Missing JSON body" };
  const room = Rules.roomById(body.room);
  if (!room) return { error: "Invalid room" };
  const cur = Rules.validateLayout(room.id, body.layout);
  if (!cur.ok) return { error: "Invalid layout" };
  const t = body.telemetry && typeof body.telemetry === "object" ? body.telemetry : {};
  const st = t.stats && typeof t.stats === "object" ? t.stats : {};
  const deathsBySlot = {};
  for (const k of [...SLOTS, "base"]) deathsBySlot[k] = Math.round(num((t.deathsBySlot || {})[k], 999));
  return {
    room: room.id,
    roomDef: room,
    layout: cur.layout,
    rebuilds: Math.round(num(body.rebuilds, 10)),
    telemetry: {
      stats: {
        avgSpeed: num(st.avgSpeed, 2000), moveRatio: num(st.moveRatio, 1), jumpsPerSec: num(st.jumpsPerSec, 50), jumps: num(st.jumps, 9999), flatJumps: num(st.flatJumps, 9999),
        edgeJumps: num(st.edgeJumps, 9999), lateJumps: num(st.lateJumps, 9999), idleNearTraps: num(st.idleNearTraps, 9999),
      },
      deathsBySlot,
      deaths: Math.round(num(t.deaths, 9999)),
    },
  };
}

function buildUserPrompt(v, habits, mercy, notes) {
  const ref = notes.map((n) => `- ${n.title}: ${n.text} (sample taunt: "${n.line}")`).join("\n") || "- (none)";
  const habitText = habits.map((h) => `${h.habit} ${h.score} (${Rules.HABITS[h.habit]})`).join("; ");
  return `Room ${v.room} of ${Rules.ROOMS.length}: ${v.roomDef.name}. Allowed active traps: min ${v.roomDef.minActive}, max ${v.roomDef.maxActive}.
This is rebuild number ${v.rebuilds + 1} of ${Rules.MAX_REBUILDS} for this room.
Current layout: ${JSON.stringify(v.layout)}
Deaths by slot ("base" = fixed room tricks): ${JSON.stringify(v.telemetry.deathsBySlot)} (total ${v.telemetry.deaths})
Player stats: ${JSON.stringify(v.telemetry.stats)}
Habit scores (0-1, strongest first): ${habitText}
Mercy slots (must be "none"): ${mercy.length ? mercy.join(", ") : "none"}

Trap notes:
${ref}

Design the new layout, taunt and reason.`;
}

// Enforce the rules on Claude's answer. Returns the fixed layout or null if it can't be used.
function checkPlan(v, plan, mercy) {
  if (!plan || !plan.layout) return null;
  const layout = { ...plan.layout };
  for (const s of mercy) layout[s] = "none";
  const res = Rules.validateLayout(v.room, layout);
  if (!res.ok) return null;
  if (SLOTS.every((s) => res.layout[s] === v.layout[s])) return null; // must change something
  return res.layout;
}

async function askClaude(system, user) {
  const client = new Anthropic({ timeout: 12000, maxRetries: 1 });
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 2000,
    system,
    output_config: { effort: "low", format: { type: "json_schema", schema: OUTPUT_SCHEMA } },
    messages: [{ role: "user", content: user }],
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined the request");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return JSON.parse(text);
}

const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }

  const v = validate(body);
  if (v.error) return res.status(400).json({ error: v.error });

  const habits = Rules.detectHabits(v.telemetry.stats);
  const fallback = Rules.planFallback(v.room, v.layout, v.telemetry.deathsBySlot, habits);
  const mercy = fallback.mercy;
  const notes = retrieve(buildTags(v, habits, mercy));
  const sources = notes.map((n) => n.title);

  const ruleAnswer = () => {
    const note = notes.find((n) => n.tags.includes(fallback.habit)) || notes[0];
    return {
      layout: fallback.layout,
      taunt: note ? note.line : "I've been watching you. Try that again.",
      reason: `Your top habit: ${Rules.HABITS[fallback.habit]}. I built the room around it.` +
        (mercy.length ? ` Slot ${mercy.join(", ")} is cleared. Consider it charity.` : ""),
      habits, sources, ai: false,
    };
  };

  if (!process.env.ANTHROPIC_API_KEY) return res.status(200).json(ruleAnswer());

  try {
    const plan = await askClaude(SYSTEM_PROMPT, buildUserPrompt(v, habits, mercy, notes));
    const layout = checkPlan(v, plan, mercy);
    if (!layout) throw new Error(`layout broke the rules: ${JSON.stringify(plan && plan.layout)}`);
    return res.status(200).json({
      layout, taunt: clip(plan.taunt, 160), reason: clip(plan.reason, 220), habits, sources, ai: true,
    });
  } catch (err) {
    console.error("Trap Master fallback:", err.message);
    return res.status(200).json(ruleAnswer());
  }
};

// Exposed for tests and the AI logic document.
module.exports.validate = validate;
module.exports.buildUserPrompt = buildUserPrompt;
module.exports.checkPlan = checkPlan;
module.exports.SYSTEM_PROMPT = SYSTEM_PROMPT;
module.exports.OUTPUT_SCHEMA = OUTPUT_SCHEMA;
