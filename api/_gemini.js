/*
 * _gemini.js — a tiny Google Gemini client for the Trap Master (server only).
 *
 * Calls the Gemini REST API (generateContent) with:
 *   - a system instruction (the Trap Master's rules),
 *   - the user prompt (telemetry + retrieved trap notes),
 *   - structured output: responseMimeType "application/json" + a responseSchema, so the answer is
 *     always JSON in the exact shape the game expects.
 * The API key is read from GEMINI_API_KEY on the server and sent in a header, never in the URL,
 * and never to the browser.
 * If a model is missing (404), overloaded (503/500) or rate-limited (429), or too slow, it tries the
 * next one in MODELS, all inside one overall time budget (timeoutMs).
 * (Files starting with "_" inside /api are not exposed as endpoints by Vercel.)
 */

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const MODELS = [...new Set([process.env.GEMINI_MODEL, "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-flash-latest"].filter(Boolean))];

const hasKey = () => !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);

async function askGemini({ system, user, schema, timeoutMs = 9000, temperature = 0.9, maxTokens = 1500 }) {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  let lastErr = null;
  const deadline = Date.now() + timeoutMs;
  for (const [i, model] of MODELS.entries()) {
    const left = deadline - Date.now();
    if (left < 800) break;
    // Give the first model most of the budget but leave room to try a backup.
    const budget = i < MODELS.length - 1 ? Math.max(800, Math.round(left * 0.6)) : left;
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature, maxOutputTokens: maxTokens },
    };
    // 2.5 Flash thinks by default; the Trap Master needs speed more than deep thought.
    if (/2\.5-flash/.test(model)) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), budget);
    try {
      const res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (res.status === 404) { lastErr = new Error(`model ${model} not found`); continue; }
      if ([429, 500, 503].includes(res.status)) { lastErr = new Error(`Gemini HTTP ${res.status} on ${model}: ${(await res.text()).slice(0, 120)}`); continue; }
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      const cand = data.candidates && data.candidates[0];
      if (!cand || !cand.content) {
        throw new Error(`Gemini returned no answer (${(data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason) || "empty"})`);
      }
      const text = (cand.content.parts || []).map((p) => p.text || "").join("");
      return { json: JSON.parse(text), model };
    } catch (err) {
      if (err.name !== "AbortError") throw err;   // too slow: try the next model
      lastErr = new Error(`${model} timed out`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error("no Gemini model available");
}

module.exports = { askGemini, hasKey, MODELS };
