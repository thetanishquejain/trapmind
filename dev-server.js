// Local test server: serves the game and runs /api/trapmaster the way Vercel would.
// Usage: put GEMINI_API_KEY=... in .env.local (optional), then `npm run dev` and open http://localhost:3000
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
for (const f of [".env.local", ".env"]) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const trapmaster = require("./api/trapmaster.js");
const PORT = +process.env.PORT || +process.argv[2] || 3000;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
};
// Only the game's own files are served (never .env.local, api/ source, tests, etc.).
const PUBLIC = ["/index.html", "/game.js", "/style.css", "/analytics.js", "/js/", "/sfx/"];

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/api/trapmaster") {
    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 20000) { res.writeHead(413).end(); return; }
    }
    try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = null; }
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (obj) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(obj)); };
    return trapmaster(req, res);
  }

  const p = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT + path.sep) || !PUBLIC.some((pre) => p === pre || p.startsWith(pre))) {
    res.writeHead(404).end("Not found");
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end("Not found"); return; }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  });
}).listen(PORT, () => {
  console.log(`TRAPMIND running at http://localhost:${PORT}`);
  console.log((process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) ? "Trap Master: Gemini enabled" : "Trap Master: no GEMINI_API_KEY, using the rule planner");
});
