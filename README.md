# TRAPMIND - the dungeon that learns how you die

**Play it:** https://trapmind-lilac.vercel.app (desktop or phone in landscape)

A rage-bait trap platformer: **human vs AI**. You are a prisoner escaping a 6-room dungeon run by the
**Trap Master**, an AI warden. It watches how you play, hides traps where your habits will walk into them,
roasts you every time you die, and rebuilds the room when you run out of lives.

## How to play

- **Goal:** escape all 6 rooms. Find the real exit. Not every EXIT sign is real.
- **Lives:** 3 per room. **Every time you die, the Trap Master moves the traps**: the one that killed you turns into something else, another one moves, and every second death adds one.
- **Lose all 3** and the Trap Master rebuilds the room against your habits. Easy gives it 4 rebuilds,
  Normal 3, Hard 2. Lose the last one and it wins.
- **Score:** clear bonus + speed bonus (under par) + lives left + flawless + soul shards + beaten rebuilds,
  times the difficulty multiplier (Easy ×0.75, Normal ×1, Hard ×1.6). Best runs go on the leaderboard.
- **Power-ups:** shield (blocks one hit), lantern (outlines every trap). Not every pickup is friendly.

| Key | Action |
|-----|--------|
| ← → / A D | Move |
| ↑ / W / Space | Jump (hold to jump higher) |
| R | Give up a life (counts as a death) |
| M / F | Mute / fullscreen |

On phones, touch buttons appear automatically (play in landscape).

## The 6 rooms (each gets harder and adds new tricks)

| # | Room | What's new |
|---|------|------------|
| 1 | The Cell | The obvious EXIT is fake; the real door is up the stairs |
| 2 | The Spring Pit | Springs over spike pits; the "free ride" spring launches you into the roof |
| 3 | The Clockwork | A conveyor drags you back under timed crushers; a hidden crusher guards the door |
| 4 | The Tower | Zig-zag climb past a saw and a pendulum; a fake exit halfway |
| 5 | The Mirror Lab | Pulsing lasers, a portal, a zone that flips your controls, a door that runs away |
| 6 | The Warden's Room | A turret, two pendulums, an exploding "pickup", and a door that flees across the room |

Every room also has 3–4 **trap slots** the AI fills (falling floor, trapdoor, crumbling floor, pop-up spikes, falling block,
ceiling spikes). Each trap counters one habit and each is beatable on its own.

## The AI layer (Trap Master, Google Gemini)

1. **Telemetry** (`js/telemetry.js`): speed, jump timing, pauses near traps, jump spam, where and how you died.
2. **Habit detection** (`js/trapmind-rules.js`): turns telemetry into scores for rusher / late jumper /
   hesitant / jump spammer.
3. **RAG** (`api/_trapnotes.js`): retrieves the trap and room notes that match your habits and death causes.
4. **Gemini** (`api/trapmaster.js` + `api/_gemini.js`) does four jobs, always as structured JSON:
   - **react**: after every death, plans the traps for your next death plus brutal roasts about it (used on the next death, so you never wait);
   - **arm**: when you clear a room, plants traps in the next room aimed at your habit;
   - **rebuild**: after 3 lost lives, redesigns the room and explains why;
   - **roasts**: writes death roasts about *your* mistakes, mixed into the built-in roast lines.
5. **Guard rails**: every AI layout is validated against the room rules (allowed traps, max traps per
   difficulty, must change something, mercy for a slot that killed you 4+ times). Anything invalid,
   slow, or missing falls back to the rule planner, so the game always works, even offline.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # rules, scoring, planner, RAG, roasts and API checks (no key needed)
```

To turn the AI on, copy `.env.example` to `.env.local` and set `OPENROUTER_API_KEY` (used first,
default model Gemini 2.5 Flash via OpenRouter) and/or `GEMINI_API_KEY` (Google directly, used as the
backup). On Vercel: Project → Settings → Environment Variables. Then check it:

```bash
npm run check-ai   # runs arm, rebuild and roasts against the AI and prints the answers
```

The key stays on the server: the browser only talks to `/api/trapmaster`.

## Files

| File | What it does |
|---|---|
| `game.js` | Engine (physics, trap classes, rendering), game loop, HUD, menus, scoring |
| `js/rooms.js` | The 6 rooms: geometry, fixed tricks, trap slots, shards and power-ups |
| `js/trapmind-rules.js` | Shared rules: rooms, slots, difficulty, habits, layout checks, fallback planner, scoring |
| `js/telemetry.js` | Watches how you play |
| `js/roasts.js` | Death roasts (built-in + AI-written) |
| `js/trapmaster-client.js` | Calls the API, falls back locally if offline |
| `api/trapmaster.js` | Serverless function: validation + RAG + Gemini + rule checks |
| `api/_gemini.js` | Minimal Gemini REST client (structured JSON output) |
| `api/_trapnotes.js` | The Trap Master's knowledge base and retrieval |
| `scripts/check-ai.js` | Live check of the Gemini connection |
| `tests/trapmind.test.js` | Tests |

## Credits

The platformer engine (movement, physics, trap classes, rendering, touch controls) is based on
[level-devil / FableDevil](https://github.com/Leonxlnx/level-devil) by **Leonxlnx**, used under the MIT License.
The original copyright notice is kept in [LICENSE](LICENSE). TRAPMIND's rooms, art, theme, scoring and AI layer
are new work built on top.
