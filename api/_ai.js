/*
 * _ai.js — picks the AI provider for the Trap Master (server only).
 *
 *   1. OpenRouter, if OPENROUTER_API_KEY is set (model: OPENROUTER_MODEL, default Gemini 2.5 Flash
 *      through OpenRouter, with GPT-4o mini as a backup).
 *   2. Google Gemini directly, if GEMINI_API_KEY is set (api/_gemini.js).
 * Both get the same system prompt, user prompt and JSON schema, and share one time budget.
 * If neither answers, api/trapmaster.js falls back to the rule planner.
 * Keys are read from the server's environment, sent in headers, and never reach the browser.
 */
const gemini = require("./_gemini.js");

const OR_URL = "https://openrouter.ai/api/v1/chat/completions";
const OR_MODELS = [...new Set([process.env.OPENROUTER_MODEL, "google/gemini-2.5-flash", "openai/gpt-4o-mini"].filter(Boolean))];

const hasOpenRouter = () => !!process.env.OPENROUTER_API_KEY;
const hasKey = () => hasOpenRouter() || gemini.hasKey();

// The schemas are written in Gemini's style (type: "OBJECT"); OpenRouter wants plain JSON Schema.
function toJsonSchema(s) {
  if (!s || typeof s !== "object") return s;
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === "type") out.type = String(v).toLowerCase();
    else if (k === "properties") out.properties = Object.fromEntries(Object.entries(v).map(([p, ps]) => [p, toJsonSchema(ps)]));
    else if (k === "items") out.items = toJsonSchema(v);
    else out[k] = v;
  }
  if (out.type === "object") out.additionalProperties = false;
  return out;
}

const parseJson = (text) => JSON.parse(String(text).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));

async function askOpenRouter({ system, user, schema, timeoutMs, temperature = 0.9, maxTokens = 1500 }) {
  const key = process.env.OPENROUTER_API_KEY;
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  for (const [i, model] of OR_MODELS.entries()) {
    const left = deadline - Date.now();
    if (left < 800) break;
    const budget = i < OR_MODELS.length - 1 ? Math.max(800, Math.round(left * 0.65)) : left;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), budget);
    let fatal = null;
    try {
      const res = await fetch(OR_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "x-title": "TRAPMIND" },
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          response_format: { type: "json_schema", json_schema: { name: "trapmaster", strict: true, schema: toJsonSchema(schema) } },
          temperature,
          max_tokens: maxTokens,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        lastErr = new Error(`OpenRouter HTTP ${res.status} on ${model}: ${(await res.text()).slice(0, 160)}`);
        if ([401, 402, 403].includes(res.status)) fatal = lastErr;   // bad key / no credit: other models won't help
        continue;
      }
      const data = await res.json();
      const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!text) { lastErr = new Error(`OpenRouter: empty answer from ${model}`); continue; }
      return { json: parseJson(text), model: `openrouter:${data.model || model}` };
    } catch (err) {
      lastErr = err.name === "AbortError" ? new Error(`${model} timed out`) : err;
    } finally {
      clearTimeout(timer);
      if (fatal) throw fatal;
    }
  }
  throw lastErr || new Error("no OpenRouter model answered");
}

async function askAI(opts) {
  const timeoutMs = opts.timeoutMs || 9000;
  const start = Date.now();
  let firstErr = null;
  if (hasOpenRouter()) {
    try {
      // Leave Gemini a slice of the budget if it is also configured.
      return await askOpenRouter({ ...opts, timeoutMs: gemini.hasKey() ? Math.round(timeoutMs * 0.75) : timeoutMs });
    } catch (err) { firstErr = err; }
  }
  if (gemini.hasKey()) {
    const left = timeoutMs - (Date.now() - start);
    if (left >= 800) {
      try { return await gemini.askGemini({ ...opts, timeoutMs: left }); }
      catch (err) { throw firstErr ? new Error(`${firstErr.message} | ${err.message}`) : err; }
    }
  }
  throw firstErr || new Error("no AI key set");
}

module.exports = { askAI, hasKey, hasOpenRouter, toJsonSchema, OR_MODELS };
