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
// A gifted or org OpenRouter key often only allows some providers (guardrails / data policy), and
// a refused model answers 404 in a fraction of a second. So the list spans many providers, starts with
// OpenRouter's auto-router, and the first model that answers is remembered and tried first next time.
const OR_MODELS = [...new Set([
  process.env.OPENROUTER_MODEL,
  // Small, fast, JSON-schema capable models from different providers (OpenRouter list, Dec 2026).
  "google/gemini-3.1-flash-lite",
  "google/gemini-2.5-flash-lite",
  "openai/gpt-6-luna",
  "openai/gpt-5-nano",
  "anthropic/claude-haiku-5.5",
  "deepseek/deepseek-v4.1-flash",
  "mistralai/mistral-small-2603",
  "meta-llama/llama-4-scout",
  "x-ai/grok-4.3",
  "openrouter/auto",            // last: allowed for more keys, but it may pick a slow model
].filter(Boolean))];
let workingModel = null;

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
  const models = workingModel ? [workingModel, ...OR_MODELS.filter((m) => m !== workingModel)] : OR_MODELS;
  const jsonSchema = toJsonSchema(schema);
  const fails = [];
  for (const model of models) {
    // Two tries per model: strict JSON schema, then plain JSON mode (not every provider supports schemas).
    for (const format of ["schema", "json"]) {
      const left = deadline - Date.now();
      if (left < 700) throw new Error(`OpenRouter out of time. ${fails.join("; ")}`);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), left);
      try {
        const res = await fetch(OR_URL, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "x-title": "TRAPMIND" },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: format === "json" ? `${system}\n\nAnswer with ONLY a JSON object matching this JSON Schema:\n${JSON.stringify(jsonSchema)}` : system },
              { role: "user", content: user },
            ],
            response_format: format === "schema"
              ? { type: "json_schema", json_schema: { name: "trapmaster", strict: true, schema: jsonSchema } }
              : { type: "json_object" },
            temperature,
            max_tokens: maxTokens,
            reasoning: { effort: "low" },   // speed over depth; ignored by models that do not reason
          }),
          signal: ctrl.signal,
        });
        if (!res.ok) {
          const body = (await res.text()).slice(0, 140).replace(/\s+/g, " ");
          fails.push(`${model}/${format} ${res.status}: ${body}`);
          if (res.status === 401 || res.status === 402) throw new Error(`OpenRouter key refused (${res.status}): ${body}`);
          if (res.status === 400 && format === "schema") continue;   // try plain JSON mode on the same model
          break;                                                     // 404/403/429/5xx: next model
        }
        const data = await res.json();
        const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (!text) { fails.push(`${model}/${format}: empty answer`); break; }
        let json;
        try { json = parseJson(text); } catch (e) { fails.push(`${model}/${format}: bad JSON`); continue; }
        // Remember what answered. For the auto-router, remember the model it picked (faster next time).
        workingModel = model === "openrouter/auto" && data.model ? data.model : model;
        return { json, model: `openrouter:${data.model || model}` };
      } catch (err) {
        if (err.name !== "AbortError") throw err;
        throw new Error(`OpenRouter ${model} timed out after: ${fails.join("; ") || "nothing"}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }
  throw new Error(`no OpenRouter model allowed for this key. ${fails.join("; ")}`);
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
