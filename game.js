/* ============================================================
   TRAPMIND — the dungeon that learns how you die.
   Canvas rage platformer, human vs AI.

   Engine (physics, trap classes, rendering, touch controls) is based on
   level-devil / FableDevil by Leonxlnx (MIT License, see LICENSE).
   TRAPMIND adds: rooms built from trap slots, lives, scoring, telemetry
   (js/telemetry.js) and the AI Trap Master (js/trapmaster-client.js,
   api/trapmaster.js). Shared rules: js/trapmind-rules.js.
   ============================================================ */
"use strict";

const W = 960, H = 540;
const cv = document.getElementById("game");
const ctx = cv.getContext("2d");

// ---------------------------------------------------------------- helpers
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const aabb = (a, b) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const R = (x, y, w, h) => ({ x, y, w, h });
const FONT = "'Outfit', system-ui, -apple-system, sans-serif";

// ---------------------------------------------------------------- theme
const DUNGEON = {
  paper: "#0b080d", paper2: "#17111a", ink: "#cdd2dc",
  grid: "rgba(0,0,0,0)", vignette: "rgba(0,0,0,0.6)",
  danger: "#ff4d4d", accent: "#ffb347", door: "#ffb347",
  blood: "#d9322b", bloodDark: "#8f1f1a", dust: "#6b5f55",
  metal: "#5b5560", crack: "rgba(0,0,0,0.5)", wipe: "#060408",
  shadow: "rgba(0,0,0,0.5)",
};
const PALETTES = { dark: DUNGEON, light: DUNGEON };
let theme = PALETTES.dark;

function applyTheme(mode, save = true) {
  theme = PALETTES[mode] || PALETTES.dark;
  document.documentElement.setAttribute("data-theme", mode);
  if (save) { try { localStorage.setItem("fd_theme", mode); } catch {} }
  const t = document.getElementById("ic-theme");
  if (t) t.innerHTML = mode === "dark" ? SUN_PATH : MOON_PATH;
}
function currentMode() { return document.documentElement.getAttribute("data-theme") || "dark"; }
function toggleTheme() { applyTheme(currentMode() === "dark" ? "light" : "dark"); }

// ---------------------------------------------------------------- audio
const AudioFX = (() => {
  let ac = null, muted = false;
  const ensure = () => {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === "suspended") ac.resume();
    return ac;
  };
  function tone(freq, dur, type = "square", vol = 0.12, slide = 0) {
    if (muted) return;
    const a = ensure();
    const o = a.createOscillator(), g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, a.currentTime);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), a.currentTime + dur);
    g.gain.setValueAtTime(vol, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    o.connect(g).connect(a.destination);
    o.start();
    o.stop(a.currentTime + dur + 0.02);
  }
  function noise(dur, vol = 0.25, lp = 900) {
    if (muted) return;
    const a = ensure();
    const len = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = a.createBufferSource();
    src.buffer = buf;
    const f = a.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = lp;
    const g = a.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(a.destination);
    src.start();
  }
  return {
    init: ensure,
    jump: () => tone(330, 0.12, "square", 0.08, 260),
    land: () => noise(0.06, 0.10, 500),
    death: () => { noise(0.25, 0.3, 700); tone(160, 0.3, "sawtooth", 0.14, -110); },
    pop: () => tone(700, 0.07, "square", 0.09, 300),
    rumble: () => noise(0.35, 0.22, 220),
    slam: () => { noise(0.18, 0.3, 350); tone(90, 0.18, "sine", 0.2, -40); },
    poof: () => tone(500, 0.16, "triangle", 0.1, -320),
    bounce: () => tone(300, 0.18, "sine", 0.12, 520),
    zap: () => { tone(1200, 0.12, "sawtooth", 0.07, -700); noise(0.07, 0.1, 1600); },
    beep: () => tone(900, 0.04, "square", 0.04),
    coin: () => { tone(988, 0.07, "square", 0.06); setTimeout(() => tone(1319, 0.12, "square", 0.06), 70); },
    power: () => { [440, 554, 659, 880].forEach((f, i) => setTimeout(() => tone(f, 0.1, "triangle", 0.09), i * 60)); },
    win: () => { [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.16, "square", 0.09), i * 90)); },
    laugh: () => { [300, 260, 300, 260, 220].forEach((f, i) => setTimeout(() => tone(f, 0.09, "sawtooth", 0.06), i * 110)); },
    toggleMute: () => { muted = !muted; return muted; },
    isMuted: () => muted,
  };
})();

// ---------------------------------------------------------------- input
const keys = {};
let jumpBuffered = 0;
addEventListener("keydown", (e) => {
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(e.key)) e.preventDefault();
  if (!keys[e.code]) {
    if (["Space", "ArrowUp", "KeyW"].includes(e.code)) jumpBuffered = 0.12;
  }
  keys[e.code] = true;
  if (e.code === "KeyR" && Game.state === "play") Game.restartLevel(true);
  if ((e.code === "Enter" || e.code === "Space") && Game.state === "verdict") Game.resumeAfterVerdict();
  if (e.code === "KeyM") setMuteIcon(AudioFX.toggleMute());
  if (e.code === "KeyF") toggleFullscreen();
  AudioFX.init();
});
addEventListener("keyup", (e) => (keys[e.code] = false));

// touch input (mobile)
const touch = { left: false, right: false, jump: false };
const IS_TOUCH = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;

const heldLeft = () => keys["ArrowLeft"] || keys["KeyA"] || touch.left;
const heldRight = () => keys["ArrowRight"] || keys["KeyD"] || touch.right;
const heldJump = () => keys["Space"] || keys["ArrowUp"] || keys["KeyW"] || touch.jump;

// ---------------------------------------------------------------- particles
const particles = [];
function spawnBlood(x, y) {
  for (let i = 0; i < 26; i++) {
    const a = rand(-Math.PI, 0), s = rand(120, 420);
    particles.push({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      r: rand(2.5, 6), life: rand(0.5, 1.1), t: 0,
      color: Math.random() < 0.8 ? theme.blood : theme.bloodDark, grav: true,
    });
  }
}
function spawnDust(x, y, n = 6, color = null) {
  for (let i = 0; i < n; i++) {
    particles.push({
      x: x + rand(-10, 10), y, vx: rand(-60, 60), vy: rand(-90, -20),
      r: rand(2, 4.5), life: rand(0.25, 0.5), t: 0, color: color || theme.dust, grav: false,
    });
  }
}
function spawnPoof(x, y) {
  for (let i = 0; i < 14; i++) {
    const a = rand(0, Math.PI * 2), s = rand(40, 160);
    particles.push({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      r: rand(3, 7), life: rand(0.3, 0.55), t: 0, color: theme.accent, grav: false,
    });
  }
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.t += dt;
    if (p.t > p.life) { particles.splice(i, 1); continue; }
    if (p.grav) p.vy += 1300 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
}
function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = 1 - p.t / p.life;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- blood stains (persist until respawn)
let stains = [];
function addStain(x, y) {
  for (let i = 0; i < 8; i++) stains.push({ x: x + rand(-26, 26), y: y + rand(-4, 4), r: rand(3, 9) });
}

// ================================================================ TRAPS
// Every trap implements: update(dt,g), solids() -> [rects], kills() -> [rects], draw()

class CollapseFloor {
  constructor(rect, trigger, opts = {}) {
    this.rect = { ...rect };
    this.trigger = trigger;
    this.shakeTime = opts.shakeTime ?? 0.18;
    this.delay = opts.delay ?? 0;
    this.reset();
  }
  reset() { this.state = "idle"; this.t = 0; this.dy = 0; this.vy = 0; }
  update(dt, g) {
    if (this.state === "idle" && aabb(g.player, this.trigger)) {
      this.state = "wait"; this.t = 0;
    } else if (this.state === "wait") {
      this.t += dt;
      if (this.t >= this.delay) { this.state = "shake"; this.t = 0; AudioFX.rumble(); g.shake(4, 0.18); }
    } else if (this.state === "shake") {
      this.t += dt;
      if (this.t >= this.shakeTime) { this.state = "fall"; AudioFX.pop(); }
    } else if (this.state === "fall") {
      this.vy += 2400 * dt;
      this.dy += this.vy * dt;
    }
  }
  solids() { return this.state === "fall" ? [] : [this.rect]; }
  kills() { return []; }
  draw() {
    if (this.dy > H) return;
    const r = this.rect;
    let ox = 0;
    if (this.state === "shake") ox = rand(-2.5, 2.5);
    ctx.fillStyle = theme.ink;
    if (this.state === "fall") {
      const n = Math.max(2, Math.floor(r.w / 46));
      const cw = r.w / n;
      for (let i = 0; i < n; i++) {
        const wob = Math.sin(i * 7.3) * this.dy * 0.18;
        drawStone(r.x + i * cw + 1, r.y + this.dy + wob, cw - 2, r.h);
      }
    } else {
      drawStone(r.x + ox, r.y, r.w, r.h);
    }
  }
}

class PopSpikes {
  constructor(x, y, w, trigger, opts = {}) {
    this.x = x; this.y = y; this.w = w;
    this.dir = opts.dir ?? "up";
    this.size = opts.size ?? 26;
    this.delay = opts.delay ?? 0;
    this.trigger = trigger; // null => periodic
    this.period = opts.period ?? 0;
    this.phase = opts.phase ?? 0;
    this.holdOut = opts.holdOut ?? 0.8;
    this.speed = opts.speed ?? 14;
    this.reset();
  }
  reset() { this.out = 0; this.state = this.trigger ? "idle" : "cycle"; this.t = -this.delay; this.ct = this.phase; }
  update(dt, g) {
    if (this.state === "idle") {
      if (aabb(g.player, this.trigger)) { this.state = "popping"; this.t = -this.delay; }
    } else if (this.state === "popping") {
      this.t += dt;
      if (this.t >= 0) {
        if (this.out === 0) AudioFX.pop();
        this.out = clamp(this.out + this.speed * dt, 0, 1);
      }
    } else if (this.state === "cycle") {
      this.ct += dt;
      const cyc = this.ct % this.period;
      if (cyc < this.holdOut) {
        if (this.out < 0.1) AudioFX.pop();
        this.out = clamp(this.out + this.speed * dt, 0, 1);
      } else {
        this.out = clamp(this.out - this.speed * 0.6 * dt, 0, 1);
      }
    }
  }
  solids() { return []; }
  kills() {
    if (this.out < 0.45) return [];
    const h = this.size * this.out - 6;
    if (this.dir === "up") return [R(this.x + 4, this.y - h, this.w - 8, h)];
    return [R(this.x + 4, this.y, this.w - 8, h)];
  }
  draw() {
    if (this.out <= 0.01) return;
    const h = this.size * this.out;
    const n = Math.max(2, Math.round(this.w / 18));
    const sw = this.w / n;
    ctx.fillStyle = theme.ink;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const bx = this.x + i * sw;
      if (this.dir === "up") {
        ctx.moveTo(bx, this.y);
        ctx.lineTo(bx + sw / 2, this.y - h);
        ctx.lineTo(bx + sw, this.y);
      } else {
        ctx.moveTo(bx, this.y);
        ctx.lineTo(bx + sw / 2, this.y + h);
        ctx.lineTo(bx + sw, this.y);
      }
    }
    ctx.fill();
  }
}

class FallBlock {
  constructor(rect, trigger, opts = {}) {
    this.home = { ...rect };
    this.trigger = trigger;
    this.shakeT = opts.shakeTime ?? 0.12;
    this.floorY = opts.floorY ?? 480;
    this.reset();
  }
  reset() { this.rect = { ...this.home }; this.state = "idle"; this.t = 0; this.vy = 0; }
  update(dt, g) {
    if (this.state === "idle" && aabb(g.player, this.trigger)) {
      this.state = "shake"; this.t = 0; AudioFX.rumble();
    } else if (this.state === "shake") {
      this.t += dt;
      if (this.t > this.shakeT) this.state = "fall";
    } else if (this.state === "fall") {
      this.vy += 3000 * dt;
      this.rect.y += this.vy * dt;
      if (this.rect.y + this.rect.h >= this.floorY) {
        this.rect.y = this.floorY - this.rect.h;
        this.state = "landed";
        AudioFX.slam();
        g.shake(7, 0.22);
        spawnDust(this.rect.x + this.rect.w / 2, this.floorY, 12);
      }
    }
  }
  solids() { return this.state === "fall" ? [] : [this.rect]; }
  kills() { return this.state === "fall" ? [R(this.rect.x + 3, this.rect.y + 4, this.rect.w - 6, this.rect.h - 4)] : []; }
  draw() {
    const r = this.rect;
    let ox = this.state === "shake" ? rand(-2, 2) : 0;
    ctx.fillStyle = theme.ink;
    drawStone(r.x + ox, r.y, r.w, r.h);
    ctx.strokeStyle = theme.crack;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r.x + r.w * 0.3 + ox, r.y);
    ctx.lineTo(r.x + r.w * 0.45 + ox, r.y + r.h * 0.5);
    ctx.lineTo(r.x + r.w * 0.32 + ox, r.y + r.h);
    ctx.stroke();
  }
}

class Crusher {
  constructor(x, w, opts = {}) {
    this.x = x; this.w = w;
    this.topY = opts.topY ?? 0;
    this.headH = opts.headH ?? 46;
    this.floorY = opts.floorY ?? 480;
    this.period = opts.period ?? 0;
    this.phase = opts.phase ?? 0;
    this.trigger = opts.trigger ?? null;
    this.slamSpeed = opts.slamSpeed ?? 1500;
    this.upSpeed = opts.upSpeed ?? 240;
    this.holdT = opts.hold ?? 0.32;
    this.reset();
  }
  reset() {
    this.y = this.topY;
    this.state = this.trigger ? "armed" : "waiting";
    this.t = this.phase;
    this.slammed = false;
  }
  update(dt, g) {
    const maxY = this.floorY - this.headH;
    if (this.state === "armed") {
      if (aabb(g.player, this.trigger)) { this.state = "slam"; }
    } else if (this.state === "waiting") {
      this.t += dt;
      if (this.t >= this.period) { this.t = 0; this.state = "slam"; }
    } else if (this.state === "slam") {
      this.y += this.slamSpeed * dt;
      if (this.y >= maxY) {
        this.y = maxY;
        this.state = "hold"; this.t = 0;
        if (!this.slammed) { AudioFX.slam(); g.shake(6, 0.18); spawnDust(this.x + this.w / 2, this.floorY, 10); }
        this.slammed = true;
      }
    } else if (this.state === "hold") {
      this.t += dt;
      if (this.t >= this.holdT) this.state = "rise";
    } else if (this.state === "rise") {
      this.y -= this.upSpeed * dt;
      if (this.y <= this.topY) {
        this.y = this.topY;
        this.slammed = false;
        this.state = this.trigger ? "spent" : "waiting";
        this.t = 0;
      }
    }
  }
  headRect() { return R(this.x, this.y, this.w, this.headH); }
  solids() { return [this.headRect()]; }
  kills() {
    if (this.state === "slam") return [R(this.x + 2, this.y + this.headH - 14, this.w - 4, 16)];
    return [];
  }
  draw() {
    ctx.fillStyle = theme.metal;
    ctx.fillRect(this.x + this.w / 2 - 9, this.topY, 18, this.y - this.topY + 4);
    const h = this.headRect();
    ctx.fillStyle = theme.ink;
    ctx.fillRect(h.x, h.y, h.w, h.h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(h.x, h.y + h.h - 12, h.w, 12);
    ctx.clip();
    ctx.fillStyle = theme.accent;
    for (let i = -1; i < h.w / 16 + 1; i++) {
      ctx.beginPath();
      ctx.moveTo(h.x + i * 16, h.y + h.h);
      ctx.lineTo(h.x + i * 16 + 8, h.y + h.h - 12);
      ctx.lineTo(h.x + i * 16 + 16, h.y + h.h - 12);
      ctx.lineTo(h.x + i * 16 + 8, h.y + h.h);
      ctx.fill();
    }
    ctx.restore();
  }
}

class CrumblePlatform {
  constructor(rect, opts = {}) {
    this.home = { ...rect };
    this.delay = opts.delay ?? 0.35;
    this.reset();
  }
  reset() { this.rect = { ...this.home }; this.state = "idle"; this.t = 0; this.vy = 0; }
  update(dt, g) {
    if (this.state === "idle") {
      const p = g.player;
      const standing = p.grounded &&
        Math.abs(p.y + p.h - this.rect.y) < 3 &&
        p.x + p.w > this.rect.x && p.x < this.rect.x + this.rect.w;
      if (standing) { this.state = "shaking"; this.t = 0; AudioFX.rumble(); }
    } else if (this.state === "shaking") {
      this.t += dt;
      if (this.t >= this.delay) this.state = "fall";
    } else if (this.state === "fall") {
      this.vy += 2400 * dt;
      this.rect.y += this.vy * dt;
    }
  }
  solids() { return this.state === "fall" ? [] : [this.rect]; }
  kills() { return []; }
  draw() {
    if (this.rect.y > H + 40) return;
    const ox = this.state === "shaking" ? rand(-2, 2) : 0;
    ctx.fillStyle = theme.ink;
    drawStone(this.rect.x + ox, this.rect.y, this.rect.w, this.rect.h);
    ctx.fillStyle = theme.crack;
    for (let i = 1; i < 3; i++)
      ctx.fillRect(this.rect.x + (this.rect.w / 3) * i - 1 + ox, this.rect.y + 2, 2, this.rect.h - 4);
  }
}

class SlidingHole {
  constructor(x0, x1, opts = {}) {
    this.x0 = x0; this.x1 = x1;
    this.y = opts.y ?? 480;
    this.h = opts.h ?? 60;
    this.gapW = opts.gapW ?? 92;
    this.startGap = opts.startGap ?? x1 - 100;
    this.speed = opts.speed ?? 130;
    this.trigger = opts.trigger ?? null;
    this.homing = opts.homing ?? true;
    this.reset();
  }
  reset() { this.gx = this.startGap; this.active = !this.trigger; }
  update(dt, g) {
    if (!this.active && this.trigger && aabb(g.player, this.trigger)) { this.active = true; AudioFX.rumble(); }
    if (!this.active) return;
    const target = clamp(g.player.x + g.player.w / 2, this.x0 + this.gapW / 2 + 4, this.x1 - this.gapW / 2 - 4);
    const d = target - this.gx;
    const step = clamp(d, -this.speed * dt, this.speed * dt);
    this.gx += step;
  }
  solids() {
    const gl = this.gx - this.gapW / 2, gr = this.gx + this.gapW / 2;
    const out = [];
    if (gl > this.x0 + 2) out.push(R(this.x0, this.y, gl - this.x0, this.h));
    if (gr < this.x1 - 2) out.push(R(gr, this.y, this.x1 - gr, this.h));
    return out;
  }
  kills() { return []; }
  draw() {
    ctx.fillStyle = theme.ink;
    for (const s of this.solids()) drawStone(s.x, s.y, s.w, s.h);
    const gl = this.gx - this.gapW / 2, gr = this.gx + this.gapW / 2;
    ctx.fillStyle = theme.ink;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      ctx.moveTo(gl, this.y + i * 18);
      ctx.lineTo(gl + 7, this.y + i * 18 + 9);
      ctx.lineTo(gl, this.y + i * 18 + 18);
      ctx.moveTo(gr, this.y + i * 18);
      ctx.lineTo(gr - 7, this.y + i * 18 + 9);
      ctx.lineTo(gr, this.y + i * 18 + 18);
    }
    ctx.fill();
  }
}

class StaticSpikes {
  constructor(x, y, w, opts = {}) {
    this.x = x; this.y = y; this.w = w;
    this.size = opts.size ?? 26;
    this.dir = opts.dir ?? "up";
  }
  reset() {}
  update() {}
  solids() { return []; }
  kills() {
    if (this.dir === "up") return [R(this.x + 4, this.y - this.size + 8, this.w - 8, this.size - 8)];
    return [R(this.x + 4, this.y, this.w - 8, this.size - 8)];
  }
  draw() {
    const n = Math.max(2, Math.round(this.w / 18)), sw = this.w / n;
    ctx.fillStyle = theme.ink;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const bx = this.x + i * sw;
      if (this.dir === "up") {
        ctx.moveTo(bx, this.y); ctx.lineTo(bx + sw / 2, this.y - this.size); ctx.lineTo(bx + sw, this.y);
      } else {
        ctx.moveTo(bx, this.y); ctx.lineTo(bx + sw / 2, this.y + this.size); ctx.lineTo(bx + sw, this.y);
      }
    }
    ctx.fill();
  }
}

class InvertZone {
  constructor(rect) { this.rect = rect; }
  reset() {}
  update(dt, g) { if (aabb(g.player, this.rect)) g.invertControls = true; }
  solids() { return []; }
  kills() { return []; }
  draw() {
    ctx.save();
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = theme.accent;
    ctx.fillRect(this.rect.x, this.rect.y, this.rect.w, this.rect.h);
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = theme.accent;
    ctx.font = `900 30px ${FONT}`;
    ctx.textAlign = "center";
    ctx.translate(this.rect.x + this.rect.w / 2, this.rect.y + 60);
    ctx.rotate(Math.PI);
    ctx.fillText("?", 0, 0);
    ctx.restore();
  }
}

// ---------------------------------------------------------------- NEW TRAPS

class MovingPlatform {
  // ferries the player. Moves between (x,y) and (toX,toY) with easing + pause at ends.
  constructor(rect, opts = {}) {
    this.w = rect.w; this.h = rect.h;
    this.ax = rect.x; this.ay = rect.y;
    this.bx = opts.toX ?? rect.x; this.by = opts.toY ?? rect.y;
    this.speed = opts.speed ?? 80;
    this.phase = opts.phase ?? 0;
    this.pause = opts.pause ?? 0;
    this.reset();
  }
  reset() {
    const dist = Math.hypot(this.bx - this.ax, this.by - this.ay) || 1;
    this.travel = dist / this.speed;
    this.cycle = this.travel * 2 + this.pause * 2;
    this.t = this.phase * this.cycle;
    const p = this._posAt(this.t);
    this.px = p.x; this.py = p.y; this.dx = 0; this.dy = 0;
  }
  _posAt(t) {
    let u = ((t % this.cycle) + this.cycle) % this.cycle;
    let f;
    if (u < this.travel) f = u / this.travel;
    else if (u < this.travel + this.pause) f = 1;
    else if (u < this.travel * 2 + this.pause) f = 1 - (u - this.travel - this.pause) / this.travel;
    else f = 0;
    const e = easeInOut(f);
    return { x: lerp(this.ax, this.bx, e), y: lerp(this.ay, this.by, e) };
  }
  update(dt, g) {
    const prevx = this.px, prevy = this.py;
    this.t += dt;
    const p = this._posAt(this.t);
    this.px = p.x; this.py = p.y;
    this.dx = this.px - prevx; this.dy = this.py - prevy;
    const pl = g.player;
    const onTop = pl.vy >= -1 &&
      pl.x + pl.w > prevx + 2 && pl.x < prevx + this.w - 2 &&
      Math.abs((pl.y + pl.h) - prevy) <= 8;
    if (onTop) { pl.x += this.dx; pl.y += this.dy; }
  }
  solids() { return [R(this.px, this.py, this.w, this.h)]; }
  kills() { return []; }
  draw() {
    ctx.fillStyle = theme.ink;
    roundRect(this.px, this.py, this.w, this.h, 4); ctx.fill();
    ctx.fillStyle = theme.paper;
    for (let i = 0; i < 3; i++)
      ctx.fillRect(this.px + this.w / 2 - 14 + i * 12, this.py + this.h / 2 - 1.5, 6, 3);
  }
}

class Conveyor {
  // a solid belt that pushes whoever stands on it.
  constructor(rect, opts = {}) {
    this.rect = { ...rect };
    this.dir = opts.dir ?? 1;
    this.force = opts.force ?? 150;
    this.reset();
  }
  reset() { this.t = 0; }
  update(dt, g) {
    this.t += dt * this.dir;
    const p = g.player, r = this.rect;
    const standing = p.grounded && Math.abs((p.y + p.h) - r.y) < 4 &&
      p.x + p.w > r.x && p.x < r.x + r.w;
    if (standing) p.x += this.dir * this.force * dt;
  }
  solids() { return [this.rect]; }
  kills() { return []; }
  draw() {
    const r = this.rect;
    ctx.fillStyle = theme.ink;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    ctx.fillStyle = theme.paper;
    const off = (this.t * 70) % 40;
    for (let x = r.x - 40 + off; x < r.x + r.w; x += 40) {
      ctx.beginPath();
      if (this.dir > 0) {
        ctx.moveTo(x, r.y + 10); ctx.lineTo(x + 12, r.y + r.h / 2); ctx.lineTo(x, r.y + r.h - 10);
      } else {
        ctx.moveTo(x + 12, r.y + 10); ctx.lineTo(x, r.y + r.h / 2); ctx.lineTo(x + 12, r.y + r.h - 10);
      }
      ctx.lineWidth = 3; ctx.strokeStyle = theme.paper; ctx.stroke();
    }
    ctx.restore();
  }
}

class Spring {
  // non-solid bounce pad. preserves horizontal momentum for running spring-jumps.
  constructor(x, y, opts = {}) {
    this.x = x; this.y = y; this.w = opts.w ?? 50; this.h = opts.h ?? 14;
    this.power = opts.power ?? -980;
    this.reset();
  }
  reset() { this.c = 0; }
  update(dt, g) {
    this.c = Math.max(0, this.c - dt * 5);
    const p = g.player;
    const overX = p.x + p.w > this.x + 3 && p.x < this.x + this.w - 3;
    const bottom = p.y + p.h;
    if (overX && p.vy >= 0 && bottom >= this.y - 6 && bottom <= this.y + 40) {
      p.y = this.y - p.h;
      p.vy = this.power;
      p.grounded = false;
      this.c = 1;
      AudioFX.bounce();
      spawnDust(this.x + this.w / 2, this.y, 6);
    }
  }
  solids() { return []; }
  kills() { return []; }
  draw() {
    const comp = this.c * 6;
    const top = this.y + comp;
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    const coils = 3;
    for (let i = 0; i <= coils; i++) {
      const yy = lerp(this.y + this.h + 6, top + 4, i / coils);
      const xx = this.x + (i % 2 === 0 ? 6 : this.w - 6);
      if (i === 0) ctx.moveTo(this.x + 6, yy); else ctx.lineTo(xx, yy);
    }
    ctx.stroke();
    ctx.fillStyle = theme.accent;
    roundRect(this.x, top, this.w, 7, 3); ctx.fill();
  }
}

class Saw {
  // spinning blade gliding along a polyline (ping-pong).
  constructor(path, opts = {}) {
    this.path = path.map((p) => ({ ...p }));
    this.r = opts.r ?? 22;
    this.speed = opts.speed ?? 130;
    this.reset();
  }
  reset() {
    this.seg = 0; this.dir = 1; this.f = 0; this.spin = 0;
    this.x = this.path[0].x; this.y = this.path[0].y;
  }
  update(dt) {
    this.spin += dt * 9;
    if (this.path.length < 2) return;
    const a = this.path[this.seg];
    const b = this.path[this.seg + this.dir];
    if (!b) { this.dir *= -1; return; }
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    this.f += (this.speed * dt) / len;
    while (this.f >= 1) {
      this.f -= 1;
      this.seg += this.dir;
      if (this.seg + this.dir < 0 || this.seg + this.dir >= this.path.length) {
        this.dir *= -1;
      }
    }
    const a2 = this.path[this.seg], b2 = this.path[this.seg + this.dir] || a2;
    this.x = lerp(a2.x, b2.x, this.f);
    this.y = lerp(a2.y, b2.y, this.f);
  }
  solids() { return []; }
  kills() { return [R(this.x - this.r * 0.66, this.y - this.r * 0.66, this.r * 1.32, this.r * 1.32)]; }
  draw() {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.spin);
    ctx.fillStyle = theme.ink;
    const teeth = 10;
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
      const a0 = (i / teeth) * Math.PI * 2;
      const a1 = ((i + 0.5) / teeth) * Math.PI * 2;
      ctx.lineTo(Math.cos(a0) * this.r, Math.sin(a0) * this.r);
      ctx.lineTo(Math.cos(a1) * this.r * 0.74, Math.sin(a1) * this.r * 0.74);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = theme.paper;
    ctx.beginPath(); ctx.arc(0, 0, this.r * 0.26, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

class Laser {
  // telegraphed beam. off -> warn -> fire, cyclic.
  constructor(opts = {}) {
    this.x = opts.x; this.y = opts.y; this.len = opts.len ?? 400;
    this.vertical = opts.vertical ?? false;
    this.thick = opts.thick ?? 10;
    this.period = opts.period ?? 2.2;
    this.warn = opts.warn ?? 0.55;
    this.fire = opts.fire ?? 0.5;
    this.phase = opts.phase ?? 0;
    this.reset();
  }
  reset() { this.t = this.phase * this.period; this.fired = false; }
  update(dt) {
    this.t += dt;
    const st = this._state();
    if (st === "fire" && !this.fired) { AudioFX.zap(); this.fired = true; }
    if (st !== "fire") this.fired = false;
    if (st === "warn" && Math.random() < 0.06) AudioFX.beep();
  }
  _state() {
    const u = this.t % this.period;
    if (u < this.period - this.warn - this.fire) return "off";
    if (u < this.period - this.fire) return "warn";
    return "fire";
  }
  _beam() {
    return this.vertical
      ? R(this.x - this.thick / 2, this.y, this.thick, this.len)
      : R(this.x, this.y - this.thick / 2, this.len, this.thick);
  }
  solids() { return []; }
  kills() { return this._state() === "fire" ? [this._beam()] : []; }
  draw() {
    const st = this._state();
    // emitter nubs
    ctx.fillStyle = theme.metal;
    if (this.vertical) {
      ctx.fillRect(this.x - 8, this.y - 8, 16, 8);
      ctx.fillRect(this.x - 8, this.y + this.len, 16, 8);
    } else {
      ctx.fillRect(this.x - 8, this.y - 8, 8, 16);
      ctx.fillRect(this.x + this.len, this.y - 8, 8, 16);
    }
    if (st === "off") return;
    const b = this._beam();
    if (st === "warn") {
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = theme.danger;
      ctx.setLineDash([8, 8]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (this.vertical) { ctx.moveTo(this.x, this.y); ctx.lineTo(this.x, this.y + this.len); }
      else { ctx.moveTo(this.x, this.y); ctx.lineTo(this.x + this.len, this.y); }
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = theme.danger;
      ctx.fillRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      ctx.globalAlpha = 1;
      ctx.fillStyle = theme.danger;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = theme.paper;
      ctx.globalAlpha = 0.5;
      if (this.vertical) ctx.fillRect(b.x + b.w / 2 - 1, b.y, 2, b.h);
      else ctx.fillRect(b.x, b.y + b.h / 2 - 1, b.w, 2);
      ctx.restore();
    }
  }
}

class Teleporter {
  // step in A -> appear at B (and back if twoWay).
  constructor(ax, ay, bx, by, opts = {}) {
    const w = opts.w ?? 30, h = opts.h ?? 48;
    this.a = R(ax, ay, w, h);
    this.b = R(bx, by, w, h);
    this.twoWay = opts.twoWay ?? true;
    this.reset();
  }
  reset() { this.cool = 0; this.t = 0; }
  update(dt, g) {
    this.t += dt;
    this.cool = Math.max(0, this.cool - dt);
    if (this.cool > 0) return;
    const p = g.player;
    const warp = (from, to) => {
      spawnPoof(from.x + from.w / 2, from.y + from.h / 2);
      p.x = to.x + to.w / 2 - p.w / 2;
      p.y = to.y + to.h - p.h;
      p.vx = 0;
      this.cool = 0.45;
      AudioFX.poof();
      spawnPoof(to.x + to.w / 2, to.y + to.h / 2);
    };
    if (aabb(p, this.a)) warp(this.a, this.b);
    else if (this.twoWay && aabb(p, this.b)) warp(this.b, this.a);
  }
  solids() { return []; }
  kills() { return []; }
  _portal(r) {
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    ctx.ellipse(0, 0, r.w / 2 - 2, r.h / 2 - 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const a = this.t * 2 + i * 2.1;
      ctx.beginPath();
      ctx.ellipse(0, 0, (r.w / 2 - 4) * (0.4 + 0.2 * i), (r.h / 2 - 4) * (0.4 + 0.2 * i), a, 0, Math.PI * 1.4);
      ctx.stroke();
    }
    ctx.restore();
  }
  draw() { this._portal(this.a); if (this.twoWay) this._portal(this.b); else this._portal(this.b); }
}

class Button {
  // floor switch. sets g.flags[key]. momentary or latching.
  constructor(x, y, key, opts = {}) {
    this.x = x; this.y = y; this.w = opts.w ?? 44; this.h = 10;
    this.key = key;
    this.momentary = opts.momentary ?? false;
    this.reset();
  }
  reset() { this.pressed = false; this.dip = 0; }
  update(dt, g) {
    const hit = R(this.x, this.y - 8, this.w, this.h + 12);
    const on = aabb(g.player, hit);
    if (this.momentary) { this.pressed = on; }
    else if (on) { if (!this.pressed) AudioFX.beep(); this.pressed = true; }
    g.flags[this.key] = this.pressed;
    this.dip = clamp(this.dip + (this.pressed ? 1 : -1) * dt * 8, 0, 1);
  }
  solids() { return []; }
  kills() { return []; }
  draw() {
    ctx.fillStyle = theme.metal;
    ctx.fillRect(this.x + 4, this.y + 4, this.w - 8, this.h);
    ctx.fillStyle = this.pressed ? theme.accent : theme.ink;
    roundRect(this.x, this.y + this.dip * 5, this.w, 7, 3); ctx.fill();
  }
}

class Gate {
  // solid when closed; slides into the ceiling when its flag opens it.
  constructor(rect, key, opts = {}) {
    this.rect = { ...rect };
    this.key = key;
    this.invert = opts.invert ?? false;
    this.reset();
  }
  reset() { this.open = 0; }
  update(dt, g) {
    let want = !!g.flags[this.key];
    if (this.invert) want = !want;
    this.open = clamp(this.open + (want ? 1 : -1) * dt * 4, 0, 1);
  }
  _cur() {
    const r = this.rect;
    const shift = this.open * (r.h + 4);
    return R(r.x, r.y - shift, r.w, r.h);
  }
  solids() { return this.open > 0.92 ? [] : [this._cur()]; }
  kills() { return []; }
  draw() {
    const c = this._cur();
    ctx.fillStyle = theme.ink;
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.fillStyle = theme.accent;
    for (let i = 0; i < 3; i++) ctx.fillRect(c.x + c.w / 2 - 2, c.y + 10 + i * (c.h / 3), 4, c.h / 6);
  }
}

class BlinkPlatform {
  // solid platform that phases in and out on a timer.
  constructor(rect, opts = {}) {
    this.rect = { ...rect };
    this.period = opts.period ?? 1.8;
    this.onFrac = opts.onFrac ?? 0.5;
    this.phase = opts.phase ?? 0;
    this.reset();
  }
  reset() { this.t = this.phase * this.period; }
  update(dt) { this.t += dt; }
  _on() { return (this.t % this.period) < this.period * this.onFrac; }
  solids() { return this._on() ? [this.rect] : []; }
  kills() { return []; }
  draw() {
    const on = this._on();
    const r = this.rect;
    if (on) {
      ctx.fillStyle = theme.ink;
      roundRect(r.x, r.y, r.w, r.h, 4); ctx.fill();
    } else {
      ctx.save();
      ctx.globalAlpha = 0.18;
      ctx.strokeStyle = theme.ink;
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      roundRect(r.x, r.y, r.w, r.h, 4); ctx.stroke();
      ctx.restore();
    }
  }
}

class Pendulum {
  // swinging spiked bob mounted at (px,py).
  constructor(px, py, opts = {}) {
    this.px = px; this.py = py;
    this.len = opts.len ?? 380;
    this.amp = opts.amp ?? 0.85;
    this.speed = opts.speed ?? 1.6;
    this.r = opts.r ?? 18;
    this.phase = opts.phase ?? 0;
    this.reset();
  }
  reset() { this.t = this.phase; }
  update(dt) { this.t += dt; }
  _ang() { return Math.sin(this.t * this.speed) * this.amp; }
  _bob() { const a = this._ang(); return { x: this.px + Math.sin(a) * this.len, y: this.py + Math.cos(a) * this.len }; }
  solids() { return []; }
  kills() { const b = this._bob(); return [R(b.x - this.r * 0.66, b.y - this.r * 0.66, this.r * 1.32, this.r * 1.32)]; }
  draw() {
    const b = this._bob();
    ctx.strokeStyle = theme.metal;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(this.px, this.py); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.fillStyle = theme.ink;
    ctx.beginPath(); ctx.arc(this.px, this.py, 5, 0, Math.PI * 2); ctx.fill();
    // spiked bob
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.fillStyle = theme.ink;
    const teeth = 8;
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
      const a0 = (i / teeth) * Math.PI * 2;
      const a1 = ((i + 0.5) / teeth) * Math.PI * 2;
      ctx.lineTo(Math.cos(a0) * this.r, Math.sin(a0) * this.r);
      ctx.lineTo(Math.cos(a1) * this.r * 0.7, Math.sin(a1) * this.r * 0.7);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}

class Turret {
  // fires projectiles horizontally on a timer.
  constructor(x, y, opts = {}) {
    this.x = x; this.y = y;
    this.dir = opts.dir ?? -1;
    this.period = opts.period ?? 1.6;
    this.speed = opts.speed ?? 260;
    this.phase = opts.phase ?? 0;
    this.r = opts.r ?? 7;
    this.reset();
  }
  reset() { this.t = this.phase * this.period; this.shots = []; }
  update(dt) {
    this.t += dt;
    if (this.t >= this.period) { this.t -= this.period; this.shots.push({ x: this.x, y: this.y }); AudioFX.pop(); }
    for (const s of this.shots) s.x += this.dir * this.speed * dt;
    this.shots = this.shots.filter((s) => s.x > -30 && s.x < W + 30);
  }
  solids() { return []; }
  kills() { return this.shots.map((s) => R(s.x - this.r, s.y - this.r, this.r * 2, this.r * 2)); }
  draw() {
    ctx.fillStyle = theme.metal;
    ctx.fillRect(this.x - (this.dir < 0 ? 4 : 14), this.y - 11, 18, 22);
    ctx.fillRect(this.x + (this.dir < 0 ? -14 : 6), this.y - 4, 10, 8);
    ctx.fillStyle = theme.danger;
    for (const s of this.shots) {
      ctx.beginPath(); ctx.arc(s.x, s.y, this.r, 0, Math.PI * 2); ctx.fill();
    }
  }
}

// ---------------------------------------------------------------- door
function drawDoorShape(x, y, w, h) {
  const glow = ctx.createRadialGradient(x + w / 2, y + h / 2, 4, x + w / 2, y + h / 2, 70);
  glow.addColorStop(0, "rgba(255,180,80,0.28)");
  glow.addColorStop(1, "rgba(255,180,80,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(x - 60, y - 50, w + 120, h + 90);
  const arch = () => {
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + 14);
    ctx.quadraticCurveTo(x, y, x + w / 2, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + 14);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
  };
  ctx.fillStyle = "#2a1a12"; arch(); ctx.fill();
  ctx.save(); arch(); ctx.clip();
  ctx.fillStyle = "#7a4a26";
  ctx.fillRect(x + 3, y + 3, w - 6, h);
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  for (let i = 1; i < 3; i++) ctx.fillRect(x + (w / 3) * i - 1, y, 2, h);
  ctx.fillStyle = "#3b2416";
  ctx.fillRect(x, y + 18, w, 4); ctx.fillRect(x, y + h - 18, w, 4);
  ctx.restore();
  ctx.fillStyle = "#ffcf6b";
  ctx.beginPath();
  ctx.arc(x + w - 9, y + h / 2 + 4, 3, 0, Math.PI * 2);
  ctx.fill();
}
function drawExitSign(x, y, w, label) {
  ctx.save();
  ctx.font = `900 12px ${FONT}`;
  const tw = ctx.measureText(label).width + 14;
  const sx = x + w / 2 - tw / 2, sy = y - 26;
  ctx.shadowColor = "rgba(80,255,140,0.8)";
  ctx.shadowBlur = 10;
  ctx.fillStyle = "#123a22";
  ctx.fillRect(sx, sy, tw, 18);
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#5dff9a";
  ctx.textAlign = "center";
  ctx.fillText(label, x + w / 2, sy + 13.5);
  ctx.restore();
}

class FakeDoor {
  constructor(x, y, opts = {}) {
    this.x = x; this.y = y; this.w = 38; this.h = 64;
    this.label = opts.label ?? null;
    this.reset();
  }
  reset() { this.sprung = false; this.out = 0; }
  update(dt, g) {
    if (!this.sprung && aabb(g.player, R(this.x - 2, this.y, this.w + 4, this.h))) {
      this.sprung = true;
      AudioFX.laugh();
    }
    if (this.sprung) this.out = clamp(this.out + 16 * dt, 0, 1);
  }
  solids() { return []; }
  kills() { return this.out > 0.4 ? [R(this.x - 6, this.y, this.w + 12, this.h)] : []; }
  draw() {
    drawDoorShape(this.x, this.y, this.w, this.h);
    if (this.label) drawExitSign(this.x, this.y, this.w, this.label);
    if (this.out > 0.01) {
      const n = 4;
      ctx.fillStyle = theme.ink;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const by = this.y + this.h - i * (this.h / n);
        const len = 30 * this.out;
        ctx.moveTo(this.x + 4, by);
        ctx.lineTo(this.x - len, by - this.h / n / 2);
        ctx.lineTo(this.x + 4, by - this.h / n);
        ctx.moveTo(this.x + this.w - 4, by);
        ctx.lineTo(this.x + this.w + len, by - this.h / n / 2);
        ctx.lineTo(this.x + this.w - 4, by - this.h / n);
      }
      ctx.fill();
    }
  }
}

class Door {
  constructor(positions, opts = {}) {
    this.positions = positions.map((p) => ({ ...p }));
    this.fleeDist = opts.fleeDist ?? 110;
    this.w = 38; this.h = 64;
    this.reset();
  }
  reset() { this.i = 0; this.poofT = 0; }
  get pos() { return this.positions[this.i]; }
  update(dt, g) {
    this.poofT = Math.max(0, this.poofT - dt);
    if (this.i < this.positions.length - 1) {
      const p = g.player;
      const dx = (p.x + p.w / 2) - (this.pos.x + this.w / 2);
      const dy = (p.y + p.h / 2) - (this.pos.y + this.h / 2);
      if (Math.hypot(dx, dy) < this.fleeDist) {
        spawnPoof(this.pos.x + this.w / 2, this.pos.y + this.h / 2);
        this.i++;
        this.poofT = 0.25;
        spawnPoof(this.pos.x + this.w / 2, this.pos.y + this.h / 2);
        AudioFX.poof();
        if (this.i === this.positions.length - 1) AudioFX.laugh();
      }
    }
  }
  playerWins(p) {
    const r = R(this.pos.x + 6, this.pos.y + 6, this.w - 12, this.h - 6);
    return this.i === this.positions.length - 1 && aabb(p, r);
  }
  draw() {
    const s = this.poofT > 0 ? 1 + this.poofT * 1.2 : 1;
    ctx.save();
    ctx.translate(this.pos.x + this.w / 2, this.pos.y + this.h);
    ctx.scale(s, s);
    ctx.translate(-(this.w / 2), -this.h);
    drawDoorShape(0, 0, this.w, this.h);
    drawExitSign(0, 0, this.w, "EXIT");
    ctx.restore();
  }
}

// ---------------------------------------------------------------- decor text
class Note {
  constructor(x, y, text, opts = {}) {
    this.x = x; this.y = y; this.text = text;
    this.size = opts.size ?? 16;
    this.angle = opts.angle ?? 0;
  }
  reset() {} update() {} solids() { return []; } kills() { return []; }
  draw() {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    ctx.fillStyle = theme.ink;
    ctx.globalAlpha = 0.36;
    ctx.font = `italic ${this.size}px Georgia, serif`;
    ctx.textAlign = "center";
    ctx.fillText(this.text, 0, 0);
    ctx.restore();
  }
}

// ================================================================ ROOMS
// The six rooms live in js/rooms.js (geometry, fixed tricks, slot traps, pickups).
// Their slots and rules live in js/trapmind-rules.js (shared with the AI server).

// ================================================================ LOOK: stone, background, torches, light
let stonePattern = null, stoneHue = null;
function setStoneHue(hue) {
  if (stoneHue === hue && stonePattern) return;
  stoneHue = hue;
  const t = document.createElement("canvas");
  t.width = 96; t.height = 48;
  const c = t.getContext("2d");
  c.fillStyle = `hsl(${hue}, 10%, 9%)`;                 // mortar
  c.fillRect(0, 0, 96, 48);
  for (let row = 0; row < 2; row++) {
    for (let i = -1; i < 3; i++) {
      const x = i * 48 + (row ? 24 : 0), y = row * 24;
      const l = 22 + Math.random() * 7;
      c.fillStyle = `hsl(${hue}, 12%, ${l}%)`;
      c.fillRect(x + 1, y + 1, 46, 22);
      c.fillStyle = `hsla(${hue}, 20%, 70%, 0.10)`;     // top edge of each brick
      c.fillRect(x + 1, y + 1, 46, 2);
      c.fillStyle = "rgba(0,0,0,0.18)";
      c.fillRect(x + 1, y + 19, 46, 4);
    }
  }
  stonePattern = ctx.createPattern(t, "repeat");
}
// Every floor, ledge and wall is drawn with this, including floors that are secretly traps.
function drawStone(x, y, w, h) {
  if (!stonePattern) setStoneHue(30);
  ctx.fillStyle = stonePattern;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = `hsl(${stoneHue}, 18%, 44%)`;
  ctx.fillRect(x, y, w, 3);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(x, y + 3, w, 3);
}

const bgCache = {};
function roomBackground(id, hue) {
  if (bgCache[id]) return bgCache[id];
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const b = c.getContext("2d");
  const g = b.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, `hsl(${hue}, 22%, 9%)`);
  g.addColorStop(1, `hsl(${hue}, 18%, 4%)`);
  b.fillStyle = g;
  b.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 30) {                        // back wall bricks
    const off = (y / 30) % 2 ? 30 : 0;
    for (let x = -60; x < W; x += 60) {
      const l = 9 + Math.random() * 5;
      b.fillStyle = `hsla(${hue}, 14%, ${l}%, 0.9)`;
      b.fillRect(x + off + 2, y + 2, 56, 26);
    }
  }
  b.strokeStyle = `hsla(${hue}, 8%, 30%, 0.5)`;            // hanging chains
  b.lineWidth = 2;
  for (const cx of [130 + Math.random() * 80, 560 + Math.random() * 120]) {
    const len = 80 + Math.random() * 90;
    for (let y = 24; y < len; y += 11) { b.beginPath(); b.ellipse(cx, y, 3.5, 6, 0, 0, Math.PI * 2); b.stroke(); }
  }
  const wx = 330 + Math.random() * 300, wy = 70;           // a barred window
  b.fillStyle = `hsla(${hue}, 40%, 30%, 0.25)`;
  b.fillRect(wx, wy, 70, 56);
  b.fillStyle = `hsla(${hue}, 10%, 6%, 0.9)`;
  for (let i = 0; i < 5; i++) b.fillRect(wx + 6 + i * 14, wy, 5, 56);
  const v = b.createRadialGradient(W / 2, H / 2, 120, W / 2, H / 2, 620);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(1, "rgba(0,0,0,0.55)");
  b.fillStyle = v;
  b.fillRect(0, 0, W, H);
  return (bgCache[id] = c);
}

function drawTorch(x, y, t, i) {
  const f = 1 + Math.sin(t * 13 + i * 2) * 0.08 + Math.sin(t * 7.3 + i) * 0.06;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const g = ctx.createRadialGradient(x, y, 0, x, y, 140 * f);
  g.addColorStop(0, "rgba(255,150,60,0.32)");
  g.addColorStop(1, "rgba(255,120,40,0)");
  ctx.fillStyle = g;
  ctx.fillRect(x - 150, y - 150, 300, 300);
  ctx.restore();
  ctx.fillStyle = "#3a2a20";
  ctx.fillRect(x - 3, y + 2, 6, 18);
  ctx.fillStyle = "#ff9a3c";
  ctx.beginPath();
  ctx.moveTo(x - 6, y + 4);
  ctx.quadraticCurveTo(x, y - 20 * f, x + 6, y + 4);
  ctx.fill();
  ctx.fillStyle = "#ffe08a";
  ctx.beginPath();
  ctx.moveTo(x - 3, y + 4);
  ctx.quadraticCurveTo(x, y - 9 * f, x + 3, y + 4);
  ctx.fill();
}

// Darkness with holes of light at the torches and around the player (bigger with the lantern).
const lightCv = document.createElement("canvas");
lightCv.width = W; lightCv.height = H;
const lctx = lightCv.getContext("2d");
function drawLighting(level, player, lantern, t) {
  lctx.globalCompositeOperation = "source-over";
  lctx.clearRect(0, 0, W, H);
  lctx.fillStyle = "rgba(4,2,8,0.5)";
  lctx.fillRect(0, 0, W, H);
  lctx.globalCompositeOperation = "destination-out";
  const hole = (x, y, r) => {
    const g = lctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(0,0,0,1)");
    g.addColorStop(0.6, "rgba(0,0,0,0.7)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    lctx.fillStyle = g;
    lctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  (level.torches || []).forEach(([x, y], i) => hole(x, y, 170 + Math.sin(t * 9 + i) * 6));
  if (player) hole(player.x + player.w / 2, player.y + player.h / 2, lantern ? 300 : 170);
  ctx.drawImage(lightCv, 0, 0);
}

// With the lantern, every armed slot trap and hidden trick in the room is outlined.
function drawLanternMarks(g) {
  ctx.save();
  ctx.font = `800 11px ${FONT}`;
  ctx.textAlign = "center";
  const mark = (x, y, w, label) => {
    ctx.strokeStyle = "rgba(255,210,94,0.9)";
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y - 46, w, 46);
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(255,210,94,0.95)";
    ctx.fillText(label, x + w / 2, y - 52);
  };
  for (const [id, sl] of Object.entries(g.roomDef.slots)) {
    const type = g.layout[id];
    if (type && type !== "none") mark(sl.x, sl.y, sl.w, TrapRules.TRAP_TYPES[type].label.toUpperCase());
  }
  for (const t of g.level.traps) {
    if (!t.hidden) continue;
    if (t instanceof Crusher) mark(t.x, t.floorY || 480, t.w, "CRUSHER");
    else if (t instanceof PowerUp) { if (!t.taken()) mark(t.x - 16, t.y + 16, 32, "BOMB"); }
    else if (t instanceof Spring) mark(t.x, t.y, t.w, "LAUNCHER");
    else mark(t.x, t.y + t.h, t.w, "FAKE");
  }
  ctx.restore();
}

function wrapText(text, maxW) {
  const words = String(text).split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? cur + " " + w : w;
    if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; } else cur = test;
  }
  if (cur) lines.push(cur);
  return lines;
}

// The Trap Master's eye (roast bubble).
function drawEye(x, y, r, t) {
  const blink = (t % 4) > 3.85 ? 0.15 : 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#ff5a3c";
  ctx.beginPath(); ctx.ellipse(0, 0, r * 1.5, r * blink, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#1a0605";
  ctx.beginPath(); ctx.ellipse(Math.sin(t * 1.3) * r * 0.4, 0, r * 0.28, r * 0.85 * blink, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// ================================================================ GAME
const ORDINAL = ["", "", "2ND", "3RD", "4TH", "5TH", "6TH", "7TH", "8TH", "9TH"];
const HEADLINES = ["OUCH.", "DEAD.", "CLASSIC.", "NOPE.", "SPLAT.", "OOPS.", "LOL."];
const CAUSE_HEADLINE = { fake_door: "WRONG DOOR.", troll_spring: "BOING.", mimic: "KABOOM.", giveup: "GAVE UP.", pit: "FELL.", trap_crusher: "SO CLOSE." };

const Game = {
  state: "menu",
  levelIndex: 0,          // 0-based index into TrapRules.ROOMS
  level: null,
  player: null,
  deaths: 0,              // all-time deaths (menu counter)
  invertControls: false,
  flags: {},
  deathT: 0,
  deathLine: "",
  winT: 0,
  shakeAmt: 0,
  shakeT: 0,
  wipe: 0,
  wipeDir: 0,
  wipeNext: null,
  time: 0,

  // --- run state
  run: null,              // { score, time, deaths, rebuildsTotal, shards, rooms: [] }
  diffId: "normal",
  D: TrapRules.DIFFICULTY.normal,
  lives: 3,
  layout: null,           // current trap layout for this room
  rebuilds: 0,            // rebuilds in the current room
  roomTime: 0,
  roomDeaths: 0,
  lifeT: 0,               // seconds alive this life
  verdict: null,          // the Trap Master's last rebuild message
  shardsGot: new Set(),
  powerGot: new Set(),
  shield: false,
  lantern: false,
  invuln: 0,
  roast: null,            // { text, ai, t } speech bubble
  intro: null,            // room title card
  tally: null,            // room-clear score card
  nextPlan: null,         // the AI's plan for the next room (arrives during the tally)
  aiNext: null,           // the AI's plan for the NEXT death: { layout, basedOn }
  moved: null,            // "traps moved" banner after a respawn: { n, ai, t }
  lastTelemetry: null,

  get roomDef() { return TrapRules.ROOMS[this.levelIndex]; },
  get isLastRoom() { return this.levelIndex + 1 >= TrapRules.ROOMS.length; },

  shake(amt, t) { this.shakeAmt = Math.max(this.shakeAmt, amt); this.shakeT = Math.max(this.shakeT, t); },

  newRun(diffId) {
    this.diffId = TrapRules.DIFFICULTY[diffId] ? diffId : "normal";
    this.D = TrapRules.difficultyById(this.diffId);
    this.run = { score: 0, time: 0, deaths: 0, rebuildsTotal: 0, shards: 0, rooms: [] };
    this.lastTelemetry = null;
  },

  // Enter a room fresh: the armed layout, full lives, fresh telemetry.
  enterRoom(i, plan) {
    this.levelIndex = i;
    const def = this.roomDef;
    if (!plan) plan = this.lastTelemetry
      ? TrapMasterClient.localArm(def.id, this.lastTelemetry, this.diffId)
      : { layout: { ...def.defaultLayout }, line: def.tagline };
    this.layout = { ...plan.layout };
    this.lives = TrapRules.LIVES_PER_ROOM;
    this.rebuilds = 0;
    this.roomTime = 0;
    this.roomDeaths = 0;
    this.shardsGot = new Set();
    this.powerGot = new Set();
    this.shield = false;
    this.lantern = false;
    this.aiNext = null;
    this.moved = null;
    this.roast = null;
    this.tally = null;
    Roasts.clearAiPack();
    Telemetry.startRoom(def.id);
    this.loadLevel(i);
    this.intro = { num: i + 1, title: def.name, line: plan.line || def.tagline, ai: !!plan.ai, t: 0 };
  },

  // (Re)build the current room from this.layout. Called on every respawn: the traps stay the same.
  loadLevel(i) {
    this.levelIndex = i;
    const def = this.roomDef;
    this.flags = {};
    this.level = buildRoom(def.id, this.layout, this.D);
    this.level.name = def.name;
    setStoneHue(this.level.hue);
    this.spawnPlayer();
    stains = [];
    particles.length = 0;
    document.getElementById("hud-levelname").textContent = def.name;
    document.getElementById("hud-levelnum").textContent = i + 1;
    updateRunHud();
  },

  spawnPlayer() {
    const s = this.level.spawn;
    Telemetry.newLife();
    this.lifeT = 0;
    this.invuln = 0;
    this.player = {
      x: s.x, y: s.y, w: 26, h: 32,
      vx: 0, vy: 0,
      grounded: false, coyote: 0, face: 1,
      squash: 0, jumping: false,
    };
  },

  // R = give up this life (counts as a death, so it can't be used to dodge a rebuild).
  restartLevel(manual = false) {
    if (manual && this.state === "play") { const p = this.player; this.die(p.x + p.w / 2, p.y + p.h / 2, true, "giveup"); }
  },

  // Lethal contact. A shield absorbs one hit (not falling into the void).
  hurt(x, y, cause, trap) {
    if (this.invuln > 0) return;
    if (this.shield && cause !== "pit") {
      this.shield = false;
      this.invuln = 1.2;
      if (trap && trap.onHit) trap.onHit();
      AudioFX.poof();
      spawnPoof(x, y);
      this.shake(5, 0.2);
      this.say(Roasts.shieldLine(), false);
      updateRunHud();
      return;
    }
    if (trap && trap.onHit) trap.onHit();
    this.die(x, y, false, cause);
  },

  die(x, y, quiet = false, cause = "trap") {
    if (this.state !== "play") return;
    this.deaths++;
    this.run.deaths++;
    this.roomDeaths++;
    this.lives--;
    saveProgress();
    updateRunHud();
    const hit = Telemetry.onDeath(x, y, cause);
    AudioFX.death();
    if (!quiet) { spawnBlood(x, y); addStain(x, Math.min(y + 20, 478)); }
    this.shake(9, 0.3);
    this.state = "dead";
    this.deathT = 0;
    // Same slot again? Call it out, Trap Adventure style.
    if (hit && hit.slot !== "base" && hit.count >= 2 && hit.count < ORDINAL.length) this.deathLine = `${ORDINAL[hit.count]} TIME.`;
    else this.deathLine = CAUSE_HEADLINE[cause] || HEADLINES[Math.floor(Math.random() * HEADLINES.length)];
    // The roast.
    const door = this.level.door.pos;
    const nearDoor = Math.hypot(x - (door.x + 19), y - (door.y + 32)) < 170;
    const r = Roasts.pick({ cause, count: hit ? hit.causeCount : 1, alive: this.lifeT, nearDoor, room: this.roomDef.name, deathsInRoom: this.roomDeaths, total: this.run.deaths });
    this.say(r.text, r.ai);
    if (this.lives > 0) this.reshuffleTraps(hit, cause);
  },

  // Every death the Trap Master moves the traps. It uses the AI's plan (made after the previous death)
  // when there is one for exactly this layout; otherwise the rule-based reshuffle. Then it asks the AI to
  // plan the next one, so the player never waits.
  reshuffleTraps(hit, cause) {
    const def = this.roomDef;
    const before = { ...this.layout };
    const same = (a, b) => a && b && Object.keys(def.slots).every((k) => a[k] === b[k]);
    let next = null, ai = false;
    if (this.aiNext && same(this.aiNext.basedOn, before) && !same(this.aiNext.layout, before)
        && TrapRules.validateLayout(def.id, this.aiNext.layout, this.diffId).ok) {
      next = this.aiNext.layout; ai = true;
    }
    this.aiNext = null;
    const tele = Telemetry.summary();
    const death = { slot: hit ? hit.slot : "base", cause, alive: Math.round(this.lifeT * 10) / 10, inRoom: this.roomDeaths };
    if (!next) {
      next = TrapRules.reshuffle(def.id, before, death, tele.deathsBySlot, TrapRules.detectHabits(tele.stats), this.diffId, this.roomDeaths).layout;
    }
    this.layout = { ...next };
    const n = Object.keys(def.slots).filter((k) => before[k] !== this.layout[k]).length;
    this.moved = { n, ai, t: -0.7 };
    const basedOn = { ...this.layout };
    const roomAtAsk = def.id;
    TrapMasterClient.react(def.id, basedOn, tele, this.diffId, death).then((r) => {
      if (r && r.layout && this.roomDef.id === roomAtAsk && same(this.layout, basedOn)) this.aiNext = { layout: r.layout, basedOn };
    });
  },

  say(text, ai) { this.roast = { text, ai, t: 0 }; },

  collectShard(s) {
    this.shardsGot.add(s.id);
    this.run.shards++;
    AudioFX.coin();
    for (let i = 0; i < 12; i++) {
      const a = rand(0, Math.PI * 2), v = rand(40, 160);
      particles.push({ x: s.x, y: s.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rand(1.5, 3.5), life: rand(0.3, 0.6), t: 0, color: "#7ee6ff", grav: false });
    }
    updateRunHud();
  },

  takePowerUp(p) {
    this.powerGot.add(p.id);
    AudioFX.power();
    spawnPoof(p.x, p.y);
    if (p.kind === "shield") { this.shield = true; this.say("A shield? Fine. It blocks ONE hit.", false); }
    if (p.kind === "lantern") { this.lantern = true; this.say("Lantern lit. Now you can see my work. Still can't dodge it.", false); }
    updateRunHud();
  },

  // Out of lives: the Trap Master redesigns the room (or wins, after its last rebuild).
  async outOfLives() {
    if (this.rebuilds >= this.D.rebuilds) { this.state = "gameover"; showEnd(false); return; }
    this.state = "rebuilding";
    showVerdict({ thinking: true });
    const before = { ...this.layout };
    const result = await TrapMasterClient.rebuild(this.roomDef.id, this.layout, Telemetry.summary(), this.rebuilds, this.diffId);
    if (this.state !== "rebuilding") return;          // player quit to menu meanwhile
    this.rebuilds++;
    this.run.rebuildsTotal++;
    this.verdict = result;
    this.layout = result.layout;
    this.lives = TrapRules.LIVES_PER_ROOM;
    this.state = "verdict";
    showVerdict(result, before);
  },

  // Called when the player dismisses the verdict screen.
  resumeAfterVerdict() {
    if (this.state !== "verdict") return;
    hideVerdict();
    this.startWipe(() => { this.loadLevel(this.levelIndex); this.state = "play"; });
    this.state = "respawning";
  },

  winLevel() {
    this.state = "win";
    this.winT = 0;
    AudioFX.win();
    const def = this.roomDef;
    const sc = TrapRules.roomScore({
      roomIndex: this.levelIndex, time: this.roomTime, par: def.par, lives: this.lives,
      deaths: this.roomDeaths, shards: this.shardsGot.size, rebuilds: this.rebuilds, diff: this.diffId,
    });
    this.run.score += sc.total;
    this.run.rooms.push({ id: def.id, score: sc.total, deaths: this.roomDeaths, time: this.roomTime });
    this.tally = { ...sc, shards: this.shardsGot.size, lives: this.lives, t: 0 };
    this.lastTelemetry = Telemetry.summary();
    this.nextPlan = null;
    if (!this.isLastRoom) {
      const nextId = TrapRules.ROOMS[this.levelIndex + 1].id;
      TrapMasterClient.arm(nextId, this.lastTelemetry, this.diffId).then((p) => { this.nextPlan = p; });
    }
    updateRunHud();
    const done = getDone();
    done[this.levelIndex] = true;
    localStorage.setItem("tm_done", JSON.stringify(done));
  },

  startWipe(cb) { this.wipeDir = 1; this.wipeNext = cb; },

  update(dt) {
    this.time += dt;
    this.shakeT = Math.max(0, this.shakeT - dt);
    if (this.shakeT <= 0) this.shakeAmt = 0;
    updateParticles(dt);
    if (this.roast) this.roast.t += dt;
    if (this.intro) { this.intro.t += dt; if (this.intro.t > 3.2) this.intro = null; }
    if (this.moved) { this.moved.t += dt; if (this.moved.t > 2) this.moved = null; }

    if (this.wipeDir !== 0) {
      this.wipe += this.wipeDir * dt * 3;
      if (this.wipeDir > 0 && this.wipe >= 1) {
        this.wipe = 1;
        if (this.wipeNext) this.wipeNext();
        this.wipeNext = null;
        this.wipeDir = -1;
      } else if (this.wipeDir < 0 && this.wipe <= 0) {
        this.wipe = 0; this.wipeDir = 0;
      }
    }

    if (this.state === "play") {
      this.roomTime += dt;
      this.run.time += dt;
      this.lifeT += dt;
      this.invuln = Math.max(0, this.invuln - dt);
      this.updatePlay(dt);
      updateTimerHud();
    } else if (this.state === "dead") {
      this.deathT += dt;
      for (const t of this.level.traps) t.update(dt, this);
      if (this.deathT > 0.6) {
        if (this.lives <= 0) { this.outOfLives(); return; }
        this.startWipe(() => { this.loadLevel(this.levelIndex); this.state = "play"; });
        this.state = "respawning";
      }
    } else if (this.state === "win") {
      this.winT += dt;
      if (this.tally) this.tally.t += dt;
      // Leave once the score card has been seen AND the AI has armed the next room (max 5 s).
      const ready = this.isLastRoom || this.nextPlan || this.winT > 5;
      if (this.winT > 2.6 && ready) {
        this.state = "betweenLevels";
        if (this.isLastRoom) this.startWipe(() => showEnd(true));
        else {
          const plan = this.nextPlan;
          this.startWipe(() => { this.enterRoom(this.levelIndex + 1, plan); this.state = "play"; });
        }
      }
    }
  },

  collectSolids() {
    const out = [...this.level.solids];
    for (const t of this.level.traps) out.push(...t.solids());
    return out;
  },

  updatePlay(dt) {
    const p = this.player;
    this.invertControls = false;

    for (const t of this.level.traps) t.update(dt, this);
    this.level.door.update(dt, this);
    if (this.state !== "play") return;

    let dir = 0;
    if (heldLeft()) dir -= 1;
    if (heldRight()) dir += 1;
    if (this.invertControls) dir = -dir;
    if (dir !== 0) p.face = dir;

    const SPEED = 265;
    const accel = p.grounded ? 2600 : 1800;
    const target = dir * SPEED;
    if (target > p.vx) p.vx = Math.min(target, p.vx + accel * dt);
    else if (target < p.vx) p.vx = Math.max(target, p.vx - accel * dt);

    jumpBuffered = Math.max(0, jumpBuffered - dt);
    p.coyote = p.grounded ? 0.1 : Math.max(0, p.coyote - dt);
    if (jumpBuffered > 0 && p.coyote > 0) {
      p.vy = -645;
      p.grounded = false;
      p.coyote = 0;
      p.jumping = true;
      jumpBuffered = 0;
      Telemetry.onJump(p, this.layout);
      AudioFX.jump();
      spawnDust(p.x + p.w / 2, p.y + p.h, 4);
    }
    if (p.vy >= 0) p.jumping = false;
    if (!heldJump() && p.jumping && p.vy < -220) { p.vy = -220; p.jumping = false; }

    p.vy = Math.min(p.vy + 2150 * dt, 980);

    const solids = this.collectSolids();
    const wasGrounded = p.grounded;

    p.x += p.vx * dt;
    for (const s of solids) {
      if (aabb(p, s)) {
        if (p.vx > 0) p.x = s.x - p.w;
        else if (p.vx < 0) p.x = s.x + s.w;
        else p.x = p.x + p.w / 2 < s.x + s.w / 2 ? s.x - p.w : s.x + s.w;
        p.vx = 0;
      }
    }

    p.y += p.vy * dt;
    p.grounded = false;
    for (const s of solids) {
      if (aabb(p, s)) {
        if (p.vy > 0) {
          p.y = s.y - p.h;
          p.grounded = true;
          if (!wasGrounded && p.vy > 350) { AudioFX.land(); spawnDust(p.x + p.w / 2, p.y + p.h, 5); p.squash = 0.12; }
          p.vy = 0;
        } else if (p.vy < 0) {
          p.y = s.y + s.h;
          p.vy = 0;
        }
      }
    }
    p.squash = Math.max(0, p.squash - dt);

    // squashed inside something solid (a crusher head, a landed block)
    for (const s of solids) {
      if (aabb(R(p.x + 4, p.y + 4, p.w - 8, p.h - 8), s)) {
        this.die(p.x + p.w / 2, p.y + p.h / 2, false, "crusher");
        return;
      }
    }

    for (const t of this.level.traps) {
      for (const k of t.kills()) {
        if (aabb(p, k)) { this.hurt(p.x + p.w / 2, p.y + p.h / 2, t.cause || "trap", t); return; }
      }
    }

    if (p.y > H + 40) {
      const sl = Telemetry.slotAt(p.x + p.w / 2, 470);
      const ty = sl && this.layout[sl];
      this.die(p.x + p.w / 2, 470, true, ["floor_drop", "trapdoor", "crumble"].includes(ty) ? ty : "pit");
      return;
    }

    Telemetry.tick(dt, p, this.layout);
    if (this.level.door.playerWins(p)) this.winLevel();
  },

  // ============================================================== draw
  draw() {
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = theme.paper;
    ctx.fillRect(0, 0, W, H);

    if (this.shakeAmt > 0) {
      ctx.translate(rand(-this.shakeAmt, this.shakeAmt), rand(-this.shakeAmt, this.shakeAmt));
    }

    if (!this.level) {
      ctx.drawImage(roomBackground(0, 28), 0, 0);
      [[120, 300], [480, 160], [840, 300]].forEach(([x, y], i) => drawTorch(x, y, this.time, i));
    }
    if (this.level) {
      ctx.drawImage(roomBackground(this.roomDef.id, this.level.hue), 0, 0);
      (this.level.torches || []).forEach(([x, y], i) => drawTorch(x, y, this.time, i));

      ctx.save();
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = theme.blood;
      for (const s of stains) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      this.level.door.draw();

      for (const s of this.level.solids) {
        if (s.x + s.w < 0 || s.x > W) continue;
        drawStone(s.x, s.y, s.w, s.h);
      }

      for (const t of this.level.traps) t.draw();
      if (this.lantern) drawLanternMarks(this);

      if (this.state === "play" || this.state === "win" || this.state === "betweenLevels") this.drawPlayer();

      drawParticles();
      drawLighting(this.level, this.state === "play" ? this.player : null, this.lantern, this.time);

      if (this.state === "dead" || this.state === "respawning") {
        const a = clamp(this.deathT * 4, 0, 1);
        ctx.globalAlpha = a;
        ctx.fillStyle = theme.danger;
        ctx.font = `900 ${this.deathLine.length > 12 ? 50 : 64}px ${FONT}`;
        ctx.textAlign = "center";
        const wob = Math.sin(this.time * 30) * 2 * (1 - this.deathT);
        ctx.shadowColor = "rgba(0,0,0,0.8)";
        ctx.shadowBlur = 14;
        ctx.fillText(this.deathLine, W / 2 + wob, H / 2 - 10);
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }

      if ((this.state === "win" || this.state === "betweenLevels") && this.tally) this.drawTally();
      if (this.intro && this.state === "play") this.drawIntro();
      if (this.moved && this.moved.t > 0 && this.state === "play") this.drawMoved();
      if (this.roast && this.roast.t < 3.6) this.drawRoast();
    }
    ctx.restore();

    if (this.wipe > 0.001) {
      const maxR = Math.hypot(W, H) / 2 + 40;
      const r = (1 - this.wipe) * maxR;
      ctx.fillStyle = theme.wipe;
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.arc(W / 2, H / 2, Math.max(r, 0), 0, Math.PI * 2, true);
      ctx.fill();
    }
  },

  // The Trap Master's speech bubble (death roasts and comments).
  drawRoast() {
    const r = this.roast;
    const a = clamp(Math.min(r.t * 6, (3.6 - r.t) * 3), 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = `700 19px ${FONT}`;
    const lines = wrapText(r.text, 560);
    const w = Math.min(700, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 110);
    const h = 26 + lines.length * 24;
    const x = W / 2 - w / 2, y = 84 - (1 - a) * 10;
    ctx.fillStyle = "rgba(14,8,12,0.92)";
    roundRect(x, y, w, h, 14); ctx.fill();
    ctx.strokeStyle = "rgba(255,90,60,0.75)";
    ctx.lineWidth = 2;
    roundRect(x, y, w, h, 14); ctx.stroke();
    drawEye(x + 34, y + h / 2, 9, this.time);
    ctx.fillStyle = "#f3e6d4";
    ctx.textAlign = "left";
    lines.forEach((l, i) => ctx.fillText(l, x + 64, y + 30 + i * 24));
    if (r.ai) {
      ctx.font = `800 10px ${FONT}`;
      ctx.fillStyle = "#7ee6ff";
      ctx.fillText("AI", x + w - 26, y + 16);
    }
    ctx.restore();
  },

  drawMoved() {
    const m = this.moved;
    const a = clamp(Math.min(m.t * 5, (2 - m.t) * 3), 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = "center";
    ctx.font = `900 22px ${FONT}`;
    ctx.shadowColor = "rgba(0,0,0,0.9)";
    ctx.shadowBlur = 10;
    ctx.fillStyle = theme.danger;
    const what = m.n === 1 ? "1 TRAP" : `${m.n} TRAPS`;
    ctx.fillText(`⚠ I MOVED ${what}. GOOD LUCK.`, W / 2 + Math.sin(this.time * 40) * (1 - a) * 4, H - 82);
    if (m.ai) {
      ctx.font = `800 11px ${FONT}`;
      ctx.fillStyle = "#7ee6ff";
      ctx.fillText("planned by the AI from your last death", W / 2, H - 64);
    }
    ctx.restore();
  },

  drawIntro() {
    const t = this.intro.t;
    const a = clamp(Math.min(t * 3, (3.2 - t) * 2), 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    const y = H / 2 - 70;
    const g = ctx.createLinearGradient(0, y, 0, y + 140);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(0.25, "rgba(0,0,0,0.75)");
    g.addColorStop(0.75, "rgba(0,0,0,0.75)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, y, W, 140);
    ctx.textAlign = "center";
    ctx.fillStyle = theme.accent;
    ctx.font = `800 14px ${FONT}`;
    ctx.fillText(`ROOM ${this.intro.num} / ${TrapRules.ROOMS.length}  ·  ${this.D.label}`, W / 2, y + 38);
    ctx.fillStyle = "#f3e6d4";
    ctx.font = `900 46px ${FONT}`;
    ctx.fillText(this.intro.title, W / 2 + (1 - a) * 30, y + 84);
    ctx.font = `italic 600 17px ${FONT}`;
    ctx.fillStyle = "#ffb09a";
    ctx.fillText(`“${this.intro.line}”${this.intro.ai ? "  · AI" : ""}`, W / 2, y + 114);
    ctx.restore();
  },

  drawTally() {
    const t = this.tally;
    const a = clamp(t.t * 4, 0, 1);
    const rows = [
      ["Room cleared", t.parts.clear], ["Speed bonus", t.parts.speed], [`Lives left × ${t.lives}`, t.parts.lives],
      ["Flawless", t.parts.flawless], [`Soul shards ${t.shards}/3`, t.parts.shards], ["Beat the rebuild", t.parts.outsmarted],
    ].filter((r) => r[1] > 0);
    ctx.save();
    ctx.globalAlpha = a;
    const w = 380, h = 110 + rows.length * 26, x = W / 2 - w / 2, y = H / 2 - h / 2 - 10;
    ctx.fillStyle = "rgba(14,8,12,0.94)";
    roundRect(x, y, w, h, 18); ctx.fill();
    ctx.strokeStyle = "rgba(255,179,71,0.6)"; ctx.lineWidth = 2;
    roundRect(x, y, w, h, 18); ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = theme.accent;
    ctx.font = `900 30px ${FONT}`;
    ctx.fillText(this.isLastRoom ? "WHAT?! YOU'RE OUT." : "FINE. NEXT ROOM.", W / 2, y + 42);
    ctx.font = `600 16px ${FONT}`;
    rows.forEach(([label, v], i) => {
      const show = clamp((t.t - 0.25 - i * 0.18) * 5, 0, 1);
      ctx.globalAlpha = a * show;
      ctx.textAlign = "left"; ctx.fillStyle = "#d9cdb8"; ctx.fillText(label, x + 34, y + 78 + i * 26);
      ctx.textAlign = "right"; ctx.fillStyle = "#f3e6d4"; ctx.fillText(`+${v}`, x + w - 34, y + 78 + i * 26);
    });
    ctx.globalAlpha = a;
    ctx.textAlign = "center";
    ctx.fillStyle = "#7ee6ff";
    ctx.font = `900 22px ${FONT}`;
    const mult = this.D.scoreMult !== 1 ? `  (×${this.D.scoreMult} ${this.D.label})` : "";
    ctx.fillText(`+${t.total}${mult}`, W / 2, y + h - 22);
    if (!this.isLastRoom && !this.nextPlan && this.winT > 2.6) {
      ctx.font = `italic 13px ${FONT}`;
      ctx.fillStyle = "#ffb09a";
      ctx.fillText("the Trap Master is arming the next room...", W / 2, y + h + 22);
    }
    ctx.restore();
  },

  drawPlayer() {
    const p = this.player;
    if (this.invuln > 0 && Math.floor(this.time * 16) % 2) return;
    const squashY = p.squash > 0 ? 1 - p.squash * 2.2 : 1;
    const stretchY = !p.grounded ? clamp(1 + Math.abs(p.vy) / 2600, 1, 1.18) : squashY;
    const sx = 1 / stretchY;
    const cx = p.x + p.w / 2, by = p.y + p.h;

    if (p.grounded) {
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = theme.shadow;
      ctx.beginPath();
      ctx.ellipse(cx, by + 2, p.w * 0.6, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(cx, by);
    ctx.scale(sx, stretchY);
    // the prisoner: striped jumpsuit, round eyes
    ctx.fillStyle = "#f1e7d2";
    roundRect(-p.w / 2, -p.h, p.w, p.h, 8);
    ctx.fill();
    ctx.save();
    roundRect(-p.w / 2, -p.h, p.w, p.h, 8);
    ctx.clip();
    ctx.fillStyle = "#2b2230";
    for (let i = 0; i < 3; i++) ctx.fillRect(-p.w / 2, -p.h + 18 + i * 6, p.w, 3);
    ctx.restore();
    const lookX = p.face * 3;
    const lookY = clamp(p.vy / 700, -2.5, 2.5);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.ellipse(-5 + lookX, -p.h + 10, 4.6, 5.4, 0, 0, Math.PI * 2);
    ctx.ellipse(6 + lookX, -p.h + 10, 4.6, 5.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1a1220";
    ctx.beginPath();
    ctx.arc(-5 + lookX + p.face * 1.4, -p.h + 10 + lookY, 2.1, 0, Math.PI * 2);
    ctx.arc(6 + lookX + p.face * 1.4, -p.h + 10 + lookY, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (this.shield) {
      ctx.save();
      ctx.strokeStyle = "rgba(108,184,255,0.85)";
      ctx.fillStyle = "rgba(108,184,255,0.12)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, p.y + p.h / 2, 26 + Math.sin(this.time * 6) * 1.5, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    if (p.grounded && Math.abs(p.vx) > 180 && Math.random() < 0.25) {
      spawnDust(p.x + p.w / 2 - p.face * 10, p.y + p.h, 1);
    }
  },
};

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------- progress / DOM
function getDone() {
  try { return JSON.parse(localStorage.getItem("tm_done")) || {}; } catch { return {}; }
}
function saveProgress() { localStorage.setItem("tm_deaths", Game.deaths); }
function loadProgress() { Game.deaths = parseInt(localStorage.getItem("tm_deaths")) || 0; }
// Local leaderboard: the top 8 runs on this device.
function getScores() {
  try { return JSON.parse(localStorage.getItem("tm_scores")) || []; } catch { return []; }
}
function addScore(entry) {
  const list = [...getScores(), entry].sort((a, b) => b.score - a.score).slice(0, 8);
  localStorage.setItem("tm_scores", JSON.stringify(list));
  return list;
}
function updateDeathHud() {
  document.getElementById("hud-deaths").textContent = Game.run ? Game.run.deaths : Game.deaths;
  const md = document.getElementById("menu-deaths");
  if (md) md.textContent = Game.deaths;
}
const fmtTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
function updateRunHud() {
  if (!Game.run) return;
  const max = TrapRules.LIVES_PER_ROOM;
  const hearts = document.getElementById("hud-lives");
  hearts.innerHTML = "";
  for (let i = 0; i < max; i++) {
    const s = document.createElement("span");
    s.className = "heart" + (i < Game.lives ? "" : " lost");
    s.textContent = "♥";
    hearts.appendChild(s);
  }
  document.getElementById("hud-score").textContent = Game.run.score;
  document.getElementById("hud-shards").textContent = `${Game.shardsGot.size}/3`;
  document.getElementById("hud-diff").textContent = Game.D.label;
  document.getElementById("hud-rebuilds").textContent =
    Game.rebuilds ? `REBUILT ${Game.rebuilds}/${Game.D.rebuilds}` : "";
  document.getElementById("hud-shield").classList.toggle("hidden", !Game.shield);
  document.getElementById("hud-lantern").classList.toggle("hidden", !Game.lantern);
  updateDeathHud();
}
function updateTimerHud() {
  if (Game.run) document.getElementById("hud-time").textContent = fmtTime(Game.run.time);
}

// ---- the Trap Master's verdict screen (shown while it thinks, then with its new plan)
const verdictEl = document.getElementById("verdict");
const HABIT_NAMES = { rusher: "Rusher", jumps_late: "Late jumper", hesitant: "Hesitant", jump_spammer: "Jump spammer" };
function showVerdict(v, before) {
  verdictEl.classList.remove("hidden");
  const thinking = !!v.thinking;
  verdictEl.classList.toggle("thinking", thinking);
  document.getElementById("verdict-taunt").textContent = thinking
    ? "Out of lives. The Trap Master is studying how you died..."
    : `“${v.taunt}”`;
  document.getElementById("verdict-reason").textContent = thinking ? "" : v.reason || "";
  // what it learned about you
  const hb = document.getElementById("verdict-habits");
  hb.innerHTML = "";
  if (!thinking) {
    const hs = (v.habits || []).slice(0, 4);
    if (!hs.some((h) => h.score >= 0.05)) hb.innerHTML = "<p class=\"habit-none\">You died too fast to study. It guessed.</p>";
    else for (const h of hs) {
      const row = document.createElement("div");
      row.className = "habit-row";
      row.innerHTML = `<span>${HABIT_NAMES[h.habit] || h.habit}</span><i><b style="width:${Math.round(h.score * 100)}%"></b></i><em>${Math.round(h.score * 100)}%</em>`;
      hb.appendChild(row);
    }
  }
  // what it changed
  const ch = document.getElementById("verdict-changes");
  ch.innerHTML = "";
  if (!thinking && before) {
    const label = (t) => TrapRules.TRAP_TYPES[t].label;
    for (const [slot, t] of Object.entries(v.layout)) {
      if (before[slot] === t) continue;
      const li = document.createElement("li");
      li.innerHTML = `<b>Trap spot ${slot.slice(1)}</b> ${label(before[slot])} → <span>${label(t)}</span>`;
      ch.appendChild(li);
    }
  }
  document.getElementById("verdict-src").textContent = thinking ? "" :
    (v.ai ? `rebuilt by the AI Trap Master${v.model ? ` (${v.model})` : ""}` : "rebuilt by the Trap Master's rulebook (AI offline)") +
    (v.sources && v.sources.length ? ` · notes used: ${v.sources.join(", ")}` : "");
  document.getElementById("verdict-btn").classList.toggle("hidden", thinking);
  document.getElementById("verdict-left").textContent = thinking ? "" :
    `Rebuild ${Game.rebuilds} of ${Game.D.rebuilds}. Lose this one ${Game.rebuilds >= Game.D.rebuilds ? "and the Trap Master wins." : "and it rebuilds again."}`;
  if (!thinking) AudioFX.laugh();
}
function hideVerdict() { verdictEl.classList.add("hidden"); }

const menuEl = document.getElementById("menu");
const hudEl = document.getElementById("hud");
const endEl = document.getElementById("end-screen");
const touchEl = document.getElementById("touch-controls");

// ---------------------------------------------------------------- topbar controls (theme / mute / fullscreen)
const SUN_PATH = '<svg viewBox="0 0 24 24" width="20" height="20"><circle cx="12" cy="12" r="4.4" fill="currentColor"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5 5l1.9 1.9M17.1 17.1L19 19M19 5l-1.9 1.9M6.9 17.1L5 19"/></g></svg>';
const MOON_PATH = '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.4 6.4 0 0 0 10.5 10.5z" fill="currentColor"/></svg>';
const VOL_ON = '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a4 4 0 0 1 0 7M18.5 6a7.5 7.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const VOL_OFF = '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const FS_ON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const FS_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/></svg>';

function setMuteIcon(muted) {
  const el = document.getElementById("ic-mute");
  if (el) el.innerHTML = muted ? VOL_OFF : VOL_ON;
}
function setFsIcon() {
  const el = document.getElementById("ic-fs");
  if (el) el.innerHTML = document.fullscreenElement ? FS_ON : FS_OFF;
}
function toggleFullscreen() {
  const d = document;
  const el = d.documentElement;
  try {
    if (!d.fullscreenElement) {
      (el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen)?.call(el);
    } else {
      (d.exitFullscreen || d.webkitExitFullscreen || d.msExitFullscreen)?.call(d);
    }
  } catch {}
}
document.addEventListener("fullscreenchange", () => { setFsIcon(); fit(); });

function wireTopbar() {
  const bt = document.getElementById("btn-theme");
  const bm = document.getElementById("btn-mute");
  const bf = document.getElementById("btn-fs");
  if (bt) bt.addEventListener("click", () => { toggleTheme(); });
  if (bm) bm.addEventListener("click", () => { AudioFX.init(); setMuteIcon(AudioFX.toggleMute()); });
  if (bf) bf.addEventListener("click", () => { toggleFullscreen(); });
  setMuteIcon(AudioFX.isMuted());
  setFsIcon();
}

// ---------------------------------------------------------------- touch controls
function bindHold(id, on, off) {
  const el = document.getElementById(id);
  const press = (e) => { e.preventDefault(); el.classList.add("held"); AudioFX.init(); on(); };
  const release = (e) => { e.preventDefault(); el.classList.remove("held"); off(); };
  el.addEventListener("pointerdown", press);
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
  el.addEventListener("pointerleave", release);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}
bindHold("tc-left", () => (touch.left = true), () => (touch.left = false));
bindHold("tc-right", () => (touch.right = true), () => (touch.right = false));
bindHold("tc-jump",
  () => { touch.jump = true; jumpBuffered = 0.12; },
  () => (touch.jump = false)
);
document.getElementById("tc-restart").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  if (Game.state === "play") Game.restartLevel(true);
});

function setTouchControlsVisible(v) {
  touchEl.classList.toggle("hidden", !(v && IS_TOUCH));
}

let selectedDiff = localStorage.getItem("tm_diff") || "normal";
function selectDiff(id) {
  selectedDiff = TrapRules.DIFFICULTY[id] ? id : "normal";
  localStorage.setItem("tm_diff", selectedDiff);
  document.querySelectorAll(".diff-btn").forEach((b) => b.classList.toggle("on", b.dataset.diff === selectedDiff));
  document.getElementById("diff-blurb").textContent = TrapRules.DIFFICULTY[selectedDiff].blurb;
}
document.querySelectorAll(".diff-btn").forEach((b) => b.addEventListener("click", () => { AudioFX.init(); AudioFX.beep(); selectDiff(b.dataset.diff); }));

function renderScores(el, highlight) {
  const list = getScores();
  el.innerHTML = list.length ? "" : "<li class='empty'>no runs yet. shocking.</li>";
  list.forEach((s, i) => {
    const li = document.createElement("li");
    if (highlight && s.date === highlight) li.classList.add("me");
    li.innerHTML = `<b>${i + 1}</b><span>${s.score}</span><em>${s.diff.toUpperCase()} · ${s.result}</em>`;
    el.appendChild(li);
  });
}

function buildLevelGrid() {
  const grid = document.getElementById("level-grid");
  grid.innerHTML = "";
  const done = getDone();
  let unlockedUpTo = 0;
  TrapRules.ROOMS.forEach((_, i) => { if (done[i]) unlockedUpTo = i + 1; });
  TrapRules.ROOMS.forEach((room, i) => {
    const b = document.createElement("button");
    b.className = "room-btn";
    b.innerHTML = `<b>${i + 1}</b><span>${room.name.replace("THE ", "")}</span>`;
    b.title = `${room.name}: ${room.tagline}`;
    b.disabled = i > unlockedUpTo;
    if (done[i]) b.classList.add("done");
    b.addEventListener("click", () => startGame(i));
    grid.appendChild(b);
  });
  renderScores(document.getElementById("menu-scores"));
  selectDiff(selectedDiff);
}

function startGame(i) {
  AudioFX.init();
  if (IS_TOUCH && !document.fullscreenElement) toggleFullscreen();
  menuEl.classList.add("hidden");
  endEl.classList.add("hidden");
  hideVerdict();
  hudEl.classList.remove("hidden");
  setTouchControlsVisible(true);
  Game.newRun(selectedDiff);
  Game.enterRoom(i);
  Game.state = "play";
  Game.wipe = 1;
  Game.wipeDir = -1;
}

function showMenu() {
  buildLevelGrid();
  updateDeathHud();
  menuEl.classList.remove("hidden");
  endEl.classList.add("hidden");
  hideVerdict();
  hudEl.classList.add("hidden");
  setTouchControlsVisible(false);
  Game.state = "menu";
  Game.level = null;
}

// End of a run: escaped (won) or the Trap Master won (game over). Saves to the leaderboard.
const RANKS = [[0, "Trap Food"], [1500, "Professional Victim"], [3500, "Annoying Prisoner"], [6000, "Escape Artist"], [9000, "The Trap Master's Nightmare"]];
function showEnd(won) {
  hudEl.classList.add("hidden");
  hideVerdict();
  setTouchControlsVisible(false);
  endEl.classList.remove("hidden");
  Game.state = "end";
  const r = Game.run;
  const roomsCleared = won ? TrapRules.ROOMS.length : Game.levelIndex;
  document.getElementById("end-title").innerHTML = won ? "YOU ESCAPED<br>THE DUNGEON" : "THE TRAP MASTER<br>WINS";
  document.getElementById("end-sub").textContent = won
    ? (r.rebuildsTotal ? `...and you beat ${r.rebuildsTotal} of its rebuilds. It is furious.` : "...it never even had to rebuild. Suspicious.")
    : `It rebuilt ${Game.roomDef.name} ${Game.D.rebuilds} times. You didn't adapt. It did.`;
  document.getElementById("end-deaths").textContent = r.deaths;
  document.getElementById("end-score").textContent = r.score;
  document.getElementById("end-time").textContent = fmtTime(r.time);
  document.getElementById("end-rooms").textContent = `${roomsCleared}/${TrapRules.ROOMS.length}`;
  document.getElementById("end-shards").textContent = `${r.shards}/${TrapRules.ROOMS.length * 3}`;
  document.getElementById("end-rank").textContent = RANKS.filter(([s]) => r.score >= s).pop()[1];
  const prevBest = getScores()[0];
  const isBest = r.score > 0 && (!prevBest || r.score > prevBest.score);
  const date = Date.now();
  if (r.score > 0) addScore({ score: r.score, diff: Game.diffId, result: won ? "escaped" : `room ${roomsCleared + 1}`, date });
  document.getElementById("end-best").textContent = isBest ? "NEW BEST!" : prevBest ? `best: ${prevBest.score}` : "";
  renderScores(document.getElementById("end-scores"), date);
}

document.getElementById("play-btn").addEventListener("click", () => startGame(0));
document.getElementById("end-menu-btn").addEventListener("click", showMenu);
document.getElementById("end-retry-btn").addEventListener("click", () => startGame(0));
document.getElementById("verdict-btn").addEventListener("click", () => Game.resumeAfterVerdict());
document.getElementById("hud-menu").addEventListener("click", () => {
  if (window.confirm("Quit this run? The Trap Master will gloat.")) showMenu();
});

// ---------------------------------------------------------------- layout / overlays sizing
function fit() {
  const vw = window.innerWidth;
  const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  const pad = IS_TOUCH ? 0 : 36;
  const scale = Math.min((vw - pad) / W, (vh - pad) / H);
  const cw = Math.round(W * scale), ch = Math.round(H * scale);
  cv.style.width = cw + "px";
  cv.style.height = ch + "px";
  // A phone held upright (or any tiny window) leaves the canvas ~200px tall: the menu, verdict and
  // end screens would be cut off. Then they cover the whole screen and scroll instead.
  const small = ch < 400;
  document.body.classList.toggle("small-screen", small);
  for (const el of [menuEl, hudEl, endEl, verdictEl]) {
    const full = small && el !== hudEl;
    el.style.width = (full ? vw : cw) + "px";
    el.style.height = el === hudEl ? "auto" : (full ? vh : ch) + "px";
    el.style.left = full ? "0px" : `calc(50% - ${cw / 2}px)`;
    el.style.top = full ? "0px" : `calc(50% - ${ch / 2}px)`;
  }
  // portrait rotate hint
  const rot = document.getElementById("rotate-hint");
  if (rot) rot.classList.toggle("show", IS_TOUCH && vw < vh);
}
addEventListener("resize", fit);
if (window.visualViewport) window.visualViewport.addEventListener("resize", fit);

// ---------------------------------------------------------------- boot
applyTheme("dark", false);   // the dungeon is always dark
wireTopbar();
loadProgress();
updateDeathHud();
buildLevelGrid();
fit();

// ---------------------------------------------------------------- main loop
let last = performance.now();
function frame(now) {
  let dt = (now - last) / 1000;
  last = now;
  dt = Math.min(dt, 1 / 30);
  Game.update(dt);
  Game.draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
