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
let ctx = cv.getContext("2d");          // swapped to the low-res world canvas while the world is drawn
const mainCtx = ctx;
// PIXEL LOOK: the whole world (background, blocks, traps, player) is drawn into a 320x180 canvas and
// scaled up 3x with no smoothing, so every shape becomes real chunky pixels. Text is drawn afterwards
// at full size in a pixel font so it stays readable.
const PX = 3;
const lo = document.createElement("canvas");
lo.width = 960 / PX; lo.height = 540 / PX;
const loctx = lo.getContext("2d");
const snap = (v) => Math.round(v / PX) * PX;
const worldText = [];                  // text inside the world (signs, labels), drawn after upscaling
// Draws a pixel map (array of strings, one char per pixel) with a colour per char. '.' is empty.
function drawPixelMap(map, pal, x, y, size = PX, flip = false) {
  const w = map[0].length;
  for (let j = 0; j < map.length; j++) {
    const row = map[j];
    for (let i = 0; i < w; i++) {
      const c = row[flip ? w - 1 - i : i];
      if (c === "." || !pal[c]) continue;
      ctx.fillStyle = pal[c];
      ctx.fillRect(x + i * size, y + j * size, size, size);
    }
  }
}

// ---------------------------------------------------------------- helpers
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const aabb = (a, b) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const R = (x, y, w, h) => ({ x, y, w, h });
const FONT = "'Pixelify Sans', 'Press Start 2P', monospace";
const HEAD = "'Press Start 2P', 'Pixelify Sans', monospace";

// ---------------------------------------------------------------- theme
const DUNGEON = {
  paper: "#1b1420", paper2: "#2a1f2e", ink: "#2a2030",
  grid: "rgba(0,0,0,0)", vignette: "rgba(0,0,0,0)",
  danger: "#ff3b3b", accent: "#ffcc33", door: "#ffcc33",
  blood: "#e8202a", bloodDark: "#8c0f18", dust: "#d8c8a8",
  metal: "#8d93a3", crack: "rgba(30,15,10,0.65)", wipe: "#120c14",
  shadow: "rgba(0,0,0,0.35)",
};
// Blocks: warm hand-painted bricks.
const BLOCK = { face: "#b8683a", light: "#d98a4e", dark: "#7c3f1f", line: "#3b1d0e", cap: "#f2b36d", capLight: "#ffd9a0" };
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
  // ---- background music: a small dungeon chiptune loop (A minor: Am F Dm E), built live with WebAudio.
  // 8 bars: the first 4 are bass + arpeggio + drums, the last 4 add a lead melody. No audio files.
  const BPM = 112, STEP = 60 / BPM / 4;                // one 16th note
  const BASS = [45, 41, 38, 40];                        // A2 F2 D2 E2, one per bar
  const ARP = [[57, 60, 64], [57, 60, 65], [62, 65, 69], [64, 68, 71]];
  const LEAD = [                                        // 8th notes, 0 = rest
    [76, 0, 81, 0, 79, 76, 0, 72], [72, 0, 69, 0, 72, 74, 76, 0],
    [77, 0, 76, 74, 0, 69, 0, 74], [71, 0, 68, 0, 64, 0, 0, 0],
  ];
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  let musicBus = null, musicOn = false, nextT = 0, step = 0, timer = null;
  function note(t, m, dur, type, vol, cutoff) {
    const a = ac, o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(hz(m), t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = g;
    if (cutoff) { const f = a.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = cutoff; g.connect(f); out = f; }
    o.connect(g); out.connect(musicBus);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function drum(t, kind) {
    const a = ac;
    if (kind === "kick") {
      const o = a.createOscillator(), g = a.createGain();
      o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
      g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g).connect(musicBus); o.start(t); o.stop(t + 0.18);
      return;
    }
    const len = Math.floor(a.sampleRate * (kind === "hat" ? 0.03 : 0.12));
    const buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = a.createBufferSource(); s.buffer = buf;
    const f = a.createBiquadFilter(); f.type = kind === "hat" ? "highpass" : "bandpass"; f.frequency.value = kind === "hat" ? 7000 : 1800;
    const g = a.createGain(); g.gain.value = kind === "hat" ? 0.08 : 0.22;
    s.connect(f).connect(g).connect(musicBus); s.start(t);
  }
  function playStep(t, i) {
    const bar = Math.floor(i / 16) % 8, chord = bar % 4, s = i % 16;
    if (s % 2 === 0) note(t, BASS[chord] + (s % 4 === 2 ? 12 : 0), STEP * 1.8, "triangle", 0.32);
    note(t, ARP[chord][[0, 1, 2, 1][s % 4]] + (s >= 8 && s % 4 === 3 ? 12 : 0), STEP * 0.9, "square", 0.05, 2200);
    if (s % 8 === 0) drum(t, "kick");
    if (s % 8 === 4) drum(t, "snare");
    if (s % 2 === 0) drum(t, "hat");
    if (bar >= 4 && s % 2 === 0) { const m = LEAD[chord][s / 2]; if (m) note(t, m, STEP * 2.6, "square", 0.075, 3200); }
  }
  function tick() {
    if (!ac || !musicOn) return;
    if (nextT < ac.currentTime - 0.1) nextT = ac.currentTime + 0.02;   // tab was asleep: don't play a burst
    while (nextT < ac.currentTime + 0.15) { playStep(nextT, step); nextT += STEP; step = (step + 1) % 128; }
  }
  function music(on) {
    musicOn = on && !muted;
    if (!musicOn) { clearInterval(timer); timer = null; if (musicBus) musicBus.gain.setTargetAtTime(0, ac.currentTime, 0.05); return; }
    const a = ensure();
    if (!musicBus) { musicBus = a.createGain(); musicBus.connect(a.destination); }
    musicBus.gain.cancelScheduledValues(a.currentTime);
    musicBus.gain.setTargetAtTime(0.42, a.currentTime, 0.3);
    if (!timer) { nextT = a.currentTime + 0.05; timer = setInterval(tick, 25); }
  }
  // duck the music for a moment (deaths) so the sound effect lands
  function duck() { if (musicBus && musicOn) { const t = ac.currentTime; musicBus.gain.cancelScheduledValues(t); musicBus.gain.setTargetAtTime(0.1, t, 0.02); musicBus.gain.setTargetAtTime(0.42, t + 0.9, 0.4); } }
  document.addEventListener("visibilitychange", () => { if (ac) (document.hidden ? ac.suspend() : ac.resume()); });
  try { muted = localStorage.getItem("trapmind_muted") === "1"; } catch {}

  // ---- meme sounds: real clips that WE add as files in /sfx (fahh.mp3, bruh.mp3, boom.mp3,
  // trombone.mp3, airhorn.mp3). A missing file just stays silent. Loaded once, played through
  // WebAudio so mute and music ducking work the same as every other sound.
  const MEMES = ["fahh"];                    // clips we ship; add a name here when its file is in /sfx
  const clips = {};
  let memesLoaded = false, lastMeme = 0;
  function loadMemes() {
    if (memesLoaded) return; memesLoaded = true;
    for (const name of MEMES) {
      fetch(`sfx/${name}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((b) => b && new Promise((ok, bad) => ac.decodeAudioData(b, ok, bad)))
        .then((buf) => { if (buf) clips[name] = buf; })
        .catch(() => {});
    }
  }
  function meme(kind) {
    const buf = clips[kind];
    if (!buf || muted) return;
    const now = performance.now();
    if (now < lastMeme) return;                        // never stack memes: wait for the last one to finish
    lastMeme = now + Math.max(1400, buf.duration * 1000); duck();
    const a = ensure(), s = a.createBufferSource(), g = a.createGain();
    s.buffer = buf; g.gain.value = 0.9;
    s.connect(g).connect(a.destination); s.start();
  }

  return {
    init: () => {
      const a = ensure(); if (!musicOn && !muted) music(true);
      loadMemes();
      return a;
    },
    music,
    meme,
    jump: () => tone(330, 0.12, "square", 0.08, 260),
    land: () => noise(0.06, 0.10, 500),
    death: () => { duck(); noise(0.25, 0.3, 700); tone(160, 0.3, "sawtooth", 0.14, -110); },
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
    toggleMute: () => {
      muted = !muted;
      try { localStorage.setItem("trapmind_muted", muted ? "1" : "0"); } catch {}
      music(!muted);
      return muted;
    },
    isMuted: () => muted,
  };
})();

// ---------------------------------------------------------------- input
const keys = {};
let jumpBuffered = 0;
let touchJumpAt = -1e9;   // when the on-screen jump button was last pressed (performance.now)
// Some keyboards, laptops and input tools (IMEs, remote desktops, older browsers) send an
// empty or unusual e.code. Fall back to e.key, then to the legacy keyCode, so the
// arrows / WASD / Space always map to the same names.
const KEY_BY_CODE = { 37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown", 32: "Space",
  65: "KeyA", 68: "KeyD", 87: "KeyW", 82: "KeyR", 77: "KeyM", 70: "KeyF", 13: "Enter" };
const KNOWN_KEYS = new Set(Object.values(KEY_BY_CODE));
const KEY_BY_NAME = { ArrowLeft: "ArrowLeft", Left: "ArrowLeft", ArrowRight: "ArrowRight", Right: "ArrowRight",
  ArrowUp: "ArrowUp", Up: "ArrowUp", ArrowDown: "ArrowDown", Down: "ArrowDown", " ": "Space", Spacebar: "Space",
  Enter: "Enter", a: "KeyA", d: "KeyD", w: "KeyW", r: "KeyR", m: "KeyM", f: "KeyF" };
function keyId(e) {
  if (KNOWN_KEYS.has(e.code)) return e.code;
  const k = typeof e.key === "string" ? (e.key.length === 1 ? e.key.toLowerCase() : e.key) : "";
  return KEY_BY_NAME[k] || KEY_BY_CODE[e.keyCode || e.which] || e.code || k;
}
addEventListener("keydown", (e) => {
  const id = keyId(e);
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(id)) e.preventDefault();
  if (!keys[id]) {
    if (["Space", "ArrowUp", "KeyW"].includes(id)) jumpBuffered = 0.12;
  }
  keys[id] = true;
  if (id === "KeyR" && Game.state === "play") Game.restartLevel(true);
  if ((id === "Enter" || id === "Space") && Game.state === "verdict") Game.resumeAfterVerdict();
  if (id === "KeyM") setMuteIcon(AudioFX.toggleMute());
  if (id === "KeyF") toggleFullscreen();
  AudioFX.init();
});
addEventListener("keyup", (e) => (keys[keyId(e)] = false));
// If the window loses focus while a key is held (alt-tab, a screen recorder, a popup),
// the keyup never arrives and the key stays "held": left+right then cancel and the
// player can't move. Let go of everything whenever focus is lost.
function releaseAllInput() {
  for (const k in keys) keys[k] = false;
  if (typeof touch !== "undefined") { touch.left = touch.right = touch.jump = false; }
  document.querySelectorAll(".tc-btn.held").forEach((b) => b.classList.remove("held"));
}
addEventListener("blur", releaseAllInput);
document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAllInput(); });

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
    ctx.globalAlpha = p.t / p.life > 0.7 ? 0.5 : 1;   // pixel art: no smooth fades
    ctx.fillStyle = p.color;
    const sz = p.r > 4 ? 6 : 3;
    ctx.fillRect(snap(p.x), snap(p.y), sz, sz);
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- blood stains (persist until respawn)
let stains = [];
let graves = [];          // every death spot in the current room, kept across lives (rage fuel)
function addGrave(x, y) {
  const g = graves.find((q) => Math.abs(q.x - x) < 30 && Math.abs(q.y - y) < 40);
  if (g) g.n++; else graves.push({ x, y, n: 1 });
}
const SKULL = [".KKKKK.", "KWWWWWK", "KKKWKKK", "KWWKWWK", ".KWWWK.", ".KWKWK.", "..KKK.."];
function drawGraves() {
  for (const g of graves) {
    const x = snap(g.x - 10), y = snap(Math.min(g.y, 470) - 21);
    drawPixelMap(SKULL, { K: "#2a1d24", W: "#f3ead6" }, x, y);
    if (g.n > 1) worldText.push({ text: "x" + g.n, x: g.x + 14, y: y + 10, size: 13, color: "#ff4a4a", align: "left" });
  }
}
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

// INVISIBLE BLOCK: nothing there... until you jump into it from below. Bonk, and down you go
// (usually onto whatever trap is under it). Once found it stays visible for this attempt.
class HiddenBlock {
  constructor(x, y, w, h = 24) { this.rect = R(x, y, w, h); this.revealed = false; this.flash = 0; }
  reset() { this.flash = 0; }
  update(dt, g) {
    this.flash = Math.max(0, this.flash - dt);
    if (this.revealed) return;
    const p = g.player, r = this.rect;
    if (p.vy < 0 && aabb(p, r) && p.y > r.y + r.h - 24) {
      this.revealed = true; this.flash = 0.35;
      p.y = r.y + r.h; p.vy = 60; p.jumping = false;
      g.bonkAt = performance.now();
      AudioFX.land(); spawnDust(p.x + p.w / 2, p.y, 6);
      g.shake(4, 0.15);
    }
  }
  solids() { return this.revealed ? [this.rect] : []; }
  kills() { return []; }
  lanternMark() { return this.revealed ? null : [this.rect.x, this.rect.y + this.rect.h, this.rect.w, "INVISIBLE"]; }
  draw() {
    if (!this.revealed) return;
    const r = this.rect;
    drawStone(r.x, r.y, r.w, r.h);
    if (this.flash > 0) {
      ctx.fillStyle = "#fff3dc";
      ctx.fillRect(snap(r.x), snap(r.y), snap(r.w), snap(r.h));
    }
  }
}

// WALL ARROW: step on the wrong spot and an arrow shoots out of the wall at shin height. Jump it.
// The slit in the wall is the only warning.
class WallArrow {
  constructor(trigger, fromX, y, dir, opts = {}) {
    this.trigger = trigger; this.fromX = fromX; this.y = y; this.dir = dir;
    this.speed = opts.speed ?? 500; this.delay = opts.delay ?? 0;
    this.reset();
  }
  reset() { this.state = "idle"; this.x = this.fromX; this.t = 0; }
  update(dt, g) {
    if (this.state === "idle") {
      if (aabb(g.player, this.trigger)) { this.state = "wait"; this.t = this.delay; }
    } else if (this.state === "wait") {
      this.t -= dt;
      if (this.t <= 0) { this.state = "fly"; AudioFX.pop(); }
    } else if (this.state === "fly") {
      this.x += this.dir * this.speed * dt;
      if (this.x < -60 || this.x > W + 60) this.state = "done";
    }
  }
  solids() { return []; }
  kills() { return this.state === "fly" ? [R(this.dir < 0 ? this.x : this.x - 30, this.y - 3, 30, 6)] : []; }
  lanternMark() { return this.state === "idle" ? [this.trigger.x, this.trigger.y + this.trigger.h, this.trigger.w, "ARROW"] : null; }
  draw() {
    ctx.fillStyle = BLOCK.line || "#120c14";
    ctx.fillRect(snap(this.dir < 0 ? this.fromX - 3 : this.fromX - 6), snap(this.y - 6), PX * 3, PX * 4);  // the slit
    if (this.state !== "fly") return;
    const d = this.dir, x = snap(this.x), y = snap(this.y);
    const tail = d < 0 ? x + 30 : x - 30;
    ctx.fillStyle = "#3a2a1a";
    ctx.fillRect(Math.min(x, tail), y - 1, 30, PX);                       // shaft
    ctx.fillStyle = "#d8d8e0";
    ctx.fillRect(d < 0 ? x - PX : x, y - PX, PX * 2, PX * 3);             // head
    ctx.fillRect(d < 0 ? x - PX * 2 : x + PX, y, PX, PX);
    ctx.fillStyle = "#e8202a";
    ctx.fillRect(d < 0 ? tail - PX * 2 : tail, y - PX * 2, PX * 2, PX * 2); // fletching
    ctx.fillRect(d < 0 ? tail - PX * 2 : tail, y + PX, PX * 2, PX);
  }
}

// RUNAWAY LEDGE: jump for it and it slides out from under your landing. Comes back after a moment.
class RunawayLedge {
  constructor(rect, dx, opts = {}) {
    this.home = { ...rect }; this.dx = dx;
    this.speed = opts.speed ?? 360; this.reach = opts.reach ?? 120; this.back = opts.back ?? 1.6;
    this.reset();
  }
  reset() { this.rect = { ...this.home }; this.state = "idle"; this.t = 0; }
  update(dt, g) {
    const p = g.player, h = this.home;
    if (this.state === "idle") {
      const cx = p.x + p.w / 2;
      const towards = this.dx < 0 ? (p.vx < -20 && cx > h.x + h.w - 10 && cx < h.x + h.w + this.reach)
                                  : (p.vx > 20 && cx < h.x + 10 && cx > h.x - this.reach);
      if (!p.grounded && towards && p.y + p.h < h.y + 6) { this.state = "go"; AudioFX.poof(); }
    } else if (this.state === "go") {
      const tx = h.x + this.dx, s = Math.sign(this.dx);
      this.rect.x += s * this.speed * dt;
      if ((s > 0 && this.rect.x >= tx) || (s < 0 && this.rect.x <= tx)) { this.rect.x = tx; this.state = "away"; this.t = this.back; }
    } else if (this.state === "away") {
      this.t -= dt;
      if (this.t <= 0) this.state = "home";
    } else if (this.state === "home") {
      const s = Math.sign(h.x - this.rect.x);
      this.rect.x += s * this.speed * 0.5 * dt;
      if (Math.sign(h.x - this.rect.x) !== s) { this.rect.x = h.x; this.state = "idle"; }
    }
  }
  solids() { return [this.rect]; }
  kills() { return []; }
  lanternMark() { return [this.home.x, this.home.y, this.home.w, "RUNS AWAY"]; }
  draw() { drawStone(this.rect.x, this.rect.y, this.rect.w, this.rect.h); }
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

// FAKE SPIKES: look exactly like real spikes. Do nothing. They exist to make you jump somewhere worse.
class FakeSpikes extends StaticSpikes {
  kills() { return []; }
  lanternMark() { return [this.x, this.y, this.w, "HARMLESS"]; }
}

// FAKE FLOOR: looks like solid stone. It is not.
class FakeFloor {
  constructor(rect) { this.rect = { ...rect }; }
  reset() {}
  update(dt, g) { if (aabb(g.player, this.rect)) g.fakeFloorAt = performance.now(); }
  solids() { return []; }
  kills() { return []; }
  lanternMark() { return [this.rect.x, this.rect.y, this.rect.w, "FAKE FLOOR"]; }
  draw() { drawStone(this.rect.x, this.rect.y, this.rect.w, this.rect.h); }
}

// ICICLE: a spike in the ceiling. Some drop when you walk under (ahead = how early), some never do.
class FallingSpike {
  constructor(x, opts = {}) {
    this.x = x; this.top = opts.y ?? 60; this.mount = opts.mount ?? (opts.y == null ? 24 : opts.y); this.w = opts.w ?? 24; this.h = 33;
    this.ahead = opts.ahead ?? 10; this.fake = opts.fake ?? false; this.floorY = opts.floorY ?? 480;
    this.dir = opts.dir ?? 1;   // which way the player comes from (1 = from the left)
    this.reset();
  }
  reset() { this.y = this.top; this.vy = 0; this.state = "idle"; this.t = 0; }
  update(dt, g) {
    const p = g.player;
    if (this.state === "idle") {
      if (this.fake) return;
      const cx = p.x + p.w / 2;
      const inRange = this.dir > 0 ? (cx > this.x - this.ahead && cx < this.x + this.w + 20)
                                   : (cx < this.x + this.w + this.ahead && cx > this.x - 20);
      if (inRange && p.y > this.top) { this.state = "shake"; this.t = 0.08; }
    } else if (this.state === "shake") {
      this.t -= dt;
      if (this.t <= 0) this.state = "fall";
    } else if (this.state === "fall") {
      this.vy += 2600 * dt;
      this.y += this.vy * dt;
      if (this.y + this.h >= this.floorY) { this.y = this.floorY - this.h; this.state = "landed"; spawnDust(this.x + this.w / 2, this.floorY, 5); AudioFX.land(); }
    }
  }
  solids() { return []; }
  kills() { return this.state === "fall" ? [R(this.x + 5, this.y + 6, this.w - 10, this.h - 6)] : []; }
  lanternMark() { return this.fake || this.state !== "idle" ? null : [this.x - 8, this.top + 40, this.w + 16, "DROPS"]; }
  draw() {
    if (this.state === "landed") { ctx.fillStyle = "#8a8296"; ctx.fillRect(snap(this.x + 3), snap(this.floorY - 6), snap(this.w - 6), 6); return; }
    if (this.top > this.mount + 3) {     // the chain it hangs from (stays when it drops)
      ctx.fillStyle = "#5a4a60";
      for (let cy = this.mount; cy < this.top; cy += 9) ctx.fillRect(snap(this.x + this.w / 2 - 1), snap(cy), PX, 6);
    }
    const ox = this.state === "shake" ? (Math.random() < 0.5 ? -PX : PX) : 0;
    const x = snap(this.x + ox), y = snap(this.y);
    // pixel icicle: stepped triangle pointing down
    ctx.fillStyle = "#2a2030";
    ctx.fillRect(x, y, this.w, PX);
    for (let i = 0; i < 5; i++) {
      const inset = i * 2;
      ctx.fillStyle = i < 2 ? "#e8ecff" : "#a8aec8";
      ctx.fillRect(x + inset + 2, y + PX + i * 6, Math.max(PX, this.w - 4 - inset * 2), 6);
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x + 5, y + 2, PX, 10);
  }
}

// SPIKE WALL: once you pass the trigger, a wall of spikes chases you across the room. Don't stop.
class SpikeWall {
  constructor(trigger, x0, x1, opts = {}) {
    this.trigger = trigger; this.x0 = x0; this.x1 = x1;
    this.speed = opts.speed ?? 170; this.top = opts.top ?? 24; this.bottom = opts.bottom ?? 480;
    this.reset();
  }
  reset() { this.x = this.x0; this.state = "idle"; }
  update(dt, g) {
    if (this.state === "idle") { if (aabb(g.player, this.trigger)) { this.state = "go"; AudioFX.rumble(); g.shake(3, 0.3); } }
    else if (this.state === "go") { this.x = Math.min(this.x1, this.x + this.speed * dt); if (this.x >= this.x1) this.state = "done"; }
  }
  solids() { return []; }
  kills() { return this.state === "idle" ? [] : [R(this.x - 30, this.top, 30, this.bottom - this.top)]; }
  lanternMark() { return this.state === "idle" ? [this.trigger.x, this.trigger.y + this.trigger.h, this.trigger.w, "IT CHASES"] : null; }
  draw() {
    if (this.state === "idle") return;
    const x = snap(this.x);
    ctx.fillStyle = "#2a2030";
    ctx.fillRect(0, this.top, x - 12, this.bottom - this.top);
    ctx.fillStyle = "#5a4a60";
    for (let y = this.top; y < this.bottom; y += 18) {
      ctx.fillRect(x - 12, y + 3, 6, 12);
      ctx.fillRect(x - 6, y + 6, 6, 6);
    }
  }
}

// RISING LAVA: step on the trigger and the floor of the room starts to rise. Climb.
class RisingLava {
  constructor(trigger, opts = {}) {
    this.trigger = trigger; this.y0 = opts.y0 ?? 560; this.yTop = opts.yTop ?? 120; this.speed = opts.speed ?? 40;
    this.reset();
  }
  reset() { this.y = this.y0; this.state = "idle"; this.t = 0; }
  update(dt, g) {
    this.t += dt;
    if (this.state === "idle") { if (aabb(g.player, this.trigger)) { this.state = "rise"; AudioFX.rumble(); g.shake(4, 0.3); } }
    else if (this.state === "rise") this.y = Math.max(this.yTop, this.y - this.speed * dt);
  }
  solids() { return []; }
  kills() { return this.y < H ? [R(0, this.y + 8, W, H - this.y)] : []; }
  lanternMark() { return this.state === "idle" ? [this.trigger.x, this.trigger.y + this.trigger.h, this.trigger.w, "LAVA"] : null; }
  draw() {
    if (this.y >= H) return;
    const y = snap(this.y);
    ctx.fillStyle = "#e8202a"; ctx.fillRect(0, y + 6, W, H - y);
    ctx.fillStyle = "#ff7a1a";
    for (let x = 0; x < W; x += 24) {
      const bob = Math.round(Math.sin(this.t * 4 + x * 0.05) * 1.5) * PX;
      ctx.fillRect(x, y + bob, 12, 9);
    }
    ctx.fillStyle = "#ffcc33";
    for (let x = 6; x < W; x += 48) ctx.fillRect(x, y + 12 + ((x / 48) % 2) * 9, 6, 3);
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
  mainCtx.font = `700 13px ${FONT}`;
  const tw = snap(mainCtx.measureText(label).width + 14);
  const sx = snap(x + w / 2 - tw / 2), sy = snap(y - 27);
  ctx.fillStyle = "#0b2a17"; ctx.fillRect(sx - PX, sy - PX, tw + PX * 2, 18 + PX * 2);
  ctx.fillStyle = "#1d6b3a"; ctx.fillRect(sx, sy, tw, 18);
  worldText.push({ text: label, x: x + w / 2, y: sy + 14, size: 13, color: "#9dffbf", align: "center", stroke: 0 });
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
    // A wooden sign. The board is drawn in the pixel world; the text is drawn crisp on top.
    mainCtx.font = `700 ${Math.round(this.size * 0.95)}px ${FONT}`;
    const tw = mainCtx.measureText(this.text).width;
    const bw = snap(tw + 18), bh = snap(this.size + 12);
    const bx = snap(this.x - bw / 2), by = snap(this.y - this.size - 4);
    ctx.fillStyle = "#3b1d0e"; ctx.fillRect(bx - PX, by - PX, bw + PX * 2, bh + PX * 2);
    ctx.fillStyle = "#c98a4b"; ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = "#e0a865"; ctx.fillRect(bx, by, bw, PX);
    ctx.fillStyle = "#a96d35"; ctx.fillRect(bx, by + bh - PX, bw, PX);
    worldText.push({ text: this.text, x: this.x, y: by + bh / 2 + this.size * 0.35, size: Math.round(this.size * 0.95), color: "#2a1408", align: "center", stroke: 0 });
  }
}

// ================================================================ ROOMS
// The six rooms live in js/rooms.js (geometry, fixed tricks, slot traps, pickups).
// Their slots and rules live in js/trapmind-rules.js (shared with the AI server).

// ================================================================ LOOK: stone, background, torches, light
let stonePattern = null, stoneHue = null;
// One 16x16 brick tile, authored at 3x so it lands exactly on the low-res pixel grid.
function setStoneHue(hue) {
  if (stoneHue === hue && stonePattern) return;
  stoneHue = hue;
  const t = document.createElement("canvas");
  t.width = 16 * PX; t.height = 16 * PX;
  const c = t.getContext("2d");
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const row = y < 8 ? 0 : 1;
      const mortar = y % 8 === 7 || (x + row * 4) % 8 === 7;
      let col = BLOCK.face;
      if (mortar) col = BLOCK.line;
      else if (y % 8 === 0 || (x + row * 4) % 8 === 0) col = BLOCK.light;
      else if (y % 8 === 6 || rnd() < 0.08) col = BLOCK.dark;
      c.fillStyle = col;
      c.fillRect(x * PX, y * PX, PX, PX);
    }
  }
  stonePattern = loctx.createPattern(t, "repeat");
}
// Every floor, ledge and wall is drawn with this, including floors that are secretly traps.
function drawStone(x, y, w, h) {
  if (!stonePattern) setStoneHue(30);
  x = snap(x); y = snap(y); w = Math.max(PX, snap(w)); h = Math.max(PX, snap(h));
  ctx.fillStyle = stonePattern;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = BLOCK.line;
  ctx.fillRect(x, y + h - PX, w, PX);   // no side edges: trap floors must be invisible seams
  ctx.fillStyle = BLOCK.cap;
  ctx.fillRect(x, y, w, PX * 2);
  ctx.fillStyle = BLOCK.capLight;
  ctx.fillRect(x, y, w, PX);
}

// Flat pastel castle wall, drawn pixel by pixel at 320x180: bricks, arched windows with sky, banners.
const bgCache = {};
function roomBackground(id, hue) {
  if (bgCache[id]) return bgCache[id];
  const LW = lo.width + BG_SLACK * 2, LH = lo.height;
  const c = document.createElement("canvas");
  c.width = LW; c.height = LH;
  const b = c.getContext("2d");
  let seed = id * 97 + 13;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const wall = `hsl(${hue}, 30%, 70%)`, wall2 = `hsl(${hue}, 28%, 64%)`, mortar = `hsl(${hue}, 26%, 54%)`;
  b.fillStyle = wall; b.fillRect(0, 0, LW, LH);
  for (let y = 0; y < LH; y += 7) {
    const off = (y / 7) % 2 ? 6 : 0;
    b.fillStyle = mortar; b.fillRect(0, y + 6, LW, 1);
    for (let x = -12 + off; x < LW; x += 12) {
      b.fillStyle = mortar; b.fillRect(x + 11, y, 1, 6);
      if (rnd() < 0.18) { b.fillStyle = wall2; b.fillRect(x, y, 11, 6); }
    }
  }
  return (bgCache[id] = c);
}

// ---- the living part of the background, drawn every frame on top of the cached wall:
// the wall slides a little as you run (parallax), clouds drift past the windows, the banners sway,
// the Trap Master's eye on each banner follows you, and dust floats in the air.
const BG_SLACK = 8;   // low-res pixels the wall can slide each way
function drawLiveBackground(id, hue, t, px, py) {
  const LW = lo.width;
  const ox = Math.round(-(px / W - 0.5) * BG_SLACK * 2);          // low-res px
  const O = (ox - BG_SLACK) * PX;
  ctx.drawImage(roomBackground(id, hue), O, 0, (LW + BG_SLACK * 2) * PX, H);
  const P = (v) => (v + ox) * PX;                                   // wall-space low-res x -> world x
  const mortar = `hsl(${hue}, 26%, 54%)`;
  // windows
  const nWin = 2 + (id % 2);
  for (let k = 0; k < nWin; k++) {
    const wx = Math.round(40 + k * (LW - 80) / Math.max(1, nWin - 1) - 9), wy = 26;
    ctx.fillStyle = mortar; ctx.fillRect(P(wx - 2), (wy - 2) * PX, 22 * PX, 34 * PX);
    ctx.fillStyle = "#8fd8ff";
    ctx.fillRect(P(wx), (wy + 4) * PX, 18 * PX, 26 * PX); ctx.fillRect(P(wx + 2), (wy + 2) * PX, 14 * PX, 2 * PX); ctx.fillRect(P(wx + 5), wy * PX, 8 * PX, 2 * PX);
    ctx.fillStyle = "#c8eeff"; ctx.fillRect(P(wx), (wy + 22) * PX, 18 * PX, 8 * PX);
    ctx.save();
    ctx.beginPath(); ctx.rect(P(wx), (wy + 2) * PX, 18 * PX, 28 * PX); ctx.clip();
    for (let c = 0; c < 2; c++) {                                    // two clouds drifting right
      const cx = Math.floor(((t * (3 + c * 2) + k * 11 + c * 15) % 30)) - 8;
      const cy = wy + 8 + c * 8;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(P(wx + cx), cy * PX, 7 * PX, 2 * PX); ctx.fillRect(P(wx + cx + 2), (cy - 2) * PX, 4 * PX, 2 * PX);
    }
    // a bird crosses now and then
    const bt = (t * 0.6 + k * 0.37) % 5;
    if (bt < 1) { ctx.fillStyle = "#3a3a4a"; const bx = wx + Math.floor(bt * 24) - 3, by = wy + 6 + (Math.floor(t * 6) % 2);
      ctx.fillRect(P(bx), by * PX, PX, PX); ctx.fillRect(P(bx + 1), (by + 1) * PX, PX, PX); ctx.fillRect(P(bx + 2), by * PX, PX, PX); }
    ctx.restore();
    ctx.fillStyle = `hsl(${hue}, 20%, 30%)`;
    for (let i = 1; i < 4; i++) ctx.fillRect(P(wx + i * 5 - 1), (wy + 2) * PX, PX, 28 * PX);
  }
  // banners: sway at the bottom, and the eye watches the player
  for (const bx of [Math.round(LW * 0.27), Math.round(LW * 0.73)]) {
    for (let row = 0; row < 37; row++) {
      const sway = Math.round(Math.sin(t * 1.6 + bx) * (row / 37) * 2);
      const x0 = bx - 6 + sway;
      if (row < 34) {
        ctx.fillStyle = "#b3262d"; ctx.fillRect(P(x0), row * PX, 12 * PX, PX);
        ctx.fillStyle = "#7f161c"; ctx.fillRect(P(x0), row * PX, PX, PX); ctx.fillRect(P(x0 + 11), row * PX, PX, PX);
      } else {
        ctx.fillStyle = "#b3262d"; ctx.fillRect(P(x0), row * PX, 4 * PX, PX); ctx.fillRect(P(x0 + 8), row * PX, 4 * PX, PX);
      }
    }
    const ex = bx - 3 + Math.round(Math.sin(t * 1.6 + bx) * 0.75);
    ctx.fillStyle = "#ffe3a3"; ctx.fillRect(P(ex), 13 * PX, 6 * PX, 4 * PX);
    const look = clamp(Math.round((px - P(bx)) / 160), -2, 2), lookY = py > 200 ? 1 : 0;
    const blink = (t + bx) % 4 > 3.85;
    ctx.fillStyle = "#1b1014";
    if (blink) ctx.fillRect(P(ex), 15 * PX, 6 * PX, PX);
    else ctx.fillRect(P(ex + 2 + Math.sign(look) * Math.min(2, Math.abs(look))), (14 + lookY) * PX, 2 * PX, 2 * PX);
  }
  // dust floating in the air
  ctx.fillStyle = "rgba(255, 246, 220, 0.55)";
  for (let i = 0; i < 16; i++) {
    const dx = ((i * 61.7 + t * (5 + (i % 4) * 3)) % (W + 40)) - 20;
    const dy = 60 + ((i * 97) % 360) + Math.sin(t * 0.9 + i) * 10;
    ctx.fillRect(snap(dx), snap(dy), PX, PX);
  }
}

// A small pixel torch: brown stick, two-frame flame. No glow.
function drawTorch(x, y, t, i) {
  x = snap(x); y = snap(y);
  ctx.fillStyle = "#5a3216"; ctx.fillRect(x - PX, y + PX * 2, PX * 2, PX * 5);
  ctx.fillStyle = "#3b1d0e"; ctx.fillRect(x - PX * 2, y + PX * 2, PX * 4, PX);
  const f = Math.floor(t * 8 + i) % 2;
  ctx.fillStyle = "#ff7a1a"; ctx.fillRect(x - PX, y - PX * (2 + f), PX * 2, PX * (4 + f));
  ctx.fillStyle = "#ffd23f"; ctx.fillRect(x - (f ? 0 : PX), y - PX * (1 + f), PX, PX * 3);
}

// The old soft lighting made everything look airbrushed; the pixel look is flat and bright.
function drawLighting() {}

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
    worldText.push({ text: label, x: x + w / 2, y: y - 54, size: 13, color: "#ffd23f", align: "center" });
  };
  for (const [id, sl] of Object.entries(g.roomDef.slots)) {
    const type = g.layout[id];
    if (type && type !== "none") mark(sl.x, sl.y, sl.w, TrapRules.TRAP_TYPES[type].label.toUpperCase());
  }
  for (const t of g.level.traps) {
    if (t.lanternMark) { const m = t.lanternMark(); if (m) mark(...m); continue; }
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
const HEADLINES = ["SKILL ISSUE.", "LOL.", "BRUH.", "EMOTIONAL DAMAGE.", "NOOB.", "REALLY?", "GG EZ.", "CLASSIC.", "SPLAT.", "UNINSTALL."];
const CAUSE_HEADLINE = { fake_door: "IT'S FAKE, GENIUS.", troll_spring: "WHEEE... SPLAT.", mimic: "FREE LIFE? LOL.", giveup: "QUITTER.", pit: "BYE BYE.", trap_crusher: "SO CLOSE. NOT.", ceiling_spikes: "WHY DID YOU JUMP?", trapdoor: "WATCH YOUR STEP.", crumble: "DON'T STAND THERE.", door_spikes: "SO CLOSE. LOL.", arrow: "JUMP. THE. ARROW.", invisible_block: "BONK.", icicle: "LOOK UP.", spike_wall: "RUN FASTER.", lava: "IT'S HOT.", fake_floor: "FAKE FLOOR. LOL.", fake_portal: "WRONG PORTAL." };

// The room's trick objects, built to fool you. The first time one gets you, it's a surprise (FAHH).
const SNEAKY_CAUSES = new Set(["fake_door", "troll_spring", "mimic", "invisible_block", "fake_floor", "fake_portal"]);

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
    graves = [];
    this.loadLevel(i);
    this.intro = { num: i + 1, title: def.name, line: plan.line || def.tagline, ai: !!plan.ai, t: 0 };
  },

  // (Re)build the current room from this.layout. Called on every respawn: the traps stay the same.
  // Every room is a bit meaner than the last: on Easy/Normal, trap speed and reaction time slide 75% of
  // the way to Hard by the final room.
  roomD(i) {
    const D = this.D, Hd = TrapRules.DIFFICULTY.hard;
    if (D.id === "hard") return D;
    const f = 0.75 * i / Math.max(1, TrapRules.ROOMS.length - 1);
    return { ...D, hazard: D.hazard + (Hd.hazard - D.hazard) * f, react: D.react + (Hd.react - D.react) * f };
  },

  loadLevel(i) {
    this.levelIndex = i;
    const def = this.roomDef;
    this.flags = {};
    this.level = buildRoom(def.id, this.layout, this.roomD(i));
    this.level.name = def.name;
    this.bestDist = Infinity;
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
    { const c = (this.run.causes ||= {}); c[cause] = (c[cause] || 0) + 1; }   // for the play report
    AudioFX.death();
    if (!quiet) { spawnBlood(x, y); addStain(x, Math.min(y + 20, 478)); }
    this.shake(9, 0.3);
    this.state = "dead";
    this.deathT = 0;
    // Same slot again? Call it out, Trap Adventure style.
    if (hit && hit.slot !== "base" && hit.count >= 2 && hit.count < ORDINAL.length) this.deathLine = `${ORDINAL[hit.count]} TIME.`;
    else this.deathLine = CAUSE_HEADLINE[cause] || HEADLINES[Math.floor(Math.random() * HEADLINES.length)];
    { const sp = this.level.spawn, d = this.level.door.pos;
      const start = Math.hypot(sp.x + 13 - (d.x + 19), sp.y + 16 - (d.y + 32)) || 1;
      const pct = Math.round(clamp(1 - (this.bestDist ?? start) / start, 0, 0.99) * 100);
      this.deathSub = pct >= 40 ? (pct >= 90 ? `${pct}% THERE. SO CLOSE. LOL.` : `YOU WERE ${pct}% THERE.`) : "";
      // Meme sound for the death (out of lives gets the sad trombone in outOfLives instead).
      if (this.lives > 0) {
        if (this.unexpectedDeath(hit, cause, pct)) AudioFX.meme("fahh");
        else if (this.lifeT < 1.2) AudioFX.meme("bruh");
        else if (Math.random() < 0.25) AudioFX.meme("boom");
      } }
    this.bestDist = Infinity;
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
    this.moved = { n, ai, t: -0.7, ...explainMove(def, before, this.layout, TrapRules.detectHabits(tele.stats), hit) };
    if (this.moved.habit) { const hb = (this.run.habits ||= {}); hb[this.moved.habit] = (hb[this.moved.habit] || 0) + 1; }
    const basedOn = { ...this.layout };
    const roomAtAsk = def.id;
    TrapMasterClient.react(def.id, basedOn, tele, this.diffId, death).then((r) => {
      if (r && r.layout && this.roomDef.id === roomAtAsk && same(this.layout, basedOn)) this.aiNext = { layout: r.layout, basedOn };
    });
  },

  // FAHH on the surprising deaths (about 1 in 3), never twice in a row.
  unexpectedDeath(hit, cause, pct) {
    if (cause === "giveup") return false;
    this.sinceFahh = (this.sinceFahh ?? 9) + 1;
    if (this.sinceFahh < 2) return false;                                      // the last death already had one
    const surprise = pct >= 80                                                 // almost at the door
      || (SNEAKY_CAUSES.has(cause) && hit && hit.causeCount === 1)             // first time a trick gets you
      || (hit && hit.slot !== "base" && hit.count === 1 && Math.random() < 0.5) // a trap's first kill at this spot
      || Math.random() < 0.3;                                                  // and now and then, just because
    if (surprise) this.sinceFahh = 0;
    return surprise;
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
    AudioFX.meme("trombone");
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
    this.verdictAt = performance.now();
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
    setTimeout(() => AudioFX.meme("airhorn"), 420);
    const def = this.roomDef;
    const sc = TrapRules.roomScore({
      roomIndex: this.levelIndex, time: this.roomTime, par: def.par, lives: Math.max(0, 3 - this.roomDeaths),
      deaths: this.roomDeaths, shards: this.shardsGot.size, rebuilds: this.rebuilds, diff: this.diffId,
    });
    this.run.score += sc.total;
    this.run.rooms.push({ id: def.id, score: sc.total, deaths: this.roomDeaths, time: this.roomTime });
    this.tally = { ...sc, shards: this.shardsGot.size, lives: Math.max(0, 3 - this.roomDeaths), t: 0 };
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
    if (this.moved) { this.moved.t += dt; if (this.moved.t > 3.3) this.moved = null; }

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
    } else if (this.state === "verdict") {
      if (performance.now() - (this.verdictAt || 0) > 4000) this.resumeAfterVerdict();
    } else if (this.state === "dead") {
      this.deathT += dt;
      for (const t of this.level.traps) t.update(dt, this);
      if (this.deathT > 0.45) {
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
      // Phone players tap the jump button (~60-100 ms) instead of holding it, and a tap that short
      // cut the jump to 46-68 units: below the 70-unit steps rooms are built on. A touch jump always
      // rises for at least 0.2 s (~86 units); holding longer still gives the full 91.
      p.minRise = touch.jump || performance.now() - touchJumpAt < 200 ? 0.2 : 0;
      Telemetry.onJump(p, this.layout);
      AudioFX.jump();
      spawnDust(p.x + p.w / 2, p.y + p.h, 4);
    }
    if (p.vy >= 0) p.jumping = false;
    p.minRise = Math.max(0, (p.minRise || 0) - dt);
    if (!heldJump() && p.jumping && p.vy < -220 && p.minRise <= 0) { p.vy = -220; p.jumping = false; }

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
      this.die(p.x + p.w / 2, 470, true, ["floor_drop", "trapdoor", "crumble"].includes(ty) ? ty : (performance.now() - (this.bonkAt || -1e9) < 2500 ? "invisible_block" : performance.now() - (this.fakeFloorAt || -1e9) < 2500 ? "fake_floor" : "pit"));
      return;
    }

    Telemetry.tick(dt, p, this.layout);
    { const d = this.level.door.pos; this.bestDist = Math.min(this.bestDist ?? Infinity, Math.hypot(p.x + p.w / 2 - (d.x + 19), p.y + p.h / 2 - (d.y + 32))); }
    if (this.level.door.playerWins(p)) this.winLevel();
  },

  // ============================================================== draw
  draw() {
    // 1) The world, at 320x180.
    ctx = loctx;
    ctx.setTransform(1 / PX, 0, 0, 1 / PX, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = theme.paper;
    ctx.fillRect(0, 0, W, H);
    worldText.length = 0;
    if (!this.level) {
      drawLiveBackground(0, 210, this.time, W / 2 + Math.sin(this.time * 0.3) * 200, 300);
      [[120, 300], [480, 160], [840, 300]].forEach(([x, y], i) => drawTorch(x, y, this.time, i));
    } else {
      drawLiveBackground(this.roomDef.id, this.level.hue, this.time, this.player ? this.player.x : W / 2, this.player ? this.player.y : 300);
      (this.level.torches || []).forEach(([x, y], i) => drawTorch(x, y, this.time, i));
      ctx.fillStyle = theme.blood;
      for (const st of stains) { const z = st.r > 6 ? PX * 2 : PX; ctx.fillRect(snap(st.x), snap(st.y), z * 2, z); }
      this.level.door.draw();
      for (const so of this.level.solids) {
        if (so.x + so.w < 0 || so.x > W) continue;
        drawStone(so.x, so.y, so.w, so.h);
      }
      for (const t of this.level.traps) t.draw();
      if (this.lantern) drawLanternMarks(this);
      if (this.state === "play" || this.state === "win" || this.state === "betweenLevels") this.drawPlayer();
      drawParticles();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx = mainCtx;

    // 2) Scale it up with hard edges (screen shake moves in whole pixels).
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#120c14";
    const iw = cv.width;                 // 960 normally; narrower on a phone held upright (zoomed view)
    ctx.fillRect(0, 0, iw, H);
    const sh = this.shakeAmt > 0 ? this.shakeAmt : 0;
    const zoomed = iw < W && this.level && this.player;
    const camX = zoomed ? this.followCam(iw) : 0;   // left edge of the view, in world units
    if (zoomed) ctx.drawImage(lo, camX / PX, 0, iw / PX, H / PX, snap(rand(-sh, sh)), snap(rand(-sh, sh)), iw, H);
    else ctx.drawImage(lo, snap(rand(-sh, sh)), snap(rand(-sh, sh)), W, H);

    // 3) Text on top, crisp, in pixel fonts with a hard outline.
    ctx.textBaseline = "alphabetic";
    ctx.save();
    if (zoomed) ctx.translate(-camX, 0);  // signs in the world move with the camera
    for (const t of worldText) outlinedText(t.text, t.x, t.y, t.size, t.color, t.align, FONT, 700, t.stroke ?? 5);
    ctx.restore();
    // Screen messages are laid out for the full 960 width. On a zoomed (narrow) view they shrink, but
    // never below the size of a 640-wide layout, so they stay readable; ovW is the width they get.
    this.ovW = W;
    if (iw < W) {
      const k = Math.min(1, Math.max(iw / W, iw / 640));
      this.ovW = iw / k;
      ctx.translate(iw / 2, H / 2); ctx.scale(k, k); ctx.translate(-W / 2, -H / 2);
    }
    if (this.level) {
      if (this.state === "dead" || this.state === "respawning") {
        const a = clamp(this.deathT * 6, 0, 1);
        ctx.globalAlpha = a;
        const size = this.deathLine.length > 14 ? 26 : this.deathLine.length > 9 ? 34 : 44;
        const wob = Math.round(Math.sin(this.time * 40) * 3 * (1 - this.deathT));
        outlinedText(this.deathLine, W / 2 + wob, H / 2 - 4, size, theme.danger, "center", HEAD, 400, 8);
        if (this.deathSub) outlinedText(this.deathSub, W / 2, H / 2 + 30, 14, "#ffcc33", "center", HEAD, 400, 6);
        ctx.globalAlpha = 1;
      }
      if ((this.state === "win" || this.state === "betweenLevels") && this.tally) this.drawTally();
      if (this.intro && this.state === "play") this.drawIntro();
      if (this.moved && this.moved.t > 0 && this.state === "play") this.drawMoved();
      if (this.roast && this.roast.t < 3.6) this.drawRoast();
    }
    ctx.restore();

    if (this.wipe > 0.001) {
      ctx.save();
      ctx.translate((iw - W) / 2, 0);    // keep the iris centred on a narrow view
      // pixel iris wipe: drawn as stepped bars instead of a smooth circle
      const maxR = Math.hypot(W, H) / 2 + 40;
      const r = Math.max((1 - this.wipe) * maxR, 0);
      ctx.fillStyle = theme.wipe;
      for (let y = 0; y < H; y += PX * 4) {
        const dy = Math.abs(y + PX * 2 - H / 2);
        const half = dy < r ? Math.sqrt(r * r - dy * dy) : 0;
        const l = snap(W / 2 - half), rr = snap(W / 2 + half);
        ctx.fillRect(0, y, l, PX * 4);
        ctx.fillRect(rr, y, W - rr, PX * 4);
      }
      ctx.restore();
    }
  },

  // Zoomed view (phone upright, or a squarer screen sideways): shows part of the room and follows the player, looking a little
  // ahead in the direction they face. Returns the view's left edge in world units, on the pixel grid.
  followCam(iw) {
    const p = this.player;
    const lead = clamp(p.vx * 0.25, -60, 60) + p.face * 40;
    const target = clamp(p.x + p.w / 2 + lead - iw / 2, 0, W - iw);
    const now = this.time;
    const dt = this.camT == null ? 1 : clamp(now - this.camT, 0, 0.1);
    this.camT = now;
    if (this.camX == null || this.camRoom !== this.roomDef.id || Math.abs(target - this.camX) > iw) this.camX = target;
    else this.camX += (target - this.camX) * Math.min(1, dt * 5);
    this.camRoom = this.roomDef.id;
    return clamp(Math.round(this.camX / PX) * PX, 0, W - iw);
  },

  // The Trap Master's speech bubble (death roasts and comments).
  drawRoast() {
    const r = this.roast;
    const a = r.t < 0.12 ? 0.5 : r.t > 3.3 ? 0.5 : 1;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = `700 20px ${FONT}`;
    const ovW = this.ovW || W;
    const lines = wrapText(r.text, Math.min(600, ovW - 130));
    const w = snap(Math.min(760, ovW - 16, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 96));
    const h = snap(28 + lines.length * 26);
    const x = snap(W / 2 - w / 2), y = snap(r.t < 0.12 ? 66 : 72);
    ctx.fillStyle = "#120c14"; ctx.fillRect(x - 6, y - 6, w + 12, h + 12);
    ctx.fillStyle = "#fff3dc"; ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = "#1e1420"; ctx.fillRect(x, y, w, h);
    drawPixelMap(EYE, { K: "#120c14", W: "#fff3dc", R: "#ff3b3b", B: "#120c14" }, x + 14, y + h / 2 - 14, 4);
    ctx.textAlign = "left";
    ctx.fillStyle = "#fff3dc";
    lines.forEach((l, i) => ctx.fillText(l, x + 62, y + 28 + i * 26));
    if (r.ai) outlinedText("AI", x + w - 14, y + 16, 11, "#7ee6ff", "right", HEAD, 400, 3);
    ctx.restore();
  },

  // After a death: what the Trap Master noticed about you, and what it did about it.
  drawMoved() {
    const m = this.moved;
    if (m.t > 3.2) return;
    const blink = Math.floor(m.t * 6) % 2 === 0 || m.t > 0.6;
    if (!blink) return;
    const maxW = (this.ovW || W) - 40;
    const what = m.n === 1 ? "1 TRAP" : `${m.n} TRAPS`;
    const l1 = m.noticed || `I MOVED ${what}.`;
    const l2 = m.did || (m.noticed ? `SO I MOVED ${what}.` : "HAVE FUN.");
    outlinedText(l1, W / 2, H - 92, fitSize(l1, 20, HEAD, 400, maxW), "#ffcc33", "center", HEAD, 400, 6);
    outlinedText(l2, W / 2, H - 64, fitSize(l2, 16, HEAD, 400, maxW), "#fff3dc", "center", HEAD, 400, 6);
    const tag = m.ai ? "the AI read your moves and picked this" : "the Trap Master read your moves";
    outlinedText(tag, W / 2, H - 40, fitSize(tag, 16, FONT, 700, maxW), "#7ee6ff", "center", FONT, 700, 4);
  },

  drawIntro() {
    const t = this.intro.t;
    if (t > 3.2) return;
    const y = snap(H / 2 - 74);
    ctx.save();
    ctx.globalAlpha = t < 0.15 || t > 3 ? 0.6 : 1;
    ctx.fillStyle = "#120c14"; ctx.fillRect(0, y, W, 132);
    ctx.fillStyle = "#ffcc33"; ctx.fillRect(0, y, W, PX); ctx.fillRect(0, y + 132 - PX, W, PX);
    outlinedText(`ROOM ${this.intro.num}/${TrapRules.ROOMS.length}  ${this.D.label}`, W / 2, y + 30, 12, "#ffcc33", "center", HEAD, 400, 0);
    outlinedText(this.intro.title, W / 2, y + 74, 30, "#fff3dc", "center", HEAD, 400, 0);
    outlinedText(`"${this.intro.line}"${this.intro.ai ? "  - AI" : ""}`, W / 2, y + 108, 18, "#ff8f7a", "center", FONT, 700, 0);
    ctx.restore();
  },

  drawTally() {
    const t = this.tally;
    const a = clamp(t.t * 4, 0, 1);
    const rows = [
      ["Room cleared", t.parts.clear], ["Speed bonus", t.parts.speed], [`Few deaths × ${t.lives}`, t.parts.lives],
      ["Flawless", t.parts.flawless], [`Soul shards ${t.shards}/3`, t.parts.shards], ["Beat the rebuild", t.parts.outsmarted],
    ].filter((r) => r[1] > 0);
    ctx.save();
    ctx.globalAlpha = a;
    const w = 380, h = 110 + rows.length * 26, x = W / 2 - w / 2, y = H / 2 - h / 2 - 10;
    ctx.fillStyle = "#fff3dc"; ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = "#1e1420"; ctx.fillRect(x, y, w, h);
    ctx.textAlign = "center";
    ctx.fillStyle = theme.accent;
    ctx.font = `400 18px ${HEAD}`;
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

  // INMATE #404 ("brain not found"): jailed for falling asleep at work. Sleepy when idle, wide awake
  // when running, screaming when falling, and dragging a ball and chain that bounces behind him.
  drawPlayer() {
    const p = this.player;
    const now = this.time, dt = clamp(now - (this._lastDraw ?? now), 0, 0.05);
    this._lastDraw = now;
    const idle = p.grounded && Math.abs(p.vx) < 10;
    this.idleT = idle ? (this.idleT || 0) + dt : 0;
    this.updateBall(dt);
    if (this.invuln > 0 && Math.floor(this.time * 16) % 2) return;
    this.drawBall();

    let legs = INMATE_LEGS.idle;
    if (!p.grounded) legs = INMATE_LEGS.jump;
    else if (Math.abs(p.vx) > 40) legs = Math.floor(this.time * 12) % 2 ? INMATE_LEGS.run1 : INMATE_LEGS.run2;
    const bob = idle && Math.floor(this.time * 2) % 2 ? PX : 0;          // slow tired breathing
    const x = snap(p.x + p.w / 2 - 18), y = snap(p.y + p.h - 36);
    const flip = p.face < 0;
    drawPixelMap(INMATE_TOP.slice(7), INMATE_PAL, x, y + 21, PX, flip);   // body stays put
    drawPixelMap(legs, INMATE_PAL, x, y + 30, PX, flip);
    drawPixelMap(INMATE_TOP.slice(0, 7), INMATE_PAL, x, y + bob, PX, flip); // the head nods

    // face: cells on the 12-wide grid, mirrored when facing left
    const cell = (c, r, col, w = 1, h = 1) => {
      ctx.fillStyle = col;
      const cc = flip ? 12 - c - w : c;
      ctx.fillRect(x + cc * PX, y + bob + r * PX, w * PX, h * PX);
    };
    const K = "#1b1418", Wt = "#ffffff", bag = "#b9869a";
    const falling = !p.grounded && p.vy > 330;
    const rising = !p.grounded && p.vy < -200;
    const blink = idle && (this.time % 3.4) > 3.25;
    if (falling) {                     // AAAAAAA
      cell(4, 2, Wt, 3, 2); cell(8, 2, Wt, 3, 2);
      cell(5, 3, K); cell(9, 3, K);
      cell(6, 4, K, 2, 2); cell(6, 5, "#e8202a", 2, 1); cell(6, 6, K, 2, 1);
    } else if (idle || blink) {        // drained: heavy lids, eye bags, flat mouth
      cell(5, 3, K, 2, 1); cell(8, 3, K, 2, 1);
      cell(5, 4, bag, 2, 1); cell(8, 4, bag, 2, 1);
      cell(7, 5, K, 1, 1);
    } else {                           // awake, eyes forward (up when jumping)
      cell(5, 2, Wt, 2, 2); cell(8, 2, Wt, 2, 2);
      cell(6, rising ? 2 : 3, K); cell(9, rising ? 2 : 3, K);
      cell(5, 4, bag, 2, 1); cell(8, 4, bag, 2, 1);
      cell(7, 5, K, 2, 1);
    }
    // zzz when you leave him standing
    if (this.idleT > 2.2) {
      ctx.fillStyle = "#fff3dc";
      for (let k = 0; k < 3; k++) {
        const ph = (this.idleT * 0.8 + k / 3) % 1;
        const zx = snap(p.x + p.w / 2 + (flip ? -14 : 14) + ph * 18 * (flip ? -1 : 1)), zy = snap(p.y - 6 - ph * 30);
        const s = PX;
        ctx.fillRect(zx, zy, s * 4, s); ctx.fillRect(zx + s * 2, zy + s, s, s); ctx.fillRect(zx + s, zy + s * 2, s, s); ctx.fillRect(zx, zy + s * 3, s * 4, s);
      }
    }

    if (this.shield) {
      ctx.fillStyle = "#6cb8ff";
      const cx = snap(p.x + p.w / 2), cy = snap(p.y + p.h / 2), rr = 26 + (Math.floor(this.time * 6) % 2) * PX;
      for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2;
        ctx.fillRect(snap(cx + Math.cos(ang) * rr), snap(cy + Math.sin(ang) * rr), PX, PX);
      }
    }
    if (p.grounded && Math.abs(p.vx) > 180 && Math.random() < 0.25) spawnDust(p.x + p.w / 2 - p.face * 10, p.y + p.h, 1);
  },

  // The ball and chain: a little physics toy tied to the back ankle. Pure decoration (never kills).
  updateBall(dt) {
    const p = this.player, L = 34, r = 7;
    const ax = p.x + p.w / 2 - p.face * 8, ay = p.y + p.h - 4;
    let b = this.ball;
    if (!b || Math.hypot(b.x - ax, b.y - ay) > 120) b = this.ball = { x: ax - p.face * 24, y: p.y + p.h - r, vx: 0, vy: 0 };
    b.vy += 1900 * dt;
    b.x += b.vx * dt; b.y += b.vy * dt;
    let floor = Infinity;
    for (const s of this.level.solids) if (b.x > s.x && b.x < s.x + s.w && s.y >= b.y - r - 6 && s.y < floor) floor = s.y;
    if (b.y + r > floor) { b.y = floor - r; if (b.vy > 120) AudioFX.land && Math.random() < 0.15 && AudioFX.land(); b.vy *= -0.35; b.vx *= 0.82; }
    const dx = b.x - ax, dy = b.y - ay, d = Math.hypot(dx, dy);
    if (d > L) {                       // chain taut: pull the ball along
      const nx = dx / d, ny = dy / d;
      b.x = ax + nx * L; b.y = ay + ny * L;
      const out = b.vx * nx + b.vy * ny;
      if (out > 0) { b.vx -= out * nx * 1.2; b.vy -= out * ny * 1.2; }
      b.vx += p.vx * 0.04;
    }
    b.ax = ax; b.ay = ay;
  },
  drawBall() {
    const b = this.ball;
    if (!b) return;
    ctx.fillStyle = "#5a4a60";
    for (let k = 1; k < 5; k++) ctx.fillRect(snap(b.ax + (b.x - b.ax) * k / 5), snap(b.ay + (b.y - b.ay) * k / 5 + Math.sin(k * 1.4) * 1.5), PX, PX);
    const x = snap(b.x - 6), y = snap(b.y - 6);
    ctx.fillStyle = "#1b1418"; ctx.fillRect(x + PX, y, PX * 2, PX * 4); ctx.fillRect(x, y + PX, PX * 4, PX * 2);
    ctx.fillStyle = "#4a4458"; ctx.fillRect(x + PX, y + PX, PX * 2, PX * 2);
    ctx.fillStyle = "#8a84a0"; ctx.fillRect(x + PX, y + PX, PX, PX);
  },
};

// ---- pixel art (all hand-placed)
const INMATE_PAL = { K: "#1b1418", S: "#f3cfa6", H: "#3a2418", O: "#ff8a1f", o: "#2b1d24", N: "#fff3dc" };
const INMATE_TOP = [
  "....HH.H....",
  "..HHHHHHHH..",
  ".KSSSSSSSSK.",
  "KSSSSSSSSSSK",
  "KSSSSSSSSSSK",
  "KSSSSSSSSSSK",
  ".KKSSSSSSKK.",
  "KOOOOOOOOOOK",
  "KooooooooooK",
  "KOONNNNNOOOK",
];
const INMATE_LEGS = {
  idle: [".KOK....KOK.", ".KK.....KK.."],
  run1: ["KOK......KOK", "KK........KK"],
  run2: ["...KOKKOK...", "...KK.KK...."],
  jump: [".KOK....KOK.", "KK........KK"],
};
const EYE = ["..KKKKK..", ".KWWWWWK.", "KWWRRRWWK", "KWRRBRRWK", "KWWRRRWWK", ".KWWWWWK.", "..KKKKK.."];

// Text with a hard pixel outline (no blur).
// Largest font size (up to `size`) at which `text` fits in maxW.
function fitSize(text, size, font, weight, maxW) {
  ctx.save();
  ctx.font = `${weight} ${size}px ${font}`;
  const w = ctx.measureText(text).width;
  ctx.restore();
  return w > maxW ? Math.max(9, Math.floor((size * maxW) / w)) : size;
}

// Put the Trap Master's reasoning into words: your strongest habit, and the trap it set against it.
const NOTICED = {
  rusher: "YOU NEVER SLOW DOWN.",
  jumps_late: "YOU ALWAYS JUMP LATE.",
  hesitant: "YOU STOP BEFORE EVERY TRAP.",
  jump_spammer: "YOU JUMP ALL THE TIME.",
};
const TRAP_WHERE = {
  rusher: "RIGHT WHERE YOU RUN",
  jumps_late: "RIGHT AT THE EDGE",
  hesitant: "RIGHT WHERE YOU WAIT",
  jump_spammer: "RIGHT WHERE YOU JUMP",
};
function explainMove(def, before, after, habits, hit) {
  const top = habits && habits[0] && habits[0].score >= 0.3 ? habits[0].habit : null;
  const placed = Object.keys(def.slots).filter((k) => before[k] !== after[k] && after[k] !== "none");
  const counter = top && placed.find((k) => TrapRules.TRAP_TYPES[after[k]].counters === top);
  if (top && counter) {
    const label = TrapRules.TRAP_TYPES[after[counter]].label.toUpperCase();
    return { habit: top, noticed: NOTICED[top], did: `SO: ${label} ${TRAP_WHERE[top]}.` };
  }
  if (top) return { habit: top, noticed: NOTICED[top], did: null };
  if (hit && hit.slot !== "base" && hit.count >= 2) return { noticed: `THAT SPOT GOT YOU ${hit.count} TIMES.`, did: placed.length ? "SO I CHANGED THE TRAPS AROUND IT." : null };
  return { noticed: null, did: null };
}

function outlinedText(text, x, y, size, color, align = "center", font = FONT, weight = 700, stroke = 5) {
  ctx.save();
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  if (stroke > 0) {
    ctx.lineJoin = "miter";
    ctx.miterLimit = 2;
    ctx.lineWidth = stroke;
    ctx.strokeStyle = "#120c14";
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function roundRect(x, y, w, h, r) {
  r = 0;   // pixel look: square corners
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
  document.getElementById("hud-rebuilds").textContent = Number.isFinite(Game.D.rebuilds)
    ? (Game.rebuilds ? `REBUILT ${Game.rebuilds}/${Game.D.rebuilds}` : "")
    : (Game.rebuilds ? `REBUILT ×${Game.rebuilds}` : "");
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
  document.getElementById("verdict-src").textContent = "";
  document.getElementById("verdict-btn").classList.toggle("hidden", thinking);
  document.getElementById("verdict-left").textContent = thinking ? "" :
    (Number.isFinite(Game.D.rebuilds)
      ? `Rebuild ${Game.rebuilds} of ${Game.D.rebuilds}. Lose this one ${Game.rebuilds >= Game.D.rebuilds ? "and the Trap Master wins." : "and it rebuilds again."}`
      : `Rebuild #${Game.rebuilds}. It never runs out. Neither do your deaths.`);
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
  // iPhone Safari has no fullscreen for web pages: hide a button that would do nothing
  if (bf && !(document.fullscreenEnabled || document.webkitFullscreenEnabled)) bf.classList.add("hidden");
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
  // iPhone Safari ignores user-scalable=no: a fast double tap on a button zooms the page.
  // Cancelling the raw touch events stops that (pointer events above still fire).
  for (const ev of ["touchstart", "touchend"]) el.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}
// No pinch or double-tap zoom anywhere while playing (iOS Safari).
document.addEventListener("gesturestart", (e) => e.preventDefault(), { passive: false });
document.addEventListener("dblclick", (e) => { if (IS_TOUCH) e.preventDefault(); }, { passive: false });
let lastTouchEnd = 0;
document.addEventListener("touchend", (e) => {
  const now = Date.now();
  if (IS_TOUCH && now - lastTouchEnd < 350 && !e.target.closest("input, select, textarea, a")) e.preventDefault();
  lastTouchEnd = now;
}, { passive: false });
bindHold("tc-left", () => (touch.left = true), () => (touch.left = false));
bindHold("tc-right", () => (touch.right = true), () => (touch.right = false));
bindHold("tc-jump",
  () => { touch.jump = true; jumpBuffered = 0.12; touchJumpAt = performance.now(); },
  () => (touch.jump = false)
);
const restartBtn = document.getElementById("tc-restart");
restartBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  if (Game.state === "play") Game.restartLevel(true);
});
for (const ev of ["touchstart", "touchend"]) restartBtn.addEventListener(ev, (e) => e.preventDefault(), { passive: false });

function setTouchControlsVisible(v) {
  touchEl.classList.toggle("hidden", !(v && IS_TOUCH));
  fit();   // the HUD may have just appeared: re-measure the layout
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
  Game.report = playReport(won, roomsCleared);
  const rb = document.getElementById("end-report-btn");
  if (rb) rb.textContent = navigator.share && IS_TOUCH ? "SEND PLAY REPORT" : "COPY PLAY REPORT";
}

// A short, plain-text summary of the run that a tester can send us (no names, nothing personal).
function playReport(won, roomsCleared) {
  const r = Game.run, total = TrapRules.ROOMS.length;
  const top = (obj) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1])[0];
  const killer = top(r.causes);
  const killerName = killer ? ((TrapRules.TRAP_TYPES[killer[0]] || {}).label || killer[0].replace(/_/g, " ")) : "nothing";
  const habit = top(r.habits);
  const vw = innerWidth, vh = innerHeight;
  const device = !IS_TOUCH ? "computer" : vw > vh ? "phone/tablet sideways" : "phone/tablet upright";
  return [
    "TRAPMIND play report",
    `Result: ${won ? "ESCAPED the dungeon" : `stopped at room ${Math.min(roomsCleared + 1, total)} (${Game.roomDef.name})`}`,
    `Difficulty: ${Game.D.label}`,
    `Rooms cleared: ${roomsCleared}/${total} | Deaths: ${r.deaths} | Time: ${fmtTime(r.time)} | Score: ${r.score}`,
    `Killed most by: ${killerName}${killer ? ` (${killer[1]}x)` : ""}`,
    `Trap Master's read on you: ${habit ? NOTICED[habit[0]] : "not enough data"}`,
    `Room rebuilds survived: ${r.rebuildsTotal}`,
    `Device: ${device}, screen ${vw}x${vh}`,
    `Date: ${new Date().toISOString().slice(0, 10)}`,
  ].join("\n");
}

async function sendReport() {
  const text = Game.report || "";
  const btn = document.getElementById("end-report-btn");
  const done = (msg) => { if (btn) { const old = btn.textContent; btn.textContent = msg; setTimeout(() => (btn.textContent = old), 1800); } };
  if (navigator.share && IS_TOUCH) {
    try { await navigator.share({ title: "TRAPMIND play report", text }); return; } catch (e) { if (e && e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(text); done("COPIED!"); }
  catch { window.prompt("Copy your play report:", text); }
}
document.getElementById("end-report-btn")?.addEventListener("click", sendReport);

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
  const safe = safeInsets();
  const root = document.documentElement.style;
  // Sideways (touch): a bar on each side holds the thumb buttons, so they never cover the game; the
  // bars include the notch inset. Upright (touch): HUD on top, game, then a button panel below.
  const upright = IS_TOUCH && vh >= vw;
  if (upright) hudEl.style.width = vw + "px";
  const hudH = upright && !hudEl.classList.contains("hidden") ? hudEl.offsetHeight : 0;
  const L = layoutFor(vw, vh, safe, hudH, IS_TOUCH);
  const { cw, ch, iw, top } = L;
  document.body.classList.toggle("tc-side", L.side);
  document.body.classList.toggle("tc-portrait", upright);
  root.setProperty("--gutter", L.gutter + "px");
  root.setProperty("--inset", Math.max(safe.l, safe.r) + "px");
  if (upright) root.setProperty("--ctl-h", L.panel + "px");
  if (cv.width !== iw) cv.width = iw;
  cv.style.width = cw + "px";
  cv.style.height = ch + "px";
  // A phone held upright (or any tiny window) leaves the canvas ~200px tall: the menu, verdict and
  // end screens would be cut off. Then they cover the whole screen and scroll instead.
  const small = ch < 400 || upright;
  document.body.classList.toggle("small-screen", small);
  for (const el of [menuEl, hudEl, endEl, verdictEl]) {
    const full = small && el !== hudEl;
    el.style.width = (full ? vw : cw) + "px";
    el.style.height = el === hudEl ? "auto" : (full ? vh : ch) + "px";
    el.style.left = full ? "0px" : `calc(50% - ${cw / 2}px)`;
    el.style.top = full ? "0px" : `calc(50% - ${ch / 2}px)`;
  }
  if (upright) {
    hudEl.style.top = safe.t + "px";      // HUD in its own strip above the game
    cv.style.marginTop = top + "px";
  } else {
    cv.style.marginTop = "";
  }
  // Upright: restart + sound go in the middle of the controller panel; otherwise back where they were.
  const mid = document.getElementById("tc-mid"), rs = document.getElementById("tc-restart");
  const mute = document.getElementById("btn-mute");
  if (mid && rs && mute) {
    if (upright) { if (rs.parentNode !== mid) mid.append(rs, mute); }
    else if (rs.parentNode === mid) {
      document.querySelector(".tc-actions").prepend(rs);
      document.getElementById("topbar").prepend(mute);
    }
  }
  // the zoomed view replaces the old "rotate your phone" nag
  const rot = document.getElementById("rotate-hint");
  if (rot) rot.classList.remove("show");
}
// Where the game goes on a screen of any shape (phones, Flip, Fold, tablets, desktop).
// The world is a fixed 16:9 room, so on a screen of another shape the game zooms in instead of
// leaving empty bars: the view follows the player and always shows at least ZOOM_MIN of the
// room's width (40% upright, 60% sideways), so the traps ahead stay in sight.
// Returns the canvas size on screen (cw x ch), the world width it shows (iw), the space above it
// (top, upright only) and the height of the button panel (panel, upright only).
const ZOOM_MIN_UPRIGHT = 0.4, ZOOM_MIN_SIDE = 0.6;
function layoutFor(vw, vh, safe, hudH, touch) {
  const side = touch && vw > vh, upright = touch && vh >= vw;
  const pad = touch ? 0 : 36;
  const inset = Math.max(safe.l, safe.r);
  const gutter = side ? Math.round(Math.max(Math.min(150, Math.max(118, vw * 0.14)), inset + 118)) : 0;
  const zoomTo = (boxW, boxH, min) => {
    const frac = clamp((boxW / boxH) / (W / H), min, 1);
    return Math.round((W * frac) / PX) * PX;
  };
  if (upright) {
    // HUD strip on top, a button panel at the bottom, the game fills the height in between.
    const ctl = Math.round(clamp(vh * 0.25, 170, 240)) + safe.b;
    const top = safe.t + Math.max(hudH, 44);
    const iw = zoomTo(vw, vh - top - ctl - 6, ZOOM_MIN_UPRIGHT);
    const ch = Math.round((vw * H) / iw);
    // any height left over goes to the button panel, not to empty bands around the game
    return { side, upright, gutter, iw, cw: vw, ch, top, panel: Math.max(ctl, vh - top - ch) };
  }
  const boxW = vw - pad - gutter * 2, boxH = vh - pad;
  if (side && boxW / boxH < W / H) {
    // Sideways on a squarer screen (Fold, tablets): fill the height and zoom, no bars above and below.
    const iw = zoomTo(boxW, boxH, ZOOM_MIN_SIDE);
    let cw = Math.round(boxW), ch = Math.round((cw * H) / iw);
    if (ch > boxH) { ch = Math.round(boxH); cw = Math.round((ch * iw) / H); }
    return { side, upright, gutter, iw, cw, ch, top: 0, panel: 0 };
  }
  const scale = Math.min(boxW / W, boxH / H);
  return { side, upright, gutter, iw: W, cw: Math.round(W * scale), ch: Math.round(H * scale), top: 0, panel: 0 };
}

// env(safe-area-inset-*) read through a probe element (0 on phones without a notch)
let safeProbe = null;
function safeInsets() {
  if (!safeProbe) {
    safeProbe = document.createElement("div");
    safeProbe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.appendChild(safeProbe);
  }
  const s = getComputedStyle(safeProbe);
  return { t: parseFloat(s.paddingTop) || 0, r: parseFloat(s.paddingRight) || 0, b: parseFloat(s.paddingBottom) || 0, l: parseFloat(s.paddingLeft) || 0 };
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
