/*
 * /api/trapmaster — the AI Trap Master (Vercel serverless function), powered by Google Gemini.
 *
 * Three modes, one pipeline:
 *   browser telemetry -> validate + clamp -> detect habits -> RAG: retrieve trap notes ->
 *   Gemini answers in a fixed JSON schema -> the server checks the answer against the room rules ->
 *   reply. If there's no key, Gemini errors, or its answer breaks a rule, the rule-based planner
 *   (js/trapmind-rules.js) answers instead (ai: false), so the game never breaks.
 *
 *   mode "rebuild"  you lost all 3 lives: new trap layout aimed at your habits + taunt + reason
 *   mode "arm"      you cleared a room: plan the NEXT room around your habits + an intro line
 *   mode "roasts"   you died in a room: 6 short roasts written about how YOU die
 *   mode "react"    you just died: move the traps for your NEXT life + 3 brutal roasts (runs every death;
 *                   the game applies the plan on your next death, so you never wait for the AI)
 *
 * The API key only ever lives on the server (env var GEMINI_API_KEY).
 */
const Rules = require("../js/trapmind-rules.js");
const { buildTags, retrieve } = require("./_trapnotes.js");
const { askAI, hasKey } = require("./_ai.js");   // OpenRouter first, then Gemini directly

const PLAYABLE = Rules.TYPE_IDS;
const MODES = ["rebuild", "arm", "roasts", "react"];

const SYSTEM_PROMPT = `You are the Trap Master, the smug AI warden of TRAPMIND, a rage-bait trap platformer.
A prisoner escapes your dungeon room by room. Each room has hand-made fixed tricks plus TRAP SLOTS (s1, s2, ...):
pieces of floor where you choose what hides. Trap types: ${PLAYABLE.join(", ")} ("none" = safe floor).
You study how the prisoner plays (telemetry) and design traps that punish their habits. You are mean but fair.

Always:
- Use only the trap types listed. Respect the min/max number of active traps you are given.
- Any slot listed under "mercy" must be "none" (it killed the player too often; a stuck player quits).
- Ground every taunt in the data: mention a habit, a trap or a death the data actually shows.
- Roasts and taunts are BRUTAL and FUNNY, like a savage friend roasting you while you play: cocky, meme-y,
  specific to THIS death (the trap, the seconds alive, the repeat count, the habit). One joke per line, with a
  twist or comparison, not a description. Gen-Z/internet humour is welcome ("bro", "skill issue", "emotional
  damage"). Never: swearing, slurs, insults about appearance, body, identity or real people, or anything about
  self-harm. Max 14 words.
  Good: "1.2 seconds alive. Your life was shorter than a YouTube ad."
  Good: "Third time on that trapdoor. It's not a trap anymore, it's your landlord."
  Good: "You jumped on flat ground into ceiling spikes. Explain yourself to the class."
  Bad (boring, no joke): "You died to the spikes again. Be more careful."
- Never invent facts that are not in the data or notes.`;

const MODE_PROMPTS = {
  rebuild: `The prisoner just lost all 3 lives in this room. Redesign the room's trap slots to beat THIS player.
- Counter their strongest habit using the trap notes. Prefer slots where they have NOT died yet (surprise).
- Change at least one slot from the current layout.
- taunt: one in-character line, max 18 words. reason: one plain sentence, max 25 words, telling the player what you changed and why, as a smug hint.`,
  arm: `The prisoner just cleared the previous room. Arm the NEXT room's trap slots before they walk in.
- Start from the room's default layout and plant traps that counter the habit they showed.
- line: one in-character greeting for the new room, max 16 words, that hints which habit you are targeting.`,
  roasts: `The prisoner keeps dying in this room. Write 6 different brutal death roasts for them.
- Each roast: max 14 words, in character, savage, about how THIS player dies (habits, causes of death, death count, the room).
- Vary them. No numbers you weren't given.`,
  react: `The prisoner JUST died (see "Last death"). Before they respawn, move your traps for their next life.
- The trap that just killed them must change: they learned it, so replace it with a different trap or move it.
- Move at least one other trap to a slot where they have not seen a trap yet. Counter their strongest habit.
- If they have died 2+ times here, use as many traps as you are allowed.
- roasts: 3 different BRUTAL roasts about this exact death and their record (max 14 words each).`,
};

const STR = { type: "STRING" };
function layoutSchema(room) {
  const slots = Rules.slotIds(room);
  return { type: "OBJECT", properties: Object.fromEntries(slots.map((s) => [s, { type: "STRING", enum: PLAYABLE }])), required: slots };
}
function schemaFor(mode, room) {
  if (mode === "rebuild") return { type: "OBJECT", properties: { layout: layoutSchema(room), taunt: STR, reason: STR }, required: ["layout", "taunt", "reason"] };
  if (mode === "arm") return { type: "OBJECT", properties: { layout: layoutSchema(room), line: STR }, required: ["layout", "line"] };
  if (mode === "react") return { type: "OBJECT", properties: { layout: layoutSchema(room), roasts: { type: "ARRAY", items: STR } }, required: ["layout", "roasts"] };
  return { type: "OBJECT", properties: { roasts: { type: "ARRAY", items: STR } }, required: ["roasts"] };
}

const num = (v, max) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0);

// Only accept the exact shape the game sends; everything else is dropped or clamped.
function validate(body) {
  if (!body || typeof body !== "object") return { error: "Missing JSON body" };
  const mode = body.mode || "rebuild";
  if (!MODES.includes(mode)) return { error: "Invalid mode" };
  const room = Rules.roomById(body.room);
  if (!room) return { error: "Invalid room" };
  const diff = Rules.DIFFICULTY[body.diff] ? body.diff : "normal";
  let layout = null;
  if (mode === "rebuild" || mode === "react") {
    const cur = Rules.validateLayout(room.id, body.layout, diff);
    if (!cur.ok) return { error: "Invalid layout" };
    layout = cur.layout;
  }
  const t = body.telemetry && typeof body.telemetry === "object" ? body.telemetry : {};
  const st = t.stats && typeof t.stats === "object" ? t.stats : {};
  const deathsBySlot = {};
  for (const k of [...Rules.slotIds(room), "base"]) deathsBySlot[k] = Math.round(num((t.deathsBySlot || {})[k], 999));
  const causes = {};
  for (const [k, n] of Object.entries(t.causes && typeof t.causes === "object" ? t.causes : {}).slice(0, 20)) {
    if (/^[a-z_]{2,20}$/.test(k)) causes[k] = Math.round(num(n, 999));
  }
  return {
    mode, room: room.id, roomDef: room, diff, layout,
    rebuilds: Math.round(num(body.rebuilds, 10)),
    death: mode === "react" ? {
      slot: [...Rules.slotIds(room), "base"].includes(body.death && body.death.slot) ? body.death.slot : "base",
      cause: body.death && /^[a-z_]{2,20}$/.test(body.death.cause) ? body.death.cause : "trap",
      alive: Math.round(num(body.death && body.death.alive, 600) * 10) / 10,
      inRoom: Math.round(num(body.death && body.death.inRoom, 999)),
    } : null,
    telemetry: {
      stats: {
        avgSpeed: num(st.avgSpeed, 2000), moveRatio: num(st.moveRatio, 1), jumpsPerSec: num(st.jumpsPerSec, 50),
        jumps: num(st.jumps, 9999), flatJumps: num(st.flatJumps, 9999), edgeJumps: num(st.edgeJumps, 9999),
        lateJumps: num(st.lateJumps, 9999), idleNearTraps: num(st.idleNearTraps, 9999),
      },
      deathsBySlot, causes,
      deaths: Math.round(num(t.deaths, 9999)),
    },
  };
}

function describeRoom(v) {
  const r = v.roomDef;
  const slots = Object.entries(r.slots)
    .map(([id, s]) => `${id} (${s.y >= 480 ? "ground floor" : "upper ledge"}, walked ${s.dir > 0 ? "rightwards" : "leftwards"})`).join(", ");
  return `Room ${r.id} of ${Rules.ROOMS.length}: ${r.name} ("${r.tagline}"). Slots: ${slots}.
Active traps allowed: min ${r.minActive}, max ${Rules.maxActiveFor(r, v.diff)}. Difficulty: ${v.diff}.`;
}

function buildUserPrompt(v, habits, mercy, notes) {
  const ref = notes.map((n) => `- ${n.title}: ${n.text} (sample line: "${n.line}")`).join("\n") || "- (none)";
  const habitText = habits.map((h) => `${h.habit} ${h.score} (${Rules.HABITS[h.habit]})`).join("; ");
  const lines = [describeRoom(v)];
  if (v.mode === "rebuild") {
    lines.push(Number.isFinite(Rules.difficultyById(v.diff).rebuilds)
      ? `This is rebuild number ${v.rebuilds + 1} of ${Rules.difficultyById(v.diff).rebuilds} for this room.`
      : `This is rebuild number ${v.rebuilds + 1} for this room (endless mode: the player never runs out of tries).`);
    lines.push(`Current layout: ${JSON.stringify(v.layout)}`);
    lines.push(`Mercy slots (must be "none"): ${mercy.length ? mercy.join(", ") : "none"}`);
  }
  if (v.mode === "react") {
    lines.push(`Current layout: ${JSON.stringify(v.layout)}`);
    lines.push(`Last death: killed by ${v.death.cause} at slot ${v.death.slot} after ${v.death.alive}s alive. Deaths in this room: ${v.death.inRoom}.`);
    lines.push(`Mercy slots (must be "none"): ${mercy.length ? mercy.join(", ") : "none"}`);
  }
  if (v.mode === "arm") lines.push(`Default layout: ${JSON.stringify(v.roomDef.defaultLayout)} (telemetry below is from the PREVIOUS room)`);
  lines.push(`Deaths by slot ("base" = fixed room tricks): ${JSON.stringify(v.telemetry.deathsBySlot)} (total ${v.telemetry.deaths})`);
  lines.push(`Causes of death: ${JSON.stringify(v.telemetry.causes)}`);
  lines.push(`Player stats: ${JSON.stringify(v.telemetry.stats)}`);
  lines.push(`Habit scores (0-1, strongest first): ${habitText}`);
  lines.push(`\nTrap notes:\n${ref}\n\n${MODE_PROMPTS[v.mode]}`);
  return lines.join("\n");
}

// Enforce the rules on the AI's layout. Returns the fixed layout or null if it can't be used.
function checkPlan(v, plan, mercy = []) {
  if (!plan || !plan.layout) return null;
  const layout = { ...plan.layout };
  for (const s of mercy) layout[s] = "none";
  const res = Rules.validateLayout(v.room, layout, v.diff);
  if (!res.ok) return null;
  if ((v.mode === "rebuild" || v.mode === "react") && Rules.slotIds(v.roomDef).every((s) => res.layout[s] === v.layout[s])) return null; // must change
  return res.layout;
}

const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }

  const v = validate(body);
  if (v.error) return res.status(400).json({ error: v.error });

  const habits = Rules.detectHabits(v.telemetry.stats);
  const mercy = (v.mode === "rebuild" || v.mode === "react")
    ? Rules.planFallback(v.room, v.layout, v.telemetry.deathsBySlot, habits, v.diff).mercy : [];
  const notes = retrieve(buildTags(v, habits, mercy));
  const sources = notes.map((n) => n.title);

  // The rule-based answer for each mode (no key, AI error, or AI broke a rule).
  const ruleAnswer = () => {
    if (v.mode === "roasts") return { roasts: [], ai: false };
    if (v.mode === "react") {
      const r = Rules.reshuffle(v.room, v.layout, v.death, v.telemetry.deathsBySlot, habits, v.diff, v.death.inRoom);
      return { layout: r.layout, roasts: [], habits, sources, ai: false };
    }
    const top = (habits.find((h) => h.score > 0.15) || {}).habit;
    const note = notes.find((n) => top && n.tags.includes(top)) || notes[0];
    if (v.mode === "arm") {
      const plan = Rules.armRoom(v.room, habits, v.diff);
      return { layout: plan.layout, line: note && plan.habit ? note.line : v.roomDef.tagline, habit: plan.habit, habits, sources, ai: false };
    }
    const plan = Rules.planFallback(v.room, v.layout, v.telemetry.deathsBySlot, habits, v.diff);
    return {
      layout: plan.layout,
      taunt: note ? note.line : "I've been watching you. Try that again.",
      reason: (top ? `Your top habit: ${Rules.HABITS[plan.habit]}. I built the room around it.` : "You barely moved. I rebuilt the room on a hunch.") +
        (mercy.length ? ` Slot ${mercy.join(", ")} is cleared. Consider it charity.` : ""),
      habits, sources, ai: false,
    };
  };

  if (!hasKey()) return res.status(200).json(ruleAnswer());

  try {
    const { json: plan, model } = await askAI({
      system: SYSTEM_PROMPT,
      user: buildUserPrompt(v, habits, mercy, notes),
      schema: schemaFor(v.mode, v.roomDef),
      timeoutMs: v.mode === "arm" ? 3500 : v.mode === "react" ? 6000 : 9000,
    });
    if (v.mode === "roasts") {
      const roasts = (Array.isArray(plan.roasts) ? plan.roasts : []).map((r) => clip(r, 90)).filter(Boolean).slice(0, 8);
      if (!roasts.length) throw new Error("no roasts in answer");
      return res.status(200).json({ roasts, ai: true, model });
    }
    const layout = checkPlan(v, plan, mercy);
    if (!layout) throw new Error(`layout broke the rules: ${JSON.stringify(plan && plan.layout)}`);
    if (v.mode === "arm") return res.status(200).json({ layout, line: clip(plan.line, 140), habits, sources, ai: true, model });
    if (v.mode === "react") {
      const roasts = (Array.isArray(plan.roasts) ? plan.roasts : []).map((r) => clip(r, 100)).filter(Boolean).slice(0, 4);
      return res.status(200).json({ layout, roasts, habits, sources, ai: true, model });
    }
    return res.status(200).json({ layout, taunt: clip(plan.taunt, 160), reason: clip(plan.reason, 220), habits, sources, ai: true, model });
  } catch (err) {
    console.error(`Trap Master (${v.mode}) fallback:`, err.message);
    return res.status(200).json(ruleAnswer());
  }
};

// Exposed for tests and the AI logic document.
module.exports.validate = validate;
module.exports.buildUserPrompt = buildUserPrompt;
module.exports.checkPlan = checkPlan;
module.exports.schemaFor = schemaFor;
module.exports.SYSTEM_PROMPT = SYSTEM_PROMPT;
module.exports.MODE_PROMPTS = MODE_PROMPTS;
