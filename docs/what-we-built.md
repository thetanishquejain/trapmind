# What we built (and what we started from)

**TRAPMIND** by Pragati Singh & Tanishque Jain. Mesa School AI Hackathon, Term 2.

## The short answer (for the viva)

> We started from an open-source platformer engine (level-devil, MIT license) that gave us running,
> jumping and basic traps. On top of it we built the Trap Master: an AI opponent that watches how you
> play, works out your habit, and moves the traps to catch you, with a rule checker that keeps it fair.
> We also built all 20 rooms, the roasts, the phone version, the music and the scoring.

## What we started from

[level-devil](https://github.com/Leonxlnx/level-devil) by Leonxlnx (MIT license, credited in the README
and the LICENSE file). It gave us a working base in one file (`game.js`, about 2,200 lines):

- the player's movement and physics (running, jumping, gravity)
- the basic trap objects (spikes, falling floors and so on) and how they are drawn
- the first version of the touch buttons

## What we built ourselves

| Part | What it does | Where |
|---|---|---|
| **The AI Trap Master** | After each death it plans where the traps go next and writes roasts. Uses Gemini (through OpenRouter, with Gemini direct as backup). | `api/trapmaster.js`, `api/_ai.js`, `api/_gemini.js` |
| **Telemetry** | Records how you play: speed, jumps, pauses near traps, how and where you died. | `js/telemetry.js` |
| **Habit detection** | Turns that into 4 habit scores: rusher, late jumper, hesitant, jump spammer. | `js/trapmind-rules.js` |
| **RAG notes** | Our own notes about every trap and room. The 5 most useful ones are given to the AI with each request. | `api/_trapnotes.js` |
| **The rule checker** | Checks every AI plan: real traps only, the right number, the room must change, and a spot that killed you 4 times gets cleared. If the AI's answer is bad or slow, our own backup planner takes over. | `js/trapmind-rules.js`, `api/trapmaster.js` |
| **"What I noticed" messages** | After each death the Trap Master says what it noticed about you and what trap it set, so players can see the AI working. | `game.js` |
| **20 rooms** | Every room, its layout, its trap spots and its tagline. | `js/rooms.js` |
| **Roasts** | Death jokes, written live by the AI, with our own lines as backup. | `js/roasts.js` |
| **Game systems** | 3 lives per room, room rebuilds, 3 difficulty levels, score and ranks, shards, power-ups. | `game.js`, `js/trapmind-rules.js` |
| **Phone and tablet version** | Upright and sideways layouts, a follow camera that zooms to fill any screen shape, no accidental zoom on iPhone. | `game.js`, `style.css` |
| **Sound** | Background music made in code, and meme sounds on surprise deaths. | `game.js`, `sfx/` |
| **Play report** | At the end of a run, testers can send us their stats (rooms, deaths, what killed them, their habit). | `game.js` |
| **Tests** | 21 automatic tests for the rules, the AI fallbacks and the scoring, plus a script that checks the AI connection. | `tests/`, `scripts/check-ai.js` |

## In numbers

- Everything in `api/`, `js/`, `tests/` and `scripts/` is new: about **2,200 lines**.
- In the engine files we started from (`game.js`, `style.css`, `index.html`), we added about **2,100 lines**
  and rewrote or removed about **1,000**.
- **30+ commits** over the hackathon (see the GitHub history).

## How the AI works, in one line

You die → the game sends how you played → the server guesses your habit and picks the 5 best notes →
the AI plans new traps and writes roasts → the rule checker makes sure the plan is fair → the traps move
and the Trap Master tells you what it noticed.
