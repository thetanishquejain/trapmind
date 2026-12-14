# TRAPMIND - the dungeon that learns how you die

**Play it:** https://trapmind-lilac.vercel.app (computer or phone, upright or sideways)

**Team:** Pragati Singh & Tanishque Jain · Mesa School AI Hackathon, Term 2

A rage-bait trap platformer: **human vs AI**. You are **Inmate #404**, jailed for falling asleep at work,
trying to escape a 20-room dungeon run by the **Trap Master**, an AI warden. It watches how you play, moves
the traps to where your habits will walk into them, roasts you every time you die, and rebuilds the room
when you run out of lives.

## How to play

- **Goal:** escape all 20 rooms. Find the real exit. Not every EXIT sign is real.
- **Lives:** 3 per room. **Every time you die, the Trap Master moves the traps**: the one that killed you
  turns into something else, another one moves, and every second death adds one more trap.
- **Lose all 3** and the Trap Master rebuilds the room against your habits. On Easy and Normal it can
  rebuild forever. On Hard it gets 2 rebuilds, then it wins.
- **"You were 85% there":** when you die close to the exit, the game tells you how close you got.
- **Score:** room bonus + speed bonus + lives left + flawless bonus + soul shards + beaten rebuilds,
  times the difficulty (Easy ×0.75, Normal ×1, Hard ×1.6). Best runs go on the leaderboard.
- **Power-ups:** shield (blocks one hit) and lantern (shows every trap). Not every pickup is friendly.
- **Music:** a looping dungeon chiptune made live in the browser (no audio files). M mutes it, and the
  game remembers.

| Key | Action |
|-----|--------|
| ← → / A D | Move |
| ↑ / W / Space | Jump (hold to jump higher) |
| R | Give up a life (counts as a death) |
| M / F | Mute / fullscreen |

**On phones** the touch buttons appear by themselves:

- **Sideways:** the game sits in the middle and the buttons sit in the bars on each side, so they
  never cover the game (iPhone notch included).
- **Upright:** the game zooms in and follows you, with a game-pad panel at the bottom.
- A tap on the jump button always gives a full jump, and double-tap zoom is turned off.

## The 20 rooms (each one gets harder)

| # | Room | The Trap Master says |
|---|------|----------------------|
| 1 | The Cell | The exit is right there. Obviously. |
| 2 | The Spring Pit | Bounce or bleed. |
| 3 | The Clockwork | Everything here moves. Except you, apparently. |
| 4 | The Tower | Up is the only way out. Down is the fast way. |
| 5 | The Mirror Lab | Left is right. Right is wrong. |
| 6 | The Warden's Room | The Warden's door does not like visitors. |
| 7 | The Gauntlet | Don't look back. Seriously. |
| 8 | The Icicle Hall | Nice ceiling, right? |
| 9 | The False Floor | Trust nothing. Especially the floor. |
| 10 | The Elevator | Going up? Not with that attitude. |
| 11 | The Blink | Now you see the floor. Now you don't. |
| 12 | The Flood | The floor is lava. Literally. |
| 13 | The Button | Press the button. Which one? Good question. |
| 14 | The Conveyor | The floor has places to be. So do you. |
| 15 | The Cannons | Duck. Oh wait, you can't. |
| 16 | The Portals | Three portals. One exit. Zero hints. |
| 17 | The Ice Tower | Climb. Look up. Climb. Look up. |
| 18 | The Chase | It's faster this time. |
| 19 | The Laser Grid | Timing is everything. You have none. |
| 20 | The Trap Master | The final room. Probably. |

Every room has **trap slots** that the AI fills (falling floor, trapdoor, crumbling floor, pop-up spikes,
falling block, ceiling spikes and more). Each trap counters one habit, and each one can be beaten.

## How the AI works (the Trap Master)

1. **Watching you** (`js/telemetry.js`): your speed, jump timing, pauses near traps, jump spam, and where
   and how you died.
2. **Finding your habits** (`js/trapmind-rules.js`): turns that into scores for rusher, late jumper,
   hesitant player and jump spammer.
3. **Looking up notes (RAG)** (`api/_trapnotes.js`): finds the trap and room notes that match your habits
   and how you died.
4. **The AI model** (`api/trapmaster.js`, `api/_ai.js`): Google Gemini through OpenRouter
   (`google/gemini-3.1-flash-lite` first, with backups), or Gemini directly. It always answers in JSON and
   does four jobs:
   - **react:** after each death, plans the traps for your next try and writes roasts about it (ready
     before you need them, so you never wait);
   - **arm:** when you clear a room, sets traps in the next room aimed at your habit;
   - **rebuild:** after you lose 3 lives, redesigns the room and explains why;
   - **roasts:** writes death roasts about *your* mistakes, mixed with the built-in ones.
5. **Safety checks:** every AI plan is checked against the room rules (allowed traps, the most traps per
   difficulty, it must change something, and mercy for a spot that killed you 4+ times). If the AI is slow,
   wrong or offline, a built-in rule planner takes over, so the game always works.

## Run it on your computer

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # rules, scoring, planner, RAG, roasts and API checks (no key needed)
```

To turn the AI on, copy `.env.example` to `.env.local` and set `OPENROUTER_API_KEY` (used first) and/or
`GEMINI_API_KEY` (Google directly, the backup). On Vercel: Project → Settings → Environment Variables.
Then test it:

```bash
npm run check-ai   # runs arm, rebuild and roasts against the AI and prints the answers
```

The key stays on the server. The browser only talks to `/api/trapmaster`.

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | The page, menus, HUD and phone layouts |
| `game.js` | Engine (physics, traps, drawing), game loop, Inmate #404, music, touch controls, scoring |
| `js/rooms.js` | The 20 rooms: layout, fixed tricks, trap slots, shards and power-ups |
| `js/trapmind-rules.js` | Shared rules: rooms, slots, difficulty, habits, layout checks, backup planner, scoring |
| `js/telemetry.js` | Watches how you play |
| `js/roasts.js` | Death roasts (built-in + AI-written) |
| `js/trapmaster-client.js` | Calls the API, falls back to the built-in planner if offline |
| `api/trapmaster.js` | Server function: checks + RAG + AI + rule checks |
| `api/_ai.js` | AI client: OpenRouter first, then Gemini directly |
| `api/_gemini.js` | Small Gemini client (JSON answers) |
| `api/_trapnotes.js` | The Trap Master's notes and the lookup (RAG) |
| `dev-server.js` | Local server for `npm run dev` |
| `scripts/check-ai.js` | Live test of the AI connection |
| `tests/trapmind.test.js` | Tests |
| `docs/` | MVP document, component map, and [what we built](docs/what-we-built.md) |
| `sfx/` | Meme sound clips (see `sfx/README.md`) |

## Credits

The platformer engine (movement, physics, trap classes, drawing, touch controls) is based on
[level-devil / FableDevil](https://github.com/Leonxlnx/level-devil) by **Leonxlnx**, used under the MIT License.
The original copyright notice is kept in [LICENSE](LICENSE). TRAPMIND's rooms, art, character, music, theme,
scoring and AI layer are new work built on top. The full split is in [docs/what-we-built.md](docs/what-we-built.md).
