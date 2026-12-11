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
  // You have to jump INTO the door. Only for doors that stay put.
  const door = base.door;
  if (D.extraTraps >= 1 && door && door.positions.length === 1) {
    const d = door.positions[0], fy = d.y + 64;
    const floorUnder = (x0, x1) => solids.some((q) => Math.abs(q.y - fy) < 2 && q.x <= x0 && q.x + q.w >= x1);
    const left = d.x - 42, right = d.x + 40;
    if (floorUnder(left, left + 40)) traps.push(cause(new PopSpikes(left, fy, 40, R(left - 150, fy - 80, 190, 80), { size: 26, holdOut: 99, speed: 18 }), "door_spikes"));
    if (floorUnder(right, right + 40)) traps.push(cause(new PopSpikes(right, fy, 40, R(right, fy - 80, 190, 80), { size: 26, holdOut: 99, speed: 18 }), "door_spikes"));
  }
  return { ...base, solids, traps: [...traps, ...base.traps] };
}
