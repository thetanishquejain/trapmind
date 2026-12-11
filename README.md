# TRAPMIND — the dungeon that learns how you die

A rage-bait trap platformer: human vs AI. You are a prisoner trying to escape a dungeon run by the **Trap Master**, an AI warden. Traps are fixed while you still have lives, so you can learn the room — lose all 3 lives and the Trap Master rebuilds the room around your habits and mocks your exact mistakes.

> Work in progress — milestone build for the Mesa AI game project.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # rules, planner, RAG and API checks
```

The Trap Master uses Claude when `ANTHROPIC_API_KEY` is set (copy `.env.example` to `.env.local`).
Without a key it falls back to its rule-based planner, so the game always works.

## Controls

| Key | Action |
|-----|--------|
| ← → / A D | Move |
| ↑ / W / Space | Jump |
| R | Give up a life (counts as a death) |
| M | Mute |
| T | Toggle dark/light theme |
| F | Toggle fullscreen |

On mobile, on-screen touch controls appear automatically.

## The AI layer (Trap Master)

- **Telemetry**: where you die, jump timing, hesitation before gaps, which traps caught you.
- **RAG**: a trap knowledge base (what each trap does, what habit it counters, difficulty) plus your death history.
- **Claude agent** (`api/trapmaster.js`): after 3 lost lives, returns a new trap layout as structured JSON plus a taunt about your actual mistakes. Every layout is checked against the room rules before the game uses it.
- **Fallback**: rule-based trap planner (`js/trapmind-rules.js`) if the API is unavailable or returns a bad layout.

## Files

| File | What it does |
|---|---|
| `game.js` | Engine (physics, traps, rendering) + TRAPMIND rooms, lives, scoring |
| `js/trapmind-rules.js` | Shared rules: rooms, trap slots, habit detection, layout checks, fallback planner |
| `js/telemetry.js` | Watches how you play (speed, jumps, pauses, deaths per slot) |
| `js/trapmaster-client.js` | Calls the API on a rebuild, falls back locally if offline |
| `api/trapmaster.js` | Serverless function: RAG + Claude + validation |
| `api/_trapnotes.js` | The Trap Master's knowledge base and retrieval |
| `tests/trapmind.test.js` | Tests |

## Credits

The platformer engine (movement, physics, trap classes, rendering, touch controls) is based on
[level-devil / FableDevil](https://github.com/Leonxlnx/level-devil) by **Leonxlnx**, used under the MIT License.
The original copyright notice is kept in [LICENSE](LICENSE). TRAPMIND's rooms, theme and AI layer are new work built on top.
