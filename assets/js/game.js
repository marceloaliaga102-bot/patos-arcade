import { CONFIG } from "./config.js";
import { getSession, requireSession, getBest, setBest } from "./auth.js";
import { logVisit, saveScore, fetchTopScores } from "./db.js";
import { backendLabel } from "./supabase.js";

const W = 960;
const H = 540;

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d", { alpha: false });
const stage = document.getElementById("stage");

const els = {
  score: document.getElementById("hud-score"),
  time: document.getElementById("hud-time"),
  combo: document.getElementById("hud-combo"),
  shells: [...document.querySelectorAll("#hud-shells .pellet")],
  start: document.getElementById("overlay-start"),
  end: document.getElementById("overlay-end"),
  btnStart: document.getElementById("btn-start"),
  btnAgain: document.getElementById("btn-again"),
  resScore: document.getElementById("res-score"),
  resHits: document.getElementById("res-hits"),
  resAcc: document.getElementById("res-acc"),
  resNote: document.getElementById("res-note"),
  record: document.getElementById("record-badge"),
  rank: document.getElementById("rank-list"),
  playerName: document.getElementById("player-name"),
  playerKind: document.getElementById("player-kind"),
  playerAvatar: document.getElementById("player-avatar"),
  playerBest: document.getElementById("player-best"),
  backendPill: document.getElementById("backend-pill"),
  soundBtn: document.getElementById("sound-btn"),
};

const session = requireSession();

/* --------------------------------------------------------------------------
   Estado
   -------------------------------------------------------------------------- */

const S = {
  phase: "idle", // idle | playing | over
  tLeft: CONFIG.ROUND_SECONDS,
  elapsed: 0,
  level: 1,
  score: 0,
  hits: 0,
  shots: 0,
  combo: 0,
  bestCombo: 0,
  ammo: CONFIG.MAX_AMMO,
  reloadT: 0,
  spawnT: 1,
  ducks: [],
  particles: [],
  popups: [],
  clouds: [],
  shake: 0,
  flash: 0,
  pointer: { x: W / 2, y: H / 2 },
  saved: false,
};

const hudCache = { score: -1, time: -1, combo: -1, ammo: -1 };

/* --------------------------------------------------------------------------
   Audio (WebAudio, sin archivos)
   -------------------------------------------------------------------------- */

let audioCtx = null;
let soundOn = localStorage.getItem("patos.sound") !== "off";

function ac() {
  if (!audioCtx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}

function noiseBurst({ dur = 0.14, gain = 0.45, from = 2400, to = 320 }) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buffer = c.createBuffer(1, len, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
  }
  const src = c.createBufferSource();
  src.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(from, t);
  filter.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  src.connect(filter).connect(g).connect(c.destination);
  src.start(t);
}

function tone({ type = "sine", from = 440, to = 220, dur = 0.12, gain = 0.2, delay = 0 }) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + delay;
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(c.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

const sfx = {
  shot() {
    if (!soundOn) return;
    noiseBurst({ dur: 0.16, gain: 0.4, from: 2600, to: 280 });
    tone({ type: "sine", from: 130, to: 42, dur: 0.11, gain: 0.32 });
  },
  hit() {
    if (!soundOn) return;
    tone({ type: "sawtooth", from: 700, to: 300, dur: 0.1, gain: 0.11 });
    tone({ type: "sawtooth", from: 520, to: 240, dur: 0.12, gain: 0.09, delay: 0.06 });
  },
  golden() {
    if (!soundOn) return;
    tone({ type: "triangle", from: 880, to: 1320, dur: 0.1, gain: 0.12 });
    tone({ type: "triangle", from: 1320, to: 1760, dur: 0.12, gain: 0.1, delay: 0.08 });
  },
  empty() {
    if (!soundOn) return;
    tone({ type: "square", from: 190, to: 120, dur: 0.04, gain: 0.06 });
  },
  end() {
    if (!soundOn) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone({ type: "triangle", from: f, to: f, dur: 0.22, gain: 0.1, delay: i * 0.1 });
    });
  },
};

/* --------------------------------------------------------------------------
   Escenario
   -------------------------------------------------------------------------- */

function makeClouds() {
  const list = [];
  for (let i = 0; i < 7; i++) {
    list.push({
      x: Math.random() * W,
      y: 40 + Math.random() * 190,
      s: 0.55 + Math.random() * 0.9,
      v: 5 + Math.random() * 11,
      a: 0.35 + Math.random() * 0.45,
    });
  }
  return list;
}

const reeds = Array.from({ length: 30 }, (_, i) => ({
  x: i * 33 + ((i * 17) % 19),
  h: 26 + ((i * 53) % 46),
  w: 2.4 + (i % 3) * 0.9,
  ph: i * 0.63,
}));

function fitCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 4) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.width * (H / W) * dpr);
}

/* --------------------------------------------------------------------------
   Entidades
   -------------------------------------------------------------------------- */

function spawnDuck() {
  const flying = S.ducks.filter((d) => d.state === "fly").length;
  if (flying >= 3) return;

  const fromLeft = Math.random() < 0.5;
  const golden = Math.random() < 0.16;
  const speed = (118 + S.level * 17 + Math.random() * 46) * (golden ? 1.22 : 1);
  const baseY = 88 + Math.random() * 236;

  S.ducks.push({
    x: fromLeft ? -80 : W + 80,
    y: baseY,
    baseY,
    vx: fromLeft ? speed : -speed,
    dir: fromLeft ? 1 : -1,
    bob: 18 + Math.random() * 30,
    bobSpeed: 1.3 + Math.random() * 1.2,
    phase: Math.random() * Math.PI * 2,
    wingT: Math.random() * 6,
    t: 0,
    state: "fly",
    rot: 0,
    vy: 0,
    golden,
    entered: false,
  });
}

function spawnFeathers(x, y, golden) {
  for (let i = 0; i < 9; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 60 + Math.random() * 150;
    S.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 8,
      life: 0.7 + Math.random() * 0.6,
      max: 1.3,
      size: 3 + Math.random() * 4,
      color: golden ? "#ffd45e" : Math.random() < 0.5 ? "#243349" : "#f4ecdd",
    });
  }
}

function spawnPopup(x, y, text, color) {
  S.popups.push({ x, y, text, color, life: 1.1, max: 1.1 });
}

/* --------------------------------------------------------------------------
   Ciclo de ronda
   -------------------------------------------------------------------------- */

function startRound() {
  S.phase = "playing";
  S.tLeft = CONFIG.ROUND_SECONDS;
  S.elapsed = 0;
  S.level = 1;
  S.score = 0;
  S.hits = 0;
  S.shots = 0;
  S.combo = 0;
  S.bestCombo = 0;
  S.ammo = CONFIG.MAX_AMMO;
  S.reloadT = 0;
  S.spawnT = 0.6;
  S.ducks = [];
  S.particles = [];
  S.popups = [];
  S.shake = 0;
  S.flash = 0;
  S.saved = false;

  els.start.hidden = true;
  els.end.hidden = true;
  hudCache.score = -1;
  syncHud(true);
  ac();
}

function endRound() {
  S.phase = "over";
  S.ducks = [];

  const accuracy = S.shots ? Math.round((S.hits / S.shots) * 100) : 0;
  const previousBest = getBest();
  const isRecord = S.score > previousBest && S.score > 0;
  setBest(S.score);

  els.resScore.textContent = String(S.score);
  els.resHits.textContent = String(S.hits);
  els.resAcc.textContent = `${accuracy}%`;
  els.record.hidden = !isRecord;
  els.resNote.textContent =
    S.score === 0
      ? "Ni un pato. La próxima sale mejor."
      : isRecord
        ? `Superaste tu marca anterior de ${previousBest} puntos.`
        : `Tu mejor marca en este navegador es ${getBest()} puntos.`;
  els.end.hidden = false;

  sfx.end();
  updateBestLabel();
  persistScore(accuracy).finally(refreshLeaderboard);
}

async function persistScore(accuracy) {
  if (S.saved || S.score <= 0) return;
  S.saved = true;
  try {
    await saveScore({
      nickname: session.nickname,
      score: S.score,
      hits: S.hits,
      shots: S.shots,
      accuracy,
      level: S.level,
      userId: session.userId,
      isGuest: session.kind === "guest",
    });
  } catch (err) {
    console.warn("[patos] no se guardó el puntaje:", err);
  }
}

/* --------------------------------------------------------------------------
   Disparo
   -------------------------------------------------------------------------- */

function comboMultiplier() {
  return Math.min(5, 1 + Math.floor(S.combo / 3));
}

function shoot() {
  if (S.phase !== "playing") return;

  if (S.ammo <= 0) {
    sfx.empty();
    return;
  }

  S.ammo -= 1;
  S.shots += 1;
  S.flash = 0.1;
  S.shake = 4.5;
  sfx.shot();

  let target = null;
  let bestDist = Infinity;

  for (const duck of S.ducks) {
    if (duck.state !== "fly") continue;
    const dx = (S.pointer.x - duck.x) / 46;
    const dy = (S.pointer.y - (duck.y - 8)) / 36;
    if (dx * dx + dy * dy > 1) continue;
    const dist = Math.hypot(S.pointer.x - duck.x, S.pointer.y - duck.y);
    if (dist < bestDist) {
      bestDist = dist;
      target = duck;
    }
  }

  if (target) {
    target.state = "fall";
    target.vy = -150;
    target.rot = 0;
    target.vx *= 0.4;

    S.combo += 1;
    S.bestCombo = Math.max(S.bestCombo, S.combo);
    const points = (target.golden ? 300 : 100) * comboMultiplier();
    S.score += points;
    S.hits += 1;

    spawnPopup(target.x, target.y - 26, `+${points}`, target.golden ? "#ffd45e" : "#1f8f63");
    spawnFeathers(target.x, target.y, target.golden);
    target.golden ? sfx.golden() : sfx.hit();
  } else {
    S.combo = 0;
  }

  if (S.ammo === 0) S.reloadT = 0.62;
  syncHud();
}

/* --------------------------------------------------------------------------
   Actualización
   -------------------------------------------------------------------------- */

function update(dt) {
  for (const cloud of S.clouds) {
    cloud.x += cloud.v * dt;
    if (cloud.x - 90 * cloud.s > W) cloud.x = -110 * cloud.s;
  }

  S.shake = Math.max(0, S.shake - dt * 40);
  S.flash = Math.max(0, S.flash - dt);

  for (let i = S.particles.length - 1; i >= 0; i--) {
    const p = S.particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      S.particles.splice(i, 1);
      continue;
    }
    p.vy += 240 * dt;
    p.vx *= 0.985;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
  }

  for (let i = S.popups.length - 1; i >= 0; i--) {
    const p = S.popups[i];
    p.life -= dt;
    p.y -= 34 * dt;
    if (p.life <= 0) S.popups.splice(i, 1);
  }

  if (S.phase !== "playing") {
    for (const duck of S.ducks) duck.wingT += dt;
    return;
  }

  S.tLeft -= dt;
  S.elapsed += dt;
  S.level = 1 + Math.floor(S.elapsed / 15);

  if (S.tLeft <= 0) {
    S.tLeft = 0;
    syncHud(true);
    endRound();
    return;
  }

  if (S.ammo === 0) {
    S.reloadT -= dt;
    if (S.reloadT <= 0) {
      S.ammo = CONFIG.MAX_AMMO;
      syncHud();
    }
  }

  S.spawnT -= dt;
  if (S.spawnT <= 0) {
    spawnDuck();
    if (S.level >= 3 && Math.random() < 0.28) spawnDuck();
    const base = Math.max(0.72, 1.6 - (S.level - 1) * 0.12);
    S.spawnT = base + Math.random() * 0.5;
  }

  for (let i = S.ducks.length - 1; i >= 0; i--) {
    const duck = S.ducks[i];
    duck.wingT += dt;

    if (duck.state === "fly") {
      duck.t += dt;
      duck.x += duck.vx * dt;
      duck.y = duck.baseY + Math.sin(duck.t * duck.bobSpeed + duck.phase) * duck.bob;
      duck.dir = duck.vx >= 0 ? 1 : -1;

      if (duck.x > -20 && duck.x < W + 20) duck.entered = true;

      if (duck.x < -110 || duck.x > W + 110) {
        if (duck.entered) {
          S.combo = 0;
          spawnPopup(duck.x < 0 ? 40 : W - 40, duck.baseY, "se escapó", "#ff8f6b");
          syncHud();
        }
        S.ducks.splice(i, 1);
      }
    } else if (duck.state === "fall") {
      duck.vy += 1100 * dt;
      duck.y += duck.vy * dt;
      duck.x += duck.vx * dt;
      duck.rot += 5.2 * dt * duck.dir;
      if (duck.y > H + 100) S.ducks.splice(i, 1);
    }
  }

  syncHud();
}

/* --------------------------------------------------------------------------
   Dibujo
   -------------------------------------------------------------------------- */

function drawCloud(x, y, s, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.ellipse(x, y, 46 * s, 22 * s, 0, 0, Math.PI * 2);
  ctx.ellipse(x + 34 * s, y + 5 * s, 30 * s, 16 * s, 0, 0, Math.PI * 2);
  ctx.ellipse(x - 36 * s, y + 7 * s, 26 * s, 14 * s, 0, 0, Math.PI * 2);
  ctx.ellipse(x + 6 * s, y - 14 * s, 26 * s, 17 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawDuck(duck) {
  const navy = duck.golden ? "#9a6a05" : "#26374f";
  const navyDark = duck.golden ? "#7a5203" : "#192638";
  const belly = duck.golden ? "#ffe6a1" : "#f5eddd";
  const beak = duck.golden ? "#e8590c" : "#f59f1b";
  const flap = Math.sin(duck.wingT * 15);

  ctx.save();
  ctx.translate(duck.x, duck.y);
  ctx.rotate(duck.rot);
  ctx.scale(duck.dir, 1);

  // sombra suave
  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = "#0b1118";
  ctx.beginPath();
  ctx.ellipse(4, 26, 30, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // cola
  ctx.fillStyle = navy;
  ctx.beginPath();
  ctx.moveTo(-20, -5);
  ctx.lineTo(-41, -16);
  ctx.lineTo(-33, 1);
  ctx.closePath();
  ctx.fill();

  // cuerpo
  ctx.beginPath();
  ctx.ellipse(0, 0, 30, 19, 0, 0, Math.PI * 2);
  ctx.fillStyle = navy;
  ctx.fill();

  // pecho
  ctx.beginPath();
  ctx.ellipse(5, 7, 21, 10, 0, 0, Math.PI * 2);
  ctx.fillStyle = belly;
  ctx.fill();

  // ala
  ctx.save();
  ctx.translate(-2, -6);
  ctx.rotate(flap * 0.5);
  ctx.beginPath();
  ctx.ellipse(0, -flap * 5, 19, 9, -0.14, 0, Math.PI * 2);
  ctx.fillStyle = navyDark;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-10, -flap * 5, 7, 4.6, -0.14, 0, Math.PI * 2);
  ctx.fillStyle = belly;
  ctx.globalAlpha = 0.45;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();

  // cuello
  ctx.beginPath();
  ctx.ellipse(17, -12, 11, 12, 0.28, 0, Math.PI * 2);
  ctx.fillStyle = navy;
  ctx.fill();

  // anillo blanco
  ctx.strokeStyle = belly;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(15, -7, 8, -0.5, 0.9);
  ctx.stroke();

  // cabeza
  ctx.beginPath();
  ctx.arc(25, -20, 11, 0, Math.PI * 2);
  ctx.fillStyle = navy;
  ctx.fill();

  // pico
  ctx.beginPath();
  ctx.moveTo(32, -23);
  ctx.lineTo(47, -18.5);
  ctx.lineTo(32, -14);
  ctx.closePath();
  ctx.fillStyle = beak;
  ctx.fill();

  // ojo
  ctx.beginPath();
  ctx.arc(28, -23, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(29.2, -23, 1.9, 0, Math.PI * 2);
  ctx.fillStyle = "#0b1118";
  ctx.fill();

  // destello dorado
  if (duck.golden) {
    ctx.globalAlpha = 0.55 + Math.sin(duck.t * 6) * 0.25;
    ctx.strokeStyle = "#fff2b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(6, -30);
    ctx.lineTo(6, -22);
    ctx.moveTo(2, -26);
    ctx.lineTo(10, -26);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

function drawReeds(time) {
  ctx.save();
  ctx.lineCap = "round";
  for (const reed of reeds) {
    const sway = Math.sin(time * 1.4 + reed.ph) * 7;
    const tipX = reed.x + sway;
    const tipY = H - reed.h;
    ctx.strokeStyle = "#2c6b46";
    ctx.lineWidth = reed.w;
    ctx.beginPath();
    ctx.moveTo(reed.x, H + 6);
    ctx.quadraticCurveTo(reed.x + sway * 0.4, H - reed.h * 0.5, tipX, tipY);
    ctx.stroke();

    ctx.fillStyle = "#3b8455";
    ctx.beginPath();
    ctx.ellipse(tipX, tipY + 4, reed.w * 1.5, 8, 0.2 + sway * 0.01, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawCrosshair(x, y) {
  const locked = S.ammo <= 0;
  const draw = (color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.moveTo(x - 24, y);
    ctx.lineTo(x - 9, y);
    ctx.moveTo(x + 9, y);
    ctx.lineTo(x + 24, y);
    ctx.moveTo(x, y - 24);
    ctx.lineTo(x, y - 9);
    ctx.moveTo(x, y + 9);
    ctx.lineTo(x, y + 24);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 1.6, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };

  draw("rgba(255,255,255,0.92)", 4.5);
  draw(locked ? "#ff5b36" : "#0b1118", 2);
}

function draw(time) {
  const scaleX = canvas.width / W;
  const scaleY = canvas.height / H;
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

  if (S.shake > 0.1) {
    ctx.translate((Math.random() - 0.5) * S.shake, (Math.random() - 0.5) * S.shake);
  }

  // cielo
  const sky = ctx.createLinearGradient(0, -20, 0, H);
  sky.addColorStop(0, "#79c6ec");
  sky.addColorStop(0.5, "#b6e2f5");
  sky.addColorStop(1, "#e8f6ee");
  ctx.fillStyle = sky;
  ctx.fillRect(-30, -30, W + 60, H + 60);

  // sol
  const sun = ctx.createRadialGradient(792, 92, 8, 792, 92, 160);
  sun.addColorStop(0, "rgba(255,252,225,0.95)");
  sun.addColorStop(0.22, "rgba(255,238,176,0.75)");
  sun.addColorStop(1, "rgba(255,238,176,0)");
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(792, 92, 160, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff8d6";
  ctx.beginPath();
  ctx.arc(792, 92, 32, 0, Math.PI * 2);
  ctx.fill();

  for (const cloud of S.clouds) drawCloud(cloud.x, cloud.y, cloud.s, cloud.a);

  // colinas lejanas
  ctx.fillStyle = "#a9d3b6";
  ctx.beginPath();
  ctx.moveTo(-20, 410);
  ctx.bezierCurveTo(140, 330, 300, 386, 440, 366);
  ctx.bezierCurveTo(620, 340, 740, 398, 980, 348);
  ctx.lineTo(980, 560);
  ctx.lineTo(-20, 560);
  ctx.closePath();
  ctx.fill();

  // colinas cercanas
  ctx.fillStyle = "#79b489";
  ctx.beginPath();
  ctx.moveTo(-20, 452);
  ctx.bezierCurveTo(180, 402, 340, 452, 520, 430);
  ctx.bezierCurveTo(700, 408, 820, 452, 980, 424);
  ctx.lineTo(980, 560);
  ctx.lineTo(-20, 560);
  ctx.closePath();
  ctx.fill();

  // pasto
  const grass = ctx.createLinearGradient(0, 440, 0, H);
  grass.addColorStop(0, "#4d9a61");
  grass.addColorStop(1, "#27603c");
  ctx.fillStyle = grass;
  ctx.fillRect(-20, 466, W + 40, H - 446);

  drawReeds(time);

  for (const duck of S.ducks) drawDuck(duck);

  // plumas
  for (const p of S.particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.max));
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // textos flotantes
  ctx.textAlign = "center";
  for (const p of S.popups) {
    const alpha = Math.max(0, p.life / p.max);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = "700 22px 'Space Grotesk', system-ui, sans-serif";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(10,16,22,0.55)";
    ctx.strokeText(p.text, p.x, p.y);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, p.y);
    ctx.restore();
  }

  if (S.flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${Math.min(0.55, S.flash * 4)})`;
    ctx.fillRect(-30, -30, W + 60, H + 60);
  }

  if (S.phase === "playing") drawCrosshair(S.pointer.x, S.pointer.y);
}

/* --------------------------------------------------------------------------
   HUD
   -------------------------------------------------------------------------- */

function syncHud(force = false) {
  if (force || hudCache.score !== S.score) {
    hudCache.score = S.score;
    els.score.textContent = String(S.score);
  }
  const seconds = Math.ceil(S.tLeft);
  if (force || hudCache.time !== seconds) {
    hudCache.time = seconds;
    els.time.textContent = String(seconds);
    els.time.classList.toggle("is-low", seconds <= 10);
  }
  const mult = comboMultiplier();
  if (force || hudCache.combo !== mult) {
    hudCache.combo = mult;
    els.combo.textContent = `x${mult}`;
  }
  if (force || hudCache.ammo !== S.ammo) {
    hudCache.ammo = S.ammo;
    els.shells.forEach((shell, i) => {
      shell.classList.toggle("spent", i >= S.ammo);
    });
  }
}

/* --------------------------------------------------------------------------
   Bucle
   -------------------------------------------------------------------------- */

let lastTs = 0;

function frame(ts) {
  const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
  lastTs = ts;
  update(dt);
  draw(ts / 1000);
  requestAnimationFrame(frame);
}

/* --------------------------------------------------------------------------
   Interacción
   -------------------------------------------------------------------------- */

function toLogical(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * W,
    y: ((event.clientY - rect.top) / rect.height) * H,
  };
}

stage.addEventListener("pointermove", (event) => {
  S.pointer = toLogical(event);
});

stage.addEventListener("pointerdown", (event) => {
  if (event.target.closest("button, a")) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  S.pointer = toLogical(event);
  shoot();
});

window.addEventListener("keydown", (event) => {
  if (event.code === "Space") {
    event.preventDefault();
    if (S.phase === "playing") shoot();
  }
});

els.btnStart.addEventListener("click", startRound);
els.btnAgain.addEventListener("click", startRound);

document.addEventListener("visibilitychange", () => {
  lastTs = 0;
});

window.addEventListener("resize", fitCanvas);
if ("ResizeObserver" in window) new ResizeObserver(fitCanvas).observe(canvas);

/* --------------------------------------------------------------------------
   Ranking
   -------------------------------------------------------------------------- */

function renderRank(rows) {
  if (!rows.length) {
    els.rank.innerHTML = '<li class="tiny" style="padding:10px 6px;line-height:1.5">Todavía no hay puntajes guardados. La primera ronda puede ser tuya.</li>';
    return;
  }
  els.rank.innerHTML = rows
    .map((row, index) => {
      const me = session && row.nickname === session.nickname ? " is-me" : "";
      const name = String(row.nickname || "Anónimo").slice(0, 18);
      return `<li class="rank-row${me}">
        <span class="rank-pos">${index + 1}</span>
        <span class="rank-name">${escapeHtml(name)}</span>
        <span class="rank-score">${Number(row.score) || 0}</span>
      </li>`;
    })
    .join("");
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

async function refreshLeaderboard() {
  try {
    const rows = await fetchTopScores(CONFIG.LEADERBOARD_SIZE);
    renderRank(rows);
  } catch (err) {
    els.rank.innerHTML = '<li class="tiny" style="padding:10px 6px">No se pudo cargar el ranking.</li>';
    console.warn(err);
  }
}

/* --------------------------------------------------------------------------
   Arranque
   -------------------------------------------------------------------------- */

function updateBestLabel() {
  els.playerBest.textContent = String(getBest());
}

function paintSoundIcon() {
  els.soundBtn.innerHTML = soundOn
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 8.5a5 5 0 0 1 0 7"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l4 6M21 9l-4 6"/></svg>';
  els.soundBtn.setAttribute("aria-pressed", String(soundOn));
}

els.soundBtn.addEventListener("click", () => {
  soundOn = !soundOn;
  localStorage.setItem("patos.sound", soundOn ? "on" : "off");
  paintSoundIcon();
  if (soundOn) sfx.empty();
});

async function init() {
  if (!session) return;

  S.clouds = makeClouds();
  fitCanvas();
  paintSoundIcon();
  syncHud(true);

  els.playerName.textContent = session.nickname;
  els.playerAvatar.textContent = session.nickname.slice(0, 1).toUpperCase();
  els.playerKind.textContent = session.kind === "guest" ? "Invitado" : session.email || "Cuenta";
  updateBestLabel();

  const label = await backendLabel();
  els.backendPill.textContent = label === "online" ? "Conectado" : "Modo local";
  els.backendPill.classList.toggle("is-online", label === "online");
  els.backendPill.classList.toggle("is-local", label !== "online");

  await logVisit(session);
  refreshLeaderboard();

  requestAnimationFrame(frame);
}

init();
