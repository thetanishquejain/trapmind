# TRAPMIND — the dungeon that learns how you die

A rage-bait trap platformer: human vs AI. You are a prisoner trying to escape a dungeon run by the **Trap Master**, an AI warden. Traps are fixed while you still have lives, so you can learn the room — lose all 3 lives and the Trap Master rebuilds the room around your habits and mocks your exact mistakes.

> Work in progress — milestone build for the Mesa AI game project.

## Play locally

```bash
npx serve .
# or
python -m http.server 8080
```

Then open `http://localhost:8080`.

## Controls

| Key | Action |
|-----|--------|
| ← → / A D | Move |
| ↑ / W / Space | Jump |
| R | Restart room |
| M | Mute |
| T | Toggle dark/light theme |
| F | Toggle fullscreen |

On mobile, on-screen touch controls appear automatically.

## Planned AI layer (Trap Master)

- **Telemetry**: where you die, jump timing, hesitation before gaps, which traps caught you.
- **RAG**: a trap knowledge base (what each trap does, what habit it counters, difficulty) plus your death history.
- **Claude agent**: after 3 lost lives, returns a new trap layout (JSON, validated as beatable) and a taunt about your actual mistakes.
- **Fallback**: rule-based trap planner and pre-written taunts if the API is unavailable.

## Credits

The platformer engine (movement, physics, trap classes, rendering, touch controls) is based on
[level-devil / FableDevil](https://github.com/Leonxlnx/level-devil) by **Leonxlnx**, used under the MIT License.
The original copyright notice is kept in [LICENSE](LICENSE). TRAPMIND's rooms, theme and AI layer are new work built on top.
