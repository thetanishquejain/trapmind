/*
 * rooms.js — the six hand-made rooms of TRAPMIND, plus pickups (soul shards and power-ups).
 *
 * Loaded after game.js (it uses the trap classes defined there).
 * Each room = its own geometry and fixed tricks + trap SLOTS whose contents the Trap Master picks
 * (slot positions live in js/trapmind-rules.js so the AI server knows them too).
 *
 *   1 THE CELL          stairs up to a hidden exit; the obvious EXIT is fake
 *   2 THE SPRING PIT    springs over a spike pit; the "free ride" spring launches you into the ceiling
 *   3 THE CLOCKWORK     a belt that pushes you back under crushers, then climb to the top lane
 *   4 THE TOWER         zig-zag climb past a saw and a pendulum; a fake exit on the way up
 *   5 THE MIRROR LAB    lasers cut both lanes, a portal takes you up, a zone flips your controls,
 *                       and the door runs away
 *   6 THE WARDEN'S ROOM the Warden's gun, two pendulums, a "free life" that explodes,
 *                       and a door that flees back to the start
 *
 * Physics budget (from game.js): run 265 px/s, a jump rises ~97 px and travels ~160 px.
 * Every step up below is 70-80 px and every gap is under 110 px.
 */

const GY = 480;
const ground = (x0, x1) => R(x0, GY, x1 - x0, H - GY);
const ledge = (x0, x1, y, h = 20) => R(x0, y, x1 - x0, h);
const WALLS = () => [R(-40, -200, 40, H + 400), R(W, -200, 40, H + 400)];
const ROOF = () => R(0, 0, W, 24);
function cause(t, c) { t.cause = c; return t; }
function hidden(t, c) { t.cause = t.cause || c; t.hidden = true; return t; }

// ------------------------------------------------------------ pickups
// Soul shards: 3 per room, +100 each. Some sit right next to a trap on purpose.
const SHARD_MAP = ["...K...", "..KLK..", ".KLCCK.", "KLCCCDK", ".KCCDK.", "..KDK..", "...K..."];
class Shard {
  constructor(x, y, id) { this.x = x; this.y = y; this.id = id; this.t = Math.random() * 6; }
  reset() {}
  update(dt, g) {
    this.t += dt;
    if (g.shardsGot.has(this.id)) return;
    if (aabb(g.player, R(this.x - 11, this.y - 11, 22, 22))) g.collectShard(this);
  }
  solids() { return []; }
  kills() { return []; }
  draw() {
    if (Game.shardsGot.has(this.id)) return;
    // a pixel gem that hops one pixel up and down
    const bob = Math.floor(this.t * 3) % 2 ? -PX : 0;
    drawPixelMap(SHARD_MAP, { K: "#0d3a4a", C: "#4fd8ff", L: "#c9f6ff", D: "#1f8fb8" }, snap(this.x - 10), snap(this.y - 12) + bob);
  }
}

// Power-ups: shield (survive one hit), lantern (see every armed trap in this room),
// and the Trap Master's favourite: a "free life" that explodes.
const POWERUPS = {
  shield:  { color: "#6cb8ff", label: "SHIELD" },
  lantern: { color: "#ffd25e", label: "LANTERN" },
  mimic:   { color: "#ff5d73", label: "+1 LIFE" },
};
class PowerUp {
  constructor(x, y, kind, id) {
    this.x = x; this.y = y; this.kind = kind; this.id = id; this.t = 0;
    if (kind === "mimic") { this.cause = "mimic"; this.hidden = true; }   // the lantern exposes it
  }
  reset() {}
  taken() { return Game.powerGot.has(this.id); }
  update(dt, g) {
    this.t += dt;
    if (this.taken() || this.kind === "mimic") return;
    if (aabb(g.player, R(this.x - 14, this.y - 14, 28, 28))) g.takePowerUp(this);
  }
  solids() { return []; }
  kills() { return this.kind === "mimic" && !this.taken() ? [R(this.x - 13, this.y - 13, 26, 26)] : []; }
  // Called when the mimic catches the player (with or without a shield).
  onHit() {
    Game.powerGot.add(this.id);
    AudioFX.slam();
    for (let i = 0; i < 34; i++) {
      const a = rand(0, Math.PI * 2), s = rand(80, 380);
      particles.push({ x: this.x, y: this.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: rand(2, 6), life: rand(0.3, 0.8), t: 0, color: Math.random() < 0.5 ? "#ffb347" : "#ff5d3a", grav: false });
    }
  }
  draw() {
    if (this.taken()) return;
    const p = POWERUPS[this.kind];
    const bob = Math.sin(this.t * 2.6) * 4;
    ctx.save();
    ctx.translate(this.x, this.y + bob);
    ctx.fillStyle = p.color;
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = 2;
    if (this.kind === "shield") {
      ctx.beginPath();
      ctx.moveTo(0, -13); ctx.lineTo(11, -8); ctx.lineTo(9, 5); ctx.lineTo(0, 13); ctx.lineTo(-9, 5); ctx.lineTo(-11, -8);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (this.kind === "lantern") {
      ctx.fillRect(-7, -9, 14, 17); ctx.strokeRect(-7, -9, 14, 17);
      ctx.fillStyle = "#fff6c8"; ctx.fillRect(-3, -5, 6, 9);
      ctx.strokeStyle = p.color; ctx.beginPath(); ctx.arc(0, -11, 5, Math.PI, 0); ctx.stroke();
    } else {
      // a very trustworthy heart
      ctx.beginPath();
      ctx.moveTo(0, 11);
      ctx.bezierCurveTo(-16, 0, -10, -14, 0, -6);
      ctx.bezierCurveTo(10, -14, 16, 0, 0, 11);
      ctx.fill(); ctx.stroke();
    }
    ctx.fillStyle = p.color;
    ctx.font = `800 11px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(p.label, 0, -22);
    ctx.restore();
  }
}

// ------------------------------------------------------------ slot traps
// Build one slot. Every trap type is beatable on its own (see TRAP_TYPES[type].beat).
//   floor_drop     the slot floor shakes and drops when you get close   -> jump early
//   spikes_pop     spikes pop up just before you arrive                 -> slow down, hop over
//   block_fall     a block over the slot drops if you linger on it      -> keep moving
//   ceiling_spikes spikes drop from above if you JUMP inside the slot   -> walk through
// `ceil` = the lowest surface above the slot (blocks and spikes hang under it).
function buildSlot(type, slot, D, ceil = 30) {
  const { x, y, w, dir } = slot;
  const thick = y >= GY ? H - y : (slot.h || 20);
  const floor = R(x, y, w, thick);
  const before = (dist, width = 20) => (dir > 0 ? x - dist : x + w + dist - width);
  let traps = [];
  switch (type) {
    case "floor_drop":
      traps = [new CollapseFloor(floor, R(before(60), y - 180, 20, 180), { shakeTime: 0.12 * D.react })];
      break;
    case "spikes_pop":
      traps = [new PopSpikes(x + 10, y, w - 20, R(before(Math.round(50 * D.react)), y - 150, 20, 150), { delay: 0.04 })];
      break;
    case "block_fall": {
      const top = Math.max(ceil + 2, y - 300);
      traps = [new FallBlock(R(x + (w - 64) / 2, top, 64, 42), R(x + 6, y - 120, w - 12, 120), { shakeTime: 0.35 * D.react, floorY: y })];
      break;
    }
    case "trapdoor":   // opens the moment you are over it: only a jump clears it
      traps = [new CollapseFloor(floor, R(x + 6, y - 90, w - 12, 90), { shakeTime: 0.02 })];
      break;
    case "crumble":    // holds you for a moment, then goes: keep moving
      traps = [new CrumblePlatform(floor, { delay: 0.28 * D.react })];
      break;
    case "ceiling_spikes": {
      const sy = Math.max(ceil + 2, y - 150);
      traps = [new PopSpikes(x, sy, w, R(x, y - 130, w, 60), { dir: "down", size: 44 })];
      break;
    }
  }
  traps.forEach((t) => { t.cause = type; t.slot = slot; });
  return { solids: ["floor_drop", "trapdoor", "crumble"].includes(type) ? [] : [floor], traps };
}

// ------------------------------------------------------------ the rooms
// Each builder returns { spawn, solids, traps, door, ceil: {slot: y}, slotH, torches: [[x,y]], hue }.
const ROOM_BUILDERS = {
  // 1 THE CELL: the EXIT on the right is fake. The real door is up the stairs, top left.
  1: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 28,
    torches: [[50, 380], [470, 180], [930, 250]],
    solids: [
      ground(0, 190), ground(280, 420), ground(510, 960),
      ledge(640, 750, 410), ledge(790, 960, 340),                       // stairs
      ledge(80, 300, 270), ledge(390, 560, 270),                         // top walkway (slots s4, s3)
    ],
    ceil: { s1: 292, s2: 292, s3: 30, s4: 30 },
    door: new Door([{ x: 100, y: 206 }]),
    traps: [
      hidden(new FakeDoor(880, 416, { label: "EXIT" }), "fake_door"),
      new Note(350, 440, "just walk to the exit :)"),
      new RunawayLedge(ledge(650, 760, 270), -45),
      cause(new HiddenBlock(205, 384, 60), "invisible_block"),
      cause(new WallArrow(R(560, 400, 40, 80), 957, 462, -1, { speed: 470 * D.hazard }), "arrow"),
      new Shard(235, 400, "r1a"), new Shard(850, 452, "r1b"), new Shard(345, 205, "r1c"),
    ],
  }),

  // 2 THE SPRING PIT: spring across the pit, cross the pillars. The spring by the door is a liar.
  2: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 200,
    torches: [[90, 380], [600, 250], [930, 230]],
    solids: [
      ground(0, 150), ground(240, 300),
      R(450, 380, 90, 160), R(630, 380, 70, 160),       // pillar 1 (slot s2 in the middle)
      R(840, 380, 120, 160),                             // pillar 2 (slot s3 at 760-840 before it)
      ROOF(),
    ],
    ceil: { s1: 30, s2: 30, s3: 30 },
    slotH: { s2: 160, s3: 160 },
    door: new Door([{ x: 912, y: 316 }]),
    traps: [
      cause(new StaticSpikes(300, 540, 150, { size: 40 }), "pit_spikes"),
      cause(new StaticSpikes(700, 540, 60, { size: 40 }), "pit_spikes"),
      new Spring(255, 480, { w: 40, power: -1000 }),
      hidden(new Spring(852, 380, { w: 40, power: -1300 }), "troll_spring"),
      cause(new StaticSpikes(700, 24, 260, { dir: "down", size: 30 }), "roof_spikes"),
      new Note(275, 440, "boing →"), new Note(872, 340, "free ride ↑"),
      new PowerUp(110, 445, "lantern", "r2p"),
      new Shard(395, 232, "r2a"), new Shard(730, 300, "r2b"), new Shard(875, 300, "r2c"),
    ],
  }),

  // 3 THE CLOCKWORK: a belt pushes you back under crushers, then climb up and go left.
  3: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 45,
    torches: [[40, 200], [600, 200], [930, 330]],
    solids: [
      ground(0, 170), ground(260, 340), ground(540, 560), ground(650, 690), ground(780, 960),
      ledge(860, 960, 410), ledge(770, 840, 340),                        // steps up
      ledge(80, 300, 270), ledge(390, 740, 270),                         // top lane (slot s4)
      ROOF(),
    ],
    ceil: { s1: 292, s2: 292, s3: 292, s4: 30 },
    door: new Door([{ x: 100, y: 206 }]),
    traps: [
      new Conveyor(R(340, 480, 200, 60), { dir: -1, force: 110 * D.hazard }),
      cause(new Crusher(360, 70, { topY: 290, period: 1.8 / D.hazard, phase: 0.0 }), "crusher"),
      cause(new Crusher(460, 70, { topY: 290, period: 1.8 / D.hazard, phase: 0.9 }), "crusher"),
      hidden(cause(new Crusher(150, 70, { topY: 24, floorY: 270, trigger: R(250, 150, 12, 120), slamSpeed: 2100 }), "crusher"), "trap_crusher"),
      new Note(440, 250, "conveyor of shame"),
      new PowerUp(910, 385, "shield", "r3p"),
      new Shard(420, 455, "r3a"), new Shard(735, 400, "r3b"), new Shard(205, 228, "r3c"),
    ],
  }),

  // 4 THE TOWER: zig-zag up past a saw and a pendulum. The EXIT on the left ledge is fake.
  4: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 140,
    torches: [[30, 300], [720, 300], [930, 130]],
    solids: [
      ground(0, 260), ground(350, 960),
      ledge(760, 960, 410),                              // L1
      ledge(380, 470, 340), ledge(560, 680, 340),        // L2 (slot s2), walk left
      ledge(80, 300, 270),                               // L3
      ledge(380, 560, 190), ledge(650, 740, 190), ledge(830, 960, 190),  // L4 (slots s3, s4)
      ROOF(),
    ],
    ceil: { s1: 292, s2: 212, s3: 30, s4: 30 },
    door: new Door([{ x: 905, y: 126 }]),
    traps: [
      cause(new Saw([{ x: 340, y: 230 }, { x: 340, y: 400 }], { r: 20, speed: 140 * D.hazard }), "saw"),
      cause(new Pendulum(690, 24, { len: 150, amp: 0.9, speed: 1.8 * D.hazard, r: 15 }), "pendulum"),
      hidden(new FakeDoor(100, 206, { label: "EXIT" }), "fake_door"),
      new Note(560, 470, "the exit is up. probably."),
      cause(new HiddenBlock(272, 384, 66), "invisible_block"),
      cause(new WallArrow(R(430, 400, 40, 80), 957, 462, -1, { speed: 470 * D.hazard }), "arrow"),
      new PowerUp(225, 245, "shield", "r4p"),
      new Shard(930, 380, "r4a"), new Shard(160, 245, "r4b"), new Shard(700, 150, "r4c"),
    ],
  }),

  // 5 THE MIRROR LAB: lasers cut both lanes; take the portal up; the mirror zone flips your
  // controls; then the door runs away to the bottom left.
  5: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 280,
    torches: [[150, 380], [520, 380], [520, 170], [930, 170]],
    solids: [
      ground(0, 200), ground(290, 560), ground(650, 960),
      ledge(80, 250, 260), ledge(340, 620, 260), ledge(710, 960, 260),   // upper lane (slots s4, s3)
      ROOF(),
    ],
    ceil: { s1: 282, s2: 282, s3: 30, s4: 30 },
    door: new Door([{ x: 100, y: 196 }, { x: 20, y: 416 }], { fleeDist: 90 }),
    traps: [
      cause(new Laser({ x: 420, y: 24, len: 456, vertical: true, period: 2.2 / D.hazard, phase: 0.0 }), "laser"),
      cause(new Laser({ x: 770, y: 24, len: 456, vertical: true, period: 2.2 / D.hazard, phase: 0.5 }), "laser"),
      new Teleporter(880, 432, 880, 212, { twoWay: false }),
      new InvertZone(R(370, 140, 130, 120)),
      new Note(435, 130, "?tfel og"),
      new Note(820, 470, "portal →"),
      cause(new WallArrow(R(300, 400, 40, 80), 957, 462, -1, { speed: 470 * D.hazard }), "arrow"),
      new PowerUp(700, 445, "lantern", "r5p"),
      new Shard(440, 455, "r5a"), new Shard(600, 225, "r5b"), new Shard(150, 225, "r5c"),
    ],
  }),

  // 6 THE WARDEN'S ROOM: gun, pendulums, an exploding "free life", and a door that flees back.
  6: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 0,
    torches: [[100, 250], [480, 120], [860, 250]],
    solids: [ground(0, 170), ground(260, 350), ground(440, 530), ground(620, 710), ground(800, 960), ROOF()],
    ceil: { s1: 30, s2: 30, s3: 30, s4: 30 },
    door: new Door([{ x: 900, y: 416 }, { x: 30, y: 416 }], { fleeDist: 100 }),
    traps: [
      cause(new Turret(944, 462, { dir: -1, period: 2.2 / D.hazard, speed: 280 * D.hazard }), "bullet"),
      cause(new Pendulum(440, 24, { len: 360, amp: 0.75, speed: 1.5 * D.hazard, r: 18 }), "pendulum"),
      cause(new Pendulum(640, 24, { len: 360, amp: 0.75, speed: 1.5 * D.hazard, r: 18, phase: 1.4 }), "pendulum"),
      new PowerUp(665, 450, "mimic", "r6m"),
      new PowerUp(305, 445, "shield", "r6p"),
      new Note(480, 470, "the Warden is watching"),
      cause(new HiddenBlock(358, 384, 74), "invisible_block"),
      new Shard(215, 400, "r6a"), new Shard(575, 400, "r6b"), new Shard(860, 440, "r6c"),
    ],
  }),

  // 7 THE GAUNTLET: a spike wall chases you right across the room. Jump the slots without slowing down.
  7: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 10,
    torches: [[150, 380], [600, 300], [930, 330]],
    solids: [ground(0, 200), ground(290, 380), ground(470, 560), ground(650, 740), ground(830, 960), ROOF()],
    ceil: { s1: 30, s2: 30, s3: 30, s4: 30 },
    door: new Door([{ x: 905, y: 416 }]),
    traps: [
      cause(new SpikeWall(R(130, 380, 20, 100), -10, 870, { speed: Math.min(235, 165 * D.hazard) }), "spike_wall"),
      cause(new FallingSpike(610, { fake: true }), "icicle"),
      new Note(330, 440, "don't look back"),
      new Shard(245, 410, "r7a"), new Shard(515, 410, "r7b"), new Shard(785, 410, "r7c"),
    ],
  }),

  // 8 THE ICICLE HALL: some icicles drop when you're under them, some drop early, some are decoration.
  8: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 195,
    torches: [[60, 380], [470, 380], [930, 380]],
    solids: [ground(0, 250), ground(340, 520), ground(610, 760), ground(850, 960), ROOF()],
    ceil: { s1: 30, s2: 30, s3: 30 },
    door: new Door([{ x: 905, y: 416 }]),
    traps: [
      cause(new FallingSpike(140), "icicle"), cause(new FallingSpike(200, { fake: true }), "icicle"), cause(new FallingSpike(450, { ahead: 150 }), "icicle"),
      cause(new FallingSpike(680), "icicle"), cause(new FallingSpike(720, { fake: true }), "icicle"), cause(new FallingSpike(870, { ahead: 60 }), "icicle"),
      new Note(400, 440, "nice ceiling, right?"),
      new Shard(295, 410, "r8a"), new Shard(565, 410, "r8b"), new Shard(805, 400, "r8c"),
    ],
  }),

  // 9 THE FALSE FLOOR: a fake floor at the start, fake spikes with a real bonk above, a fake EXIT,
  // and one more fake floor right before the real door.
  9: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 60,
    torches: [[60, 380], [520, 380], [930, 380]],
    solids: [ground(0, 180), ground(300, 470), ground(560, 690), ground(780, 840), ground(880, 960), ROOF()],
    ceil: { s1: 30, s2: 30 },
    door: new Door([{ x: 905, y: 416 }]),
    traps: [
      cause(new FakeFloor(R(180, 480, 120, 60)), "fake_floor"),
      cause(new FakeFloor(R(840, 480, 40, 60)), "fake_floor"),
      new FakeSpikes(375, 480, 44),
      cause(new HiddenBlock(368, 384, 60), "invisible_block"),
      hidden(new FakeDoor(610, 416, { label: "EXIT" }), "fake_door"),
      new Note(90, 440, "the floor is safe here"),
      new Shard(240, 400, "r9a"), new Shard(515, 410, "r9b"), new Shard(735, 410, "r9c"),
    ],
  }),

  // 10 THE ELEVATOR: ride the lift up, walk left along the top. The EXIT down here is fake.
  10: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 250,
    torches: [[200, 380], [700, 140], [930, 380]],
    solids: [ground(0, 300), ground(390, 960), ledge(60, 250, 200), ledge(340, 520, 200), ROOF()],
    ceil: { s1: 222, s2: 30 },
    door: new Door([{ x: 90, y: 136 }]),
    traps: [
      new MovingPlatform(R(560, 464, 90, 16), { toY: 200, speed: 90, pause: 0.7 }),
      cause(new WallArrow(R(440, 120, 40, 80), 957, 182, -1, { speed: 470 * D.hazard }), "arrow"),
      hidden(new FakeDoor(880, 416, { label: "EXIT" }), "fake_door"),
      new Note(700, 440, "elevator ↑"),
      new Shard(345, 420, "r10a"), new Shard(605, 330, "r10b"), new Shard(200, 160, "r10c"),
    ],
  }),

  // 11 THE BLINK: platforms over a spike pit that phase in and out. One has a surprise above it.
  11: (D) => ({
    spawn: { x: 30, y: 440 }, hue: 300,
    torches: [[60, 380], [480, 250], [930, 380]],
    solids: [ground(0, 90), ground(890, 960), ROOF()],
    ceil: { s1: 30, s2: 30 },
    door: new Door([{ x: 905, y: 416 }]),
    traps: [
      cause(new StaticSpikes(180, 540, 620, { size: 40 }), "pit_spikes"),
      new BlinkPlatform(R(240, 420, 80, 16), { period: 2.4, onFrac: 0.65, phase: 0.0 }),
      new BlinkPlatform(R(400, 380, 80, 16), { period: 2.4, onFrac: 0.65, phase: 0.33 }),
      new BlinkPlatform(R(560, 420, 80, 16), { period: 2.4, onFrac: 0.65, phase: 0.66 }),
      new BlinkPlatform(R(700, 400, 70, 16), { period: 2.4, onFrac: 0.65, phase: 0.0 }),
      cause(new HiddenBlock(412, 296, 56), "invisible_block"),
      new Note(30, 400, "trust the floor :)", { size: 13 }),
      new Shard(280, 390, "r11a"), new Shard(440, 350, "r11b"), new Shard(600, 390, "r11c"),
    ],
  }),

  // 12 THE FLOOD: step on the wrong tile and lava starts rising. Climb the zig-zag to the top.
  12: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 20,
    torches: [[100, 380], [600, 260], [150, 120]],
    solids: [
      ground(0, 400), ground(490, 960),
      ledge(780, 960, 410), ledge(560, 610, 340),            // L1, L2 (slot s3 at 610-700)
      ledge(400, 520, 270), ledge(250, 310, 270),            // L3 (slot s2 at 310-400)
      ledge(60, 200, 200), ledge(260, 440, 130),             // L4, L5 (door)
      ROOF(),
    ],
    ceil: { s1: 30, s2: 152, s3: 30 },
    door: new Door([{ x: 380, y: 66 }]),
    traps: [
      cause(new RisingLava(R(600, 400, 30, 80), { speed: 36 * D.hazard, yTop: 140 }), "lava"),
      new Note(470, 440, "whatever you do, don't stop"),
      new Shard(440, 420, "r12a"), new Shard(650, 300, "r12b"), new Shard(130, 165, "r12c"),
    ],
  }),

  // 13 THE BUTTON: a gate blocks the door. "PRESS ME" drops a block on you. "DON'T PRESS" opens the gate.
  13: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 100,
    torches: [[60, 380], [480, 300], [930, 380]],
    solids: [ground(0, 140), ground(230, 440), ground(530, 700), ground(790, 960), ROOF()],
    ceil: { s1: 30, s2: 30, s3: 30 },
    door: new Door([{ x: 905, y: 416 }]),
    traps: [
      new Button(310, 470, "decoy"),
      cause(new FallBlock(R(300, 26, 64, 42), R(304, 380, 56, 100), { shakeTime: 0.1, floorY: 480 }), "block_fall"),
      new Button(600, 470, "gate13"),
      new Gate(R(850, 380, 20, 100), "gate13"),
      new Note(332, 420, "PRESS ME"), new Note(622, 420, "DON'T PRESS"),
      new Shard(185, 410, "r13a"), new Shard(485, 410, "r13b"), new Shard(745, 410, "r13c"),
    ],
  }),

  // 14 THE CONVEYOR: one belt throws you forward onto a trap, the next drags you back under a saw.
  14: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 35,
    torches: [[60, 380], [550, 380], [930, 380]],
    solids: [ground(0, 140), ground(510, 600), ground(890, 960), ROOF()],
    ceil: { s1: 30, s2: 30 },
    door: new Door([{ x: 905, y: 416 }]),
    traps: [
      new Conveyor(R(140, 480, 280, 60), { dir: 1, force: 150 * D.hazard }),
      new Conveyor(R(600, 480, 200, 60), { dir: -1, force: 110 * D.hazard }),
      cause(new Saw([{ x: 630, y: 458 }, { x: 780, y: 458 }], { r: 18, speed: 110 * D.hazard }), "saw"),
      cause(new WallArrow(R(300, 400, 40, 80), 3, 462, 1, { speed: 470 * D.hazard }), "arrow"),
      new Note(270, 440, "free speed →"),
      new Shard(280, 400, "r14a"), new Shard(555, 420, "r14b"), new Shard(700, 380, "r14c"),
    ],
  }),

  // 15 THE CANNONS: a cannon on each lane. Jump the shots, climb at the far right, walk back left on top.
  15: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 160,
    torches: [[150, 400], [700, 400], [300, 260]],
    solids: [ground(0, 250), ground(340, 550), ground(640, 960), ledge(880, 960, 410), ledge(80, 450, 340), ledge(540, 860, 340), ROOF()],
    ceil: { s1: 362, s2: 362, s3: 30 },
    door: new Door([{ x: 100, y: 276 }]),
    traps: [
      cause(new Turret(944, 462, { dir: -1, period: 1.9 / D.hazard, speed: 250 * D.hazard }), "bullet"),
      cause(new Turret(16, 322, { dir: 1, period: 2.1 / D.hazard, speed: 250 * D.hazard, phase: 0.8 }), "bullet"),
      new Note(450, 440, "they only shoot a little"),
      new Shard(295, 410, "r15a"), new Shard(920, 370, "r15b"), new Shard(495, 300, "r15c"),
    ],
  }),

  // 16 THE PORTALS: three portals. One drops you on spikes, one sends you home, one goes to the door.
  16: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 270,
    torches: [[100, 380], [480, 300], [930, 100]],
    solids: [ground(0, 150), ground(240, 420), ground(510, 960), ledge(60, 220, 150), ledge(700, 780, 150), ledge(870, 960, 150), ROOF()],
    ceil: { s1: 172, s2: 30, s3: 30 },
    door: new Door([{ x: 905, y: 86 }]),
    traps: [
      new Teleporter(300, 432, 110, 102, { twoWay: false }),
      cause(new StaticSpikes(60, 150, 160), "fake_portal"),
      new Teleporter(600, 432, 720, 102, { twoWay: false }),
      new Teleporter(800, 432, 30, 432, { twoWay: false }),
      new Note(315, 410, "EXIT →"), new Note(615, 410, "nope"), new Note(815, 410, "shortcut"),
      new Shard(195, 400, "r16a"), new Shard(465, 410, "r16b"), new Shard(825, 110, "r16c"),
    ],
  }),

  // 17 THE ICE TOWER: zig-zag up under icicles, with an arrow on the first ledge.
  17: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 205,
    torches: [[100, 380], [860, 300], [120, 140]],
    solids: [
      ground(0, 300), ground(390, 960),
      ledge(780, 960, 410), ledge(540, 620, 340),            // L1, L2 (slot s2 at 620-710)
      ledge(300, 460, 270), ledge(60, 220, 200), ledge(260, 480, 130),
      ROOF(),
    ],
    ceil: { s1: 292, s2: 30 },
    door: new Door([{ x: 420, y: 66 }]),
    traps: [
      cause(new WallArrow(R(830, 330, 40, 80), 957, 392, -1, { speed: 470 * D.hazard }), "arrow"),
      cause(new FallingSpike(560, { dir: -1, floorY: 340 }), "icicle"), cause(new FallingSpike(380, { dir: -1, ahead: 70, floorY: 270, y: 150 }), "icicle"),
      cause(new FallingSpike(330, { fake: true, y: 150 }), "icicle"), cause(new FallingSpike(330, { ahead: 30, floorY: 130 }), "icicle"),
      new Note(560, 440, "up ↑"),
      new Shard(345, 420, "r17a"), new Shard(660, 300, "r17b"), new Shard(140, 165, "r17c"),
    ],
  }),

  // 18 THE CHASE: the wall is back and faster. Pits, a trap after the pit, and a ledge that runs away.
  18: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 340,
    torches: [[100, 380], [450, 380], [930, 380]],
    solids: [ground(0, 220), ground(390, 510), ground(600, 640), ground(840, 960), ROOF()],
    ceil: { s1: 30, s2: 30 },
    door: new Door([{ x: 905, y: 416 }]),
    traps: [
      cause(new SpikeWall(R(110, 380, 20, 100), -10, 880, { speed: Math.min(245, 180 * D.hazard) }), "spike_wall"),
      new RunawayLedge(R(700, 480, 100, 60), 40, { reach: 140 }),
      new Note(450, 440, "faster."),
      new Shard(260, 400, "r18a"), new Shard(670, 390, "r18b"), new Shard(870, 420, "r18c"),
    ],
  }),

  // 19 THE LASER GRID: a rolling wave of vertical lasers, and a laser at jump height for jump spammers.
  19: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 120,
    torches: [[60, 380], [470, 300], [930, 380]],
    solids: [ground(0, 200), ground(290, 520), ground(610, 960), ROOF()],
    ceil: { s1: 30, s2: 30 },
    door: new Door([{ x: 905, y: 416 }]),
    doorSpikes: false,   // you land right here after jumping the fake EXIT: spikes too made it near impossible
    traps: [
      cause(new Laser({ x: 160, y: 24, len: 456, vertical: true, period: 2.0 / D.hazard, phase: 0.0 }), "laser"),
      cause(new Laser({ x: 420, y: 24, len: 456, vertical: true, period: 2.0 / D.hazard, phase: 0.33 }), "laser"),
      cause(new Laser({ x: 700, y: 24, len: 456, vertical: true, period: 2.0 / D.hazard, phase: 0.66 }), "laser"),
      cause(new Laser({ x: 250, y: 392, len: 400, vertical: false, period: 2.6 / D.hazard, phase: 0.3 }), "laser"),
      hidden(new FakeDoor(780, 416, { label: "EXIT" }), "fake_door"),
      new Note(330, 440, "wait for it..."),
      new Shard(245, 410, "r19a"), new Shard(565, 410, "r19b"), new Shard(860, 440, "r19c"),
    ],
  }),

  // 20 THE TRAP MASTER: fake floor, the wall, icicles, a bonk, an arrow, and the door runs back once.
  20: (D) => ({
    spawn: { x: 40, y: 440 }, hue: 0,
    torches: [[100, 380], [560, 300], [930, 380]],
    solids: [ground(0, 180), ground(350, 400), ground(490, 640), ground(730, 780), ground(870, 960), ROOF()],
    ceil: { s1: 30, s2: 30, s3: 30, s4: 30 },
    door: new Door([{ x: 905, y: 416 }, { x: 545, y: 416 }], { fleeDist: 100 }),
    traps: [
      cause(new FakeFloor(R(180, 480, 80, 60)), "fake_floor"),
      cause(new SpikeWall(R(120, 380, 20, 100), -10, 470, { speed: Math.min(235, 165 * D.hazard) }), "spike_wall"),
      cause(new FallingSpike(320), "icicle"), cause(new FallingSpike(580, { fake: true }), "icicle"), cause(new FallingSpike(800, { ahead: 150 }), "icicle"),
      cause(new HiddenBlock(650, 384, 70), "invisible_block"),
      cause(new WallArrow(R(760, 400, 40, 80), 957, 462, -1, { speed: 470 * D.hazard }), "arrow"),
      new Note(330, 440, "final room. probably."),
      new Shard(220, 400, "r20a"), new Shard(690, 400, "r20b"), new Shard(860, 440, "r20c"),
    ],
  }),
};

// Build a room from its builder + the current trap layout + difficulty settings.
function buildRoom(roomId, layout, D) {
  const def = TrapRules.roomById(roomId);
  const base = ROOM_BUILDERS[roomId](D);
  const solids = [...base.solids, ...WALLS()];
  const traps = [];
  for (const [id, slot] of Object.entries(def.slots)) {
    const s = buildSlot(layout[id] || "none", { ...slot, id, h: (base.slotH || {})[id] }, D, (base.ceil || {})[id]);
    solids.push(...s.solids);
    traps.push(...s.traps);
  }
  // DOOR TROLL (Normal and Hard): walk up to the real exit and spikes shoot up right in front of it.
  // You have to jump INTO the door. Only for doors that stay put,
  // and not in rooms that set doorSpikes: false.
  const door = base.door;
  if (D.extraTraps >= 1 && base.doorSpikes !== false && door && door.positions.length === 1) {
    const d = door.positions[0], fy = d.y + 64;
    const floorUnder = (x0, x1) => solids.some((q) => Math.abs(q.y - fy) < 2 && q.x <= x0 && q.x + q.w >= x1);
    const left = d.x - 42, right = d.x + 40;
    if (floorUnder(left, left + 40)) traps.push(cause(new PopSpikes(left, fy, 40, R(left - 150, fy - 80, 190, 80), { size: 26, holdOut: 99, speed: 18 }), "door_spikes"));
    if (floorUnder(right, right + 40)) traps.push(cause(new PopSpikes(right, fy, 40, R(right, fy - 80, 190, 80), { size: 26, holdOut: 99, speed: 18 }), "door_spikes"));
  }
  return { ...base, solids, traps: [...traps, ...base.traps] };
}
