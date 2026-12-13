'use strict';
/* Moonlit Creel — an original dusk-fishing game.
   Cast from the dock, watch the bobber, strike on the bite, then play the
   fish in against the tension meter. Fill the creel, sell the day's catch
   at the lantern stall, and spend the coins on a better rod, bait and lamp
   before the moon climbs too high and the day ends.
   Keyboard and mouse both play the whole game. No network, no assets:
   every pixel is drawn on this canvas and every sound is synthesized. */

const W = 1280, H = 800;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

function fitCanvas() {
  const s = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = Math.floor(W * s) + 'px';
  canvas.style.height = Math.floor(H * s) + 'px';
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

/* ---------- deterministic rng (seeded for ?shot= states) ---------- */
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') ? parseInt(params.get('shot'), 10) : 0;
let seed = SHOT ? 1234567 + SHOT * 99991 : (Date.now() % 2147483647);
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function rr(a, b) { return a + rnd() * (b - a); }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------- fish ---------- */
const SPECIES = [
  { name: 'Moon Minnow',   rarity: 'Common',    wMin: 0.1, wMax: 0.4,  price: 6,   strength: 0.5, body: '#b8c7d9', fin: '#7e97b5', belly: '#eef3f8', spots: '#8fa8c4' },
  { name: 'Silver Dace',   rarity: 'Common',    wMin: 0.3, wMax: 0.9,  price: 9,   strength: 0.7, body: '#cfd8dc', fin: '#90a4ae', belly: '#ffffff', spots: '#a7bcc7' },
  { name: 'Ember Perch',   rarity: 'Uncommon',  wMin: 0.5, wMax: 1.6,  price: 16,  strength: 1.0, body: '#e08a3c', fin: '#b35a1e', belly: '#f7d9a8', spots: '#8a4416' },
  { name: 'Velvet Trout',  rarity: 'Uncommon',  wMin: 0.8, wMax: 2.8,  price: 24,  strength: 1.3, body: '#7a9e7e', fin: '#4c6b52', belly: '#e9e2c8', spots: '#d98e6a' },
  { name: 'Glass Eel',     rarity: 'Rare',      wMin: 0.4, wMax: 1.4,  price: 42,  strength: 1.5, body: '#a8d8d0', fin: '#5fa8a0', belly: '#e6fbf6', spots: '#ffffff' },
  { name: 'Old Whisker',   rarity: 'Rare',      wMin: 2.0, wMax: 6.5,  price: 38,  strength: 2.0, body: '#5d6d7e', fin: '#3d4a5a', belly: '#c9d2da', spots: '#46586a' },
  { name: 'Lantern Koi',   rarity: 'Very rare', wMin: 1.0, wMax: 3.2,  price: 85,  strength: 1.6, body: '#f2f0e6', fin: '#e4572e', belly: '#ffffff', spots: '#e4572e' },
  { name: 'Star Pike',     rarity: 'Legendary', wMin: 3.0, wMax: 9.0,  price: 160, strength: 2.6, body: '#3f5f8a', fin: '#27405f', belly: '#dbe7f5', spots: '#ffe9a3' },
];
function rollFish(zone) { // zone 0 near .. 1 far/deep
  const baitBonus = G.bait * 0.05;
  const roll = rnd() + zone * 0.34 + baitBonus;
  let idx;
  if (roll > 1.42) idx = 7; else if (roll > 1.30) idx = 6; else if (roll > 1.16) idx = pick([4, 5]);
  else if (roll > 0.92) idx = pick([2, 3]); else if (roll > 0.45) idx = pick([1, 2]); else idx = pick([0, 1]);
  const sp = SPECIES[idx];
  const weight = +(sp.wMin + Math.pow(rnd(), 1.4) * (sp.wMax - sp.wMin)).toFixed(2);
  const value = Math.max(2, Math.round(sp.price * (0.55 + weight / sp.wMax)));
  return { sp, weight, value };
}

/* ---------- game state ---------- */
const DAY_LEN = 240;
const G = {};
function resetDay() {
  G.state = 'title';          // title aim charge fly wait bite reel caught log shop end
  G.prevState = 'aim';
  G.time = 0;                 // seconds into the day
  G.angle = 38;               // degrees
  G.power = 0;
  G.chargeDir = 1;
  G.bob = { x: 0, y: 0, vx: 0, vy: 0, tx: 0 };
  G.waitT = 0; G.biteT = 0; G.nibbleT = 0;
  G.fish = null;              // hooked fish {sp,weight,value}
  G.dist = 0; G.distMax = 1; G.tension = 0; G.runT = 0; G.fishX = 0; G.fishY = 0; G.fishDir = 1;
  G.creel = [];               // caught fish, unsold
  G.log = [];                 // every catch today
  G.coins = 12;
  G.earned = 0;               // coins earned by selling today
  G.rod = 0; G.bait = 0; G.lamp = 0;
  G.msg = ''; G.msgT = 0;
  G.particles = [];
  G.ripples = [];
  G.paused = false; G.muted = false;
  G.best = null;
  G.soldCount = 0;
}
resetDay();

const ROD_NAMES = ['Willow switch', 'Split-cane rod', 'Carbon moonrod'];
const ROD_COST = [0, 60, 150];
const BAIT_NAMES = ['Bread crumbs', 'Glow worms', 'Starlight paste'];
const BAIT_COST = [0, 45, 120];
const LAMP_NAMES = ['Tin lantern', 'Brass lantern', 'Moon-glass lamp'];
const LAMP_COST = [0, 50, 130];

const DOCK_Y = 548, WATER_Y = 560;
const ANGLER = { x: 238, y: DOCK_Y };
function rodTip(bend) {
  const a = (-52 + (G.state === 'aim' || G.state === 'charge' ? -(G.angle - 38) * 0.55 : 0)) * Math.PI / 180;
  const len = 168;
  const bx = ANGLER.x + 26, by = ANGLER.y - 118;
  return { x: bx + Math.cos(a) * len, y: by + Math.sin(a) * len + (bend || 0), bx, by, a };
}
function creelValue() { return G.creel.reduce((s, f) => s + f.value, 0); }
function dayWorth() { return G.earned + creelValue(); }
function score() { return dayWorth() + G.log.length * 5 + G.lamp * 25; }
function say(msg, t) { G.msg = msg; G.msgT = t || 2.6; }

/* ---------- sound (synthesized, optional) ---------- */
let AC = null;
function audio() {
  if (G.muted) return null;
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    return AC;
  } catch (e) { return null; }
}
function tone(f, dur, type, vol, slide) {
  const ac = audio(); if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type || 'sine'; o.frequency.value = f;
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, ac.currentTime + dur);
  g.gain.setValueAtTime(vol || 0.08, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
}
function splashSound(big) {
  const ac = audio(); if (!ac) return;
  const n = ac.sampleRate * (big ? 0.35 : 0.18);
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = big ? 900 : 1400;
  const g = ac.createGain(); g.gain.value = big ? 0.22 : 0.12;
  src.connect(f).connect(g).connect(ac.destination); src.start();
}
const sfx = {
  cast() { tone(500, 0.25, 'sine', 0.05, 1100); },
  plop() { splashSound(false); tone(320, 0.12, 'sine', 0.06, 140); },
  bite() { tone(880, 0.1, 'square', 0.05); setTimeout(() => tone(1174, 0.14, 'square', 0.05), 90); },
  hook() { tone(660, 0.12, 'triangle', 0.09, 990); splashSound(true); },
  snap() { tone(1400, 0.08, 'sawtooth', 0.07, 300); },
  catch() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'triangle', 0.08), i * 110)); },
  coin() { tone(1318, 0.09, 'square', 0.05); setTimeout(() => tone(1760, 0.16, 'square', 0.05), 70); },
  buy() { tone(784, 0.12, 'triangle', 0.08); setTimeout(() => tone(1046, 0.18, 'triangle', 0.08), 90); },
  denied() { tone(196, 0.18, 'square', 0.05); },
};

/* ---------- particles & ripples ---------- */
function splash(x, y, n, spread) {
  for (let i = 0; i < n; i++) {
    G.particles.push({ x, y, vx: rr(-spread, spread), vy: rr(-190, -40), life: rr(0.35, 0.8), t: 0, r: rr(1.5, 3.6) });
  }
  G.ripples.push({ x, y: WATER_Y + 4, r: 6, t: 0 });
}

/* ---------- actions ---------- */
function startDay() { const keepMuted = G.muted; resetDay(); G.muted = keepMuted; G.state = 'aim'; say('Aim with mouse or ← →, hold SPACE / mouse to charge the cast.', 4); }
function beginCharge() { if (G.state === 'aim') { G.state = 'charge'; G.power = 0; G.chargeDir = 1; } }
function releaseCast() {
  if (G.state !== 'charge') return;
  const tip = rodTip(0);
  const p = 0.25 + (G.power / 100) * 0.75;
  const a = G.angle * Math.PI / 180;
  G.bob.x = tip.x; G.bob.y = tip.y;
  G.bob.vx = Math.cos(a) * 620 * p;
  G.bob.vy = -Math.sin(a) * 620 * p;
  G.state = 'fly';
  sfx.cast();
}
function landBobber() {
  G.bob.y = WATER_Y + 3;
  G.state = 'wait';
  const zone = clamp((G.bob.x - 430) / 760, 0, 1);
  G.zone = zone;
  G.waitT = rr(2.2, 5.5) * (1 - G.bait * 0.18);
  G.nibbleT = rr(0.8, 1.6);
  splash(G.bob.x, WATER_Y, 16, 70);
  sfx.plop();
  say(zone > 0.72 ? 'Far out, in the deep water…' : zone > 0.38 ? 'A good cast. Now we wait.' : 'Close in, among the reeds.', 2.2);
}
function strike() {
  if (G.state === 'bite') {
    G.fish = rollFish(G.zone || 0);
    G.distMax = 14 + G.zone * 26 + G.fish.weight * 2;
    G.dist = G.distMax;
    G.tension = 18; G.runT = rr(0.8, 1.6);
    G.fishX = G.bob.x; G.fishY = WATER_Y + 26; G.fishDir = -1;
    G.state = 'reel';
    splash(G.bob.x, WATER_Y, 26, 110);
    sfx.hook();
    say('Hooked! Hold to reel — ease off when it runs!', 2.6);
  } else if (G.state === 'wait') {
    say('Too soon — you scared it off. Cast again.', 2.2);
    G.state = 'aim'; G.power = 0;
  }
}
function landFish() {
  const f = G.fish;
  G.creel.push(f); G.log.push(f);
  if (!G.best || f.value > G.best.value) G.best = f;
  G.state = 'caught';
  splash(ANGLER.x + 90, WATER_Y, 30, 120);
  sfx.catch();
}
function loseFish(why) {
  G.state = 'aim'; G.power = 0; G.fish = null; G.tension = 0;
  say(why, 2.8);
}
function sellAll() {
  if (!G.creel.length) { say('The creel is empty — nothing to sell yet.', 2.2); sfx.denied(); return; }
  const v = creelValue();
  G.coins += v; G.earned += v; G.soldCount += G.creel.length;
  G.creel = [];
  say('Sold the creel for ' + v + ' coins.', 2.6);
  sfx.coin();
}
function buy(kind) {
  const table = { rod: [G.rod, ROD_COST, ROD_NAMES], bait: [G.bait, BAIT_COST, BAIT_NAMES], lamp: [G.lamp, LAMP_COST, LAMP_NAMES] }[kind];
  const lvl = table[0];
  if (lvl >= 2) { say('Already the finest the stall sells.', 2); return; }
  const cost = table[1][lvl + 1];
  if (G.coins < cost) { say('Not enough coins — sell some fish first.', 2.2); sfx.denied(); return; }
  G.coins -= cost;
  if (kind === 'rod') G.rod++; else if (kind === 'bait') G.bait++; else { G.lamp++; G.time = Math.max(0, G.time - 25); }
  say('Bought the ' + table[2][lvl + 1] + '.', 2.6);
  sfx.buy();
}
function openPanel(which) {
  if (['aim', 'wait', 'title'].includes(G.state)) {
    if (G.state !== 'log' && G.state !== 'shop') G.prevState = G.state === 'title' ? 'aim' : G.state;
    G.state = which;
  }
}
function closePanel() { G.state = G.prevState === 'wait' ? 'wait' : 'aim'; }

/* ---------- input ---------- */
const keys = {};
let mouse = { x: 800, y: 300, down: false };
let buttons = []; // {x,y,w,h,label,fn} rebuilt each frame

function pressAction() { // SPACE / mouse-down, context sensitive
  audio();
  if (G.paused) { G.paused = false; return; }
  switch (G.state) {
    case 'title': startDay(); break;
    case 'aim': beginCharge(); break;
    case 'wait': case 'bite': strike(); break;
    case 'caught': G.state = 'aim'; G.power = 0; G.fish = null; break;
    case 'end': startDay(); break;
  }
}
function releaseAction() { if (G.state === 'charge') releaseCast(); }

window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  audio();
  if (e.code === 'KeyM') { G.muted = !G.muted; say(G.muted ? 'Sound off.' : 'Sound on.', 1.4); return; }
  if (e.code === 'KeyP' && !['title', 'end'].includes(G.state)) { G.paused = !G.paused; return; }
  if (G.state === 'log' || G.state === 'shop') {
    if (e.code === 'Escape' || e.code === 'KeyL' && G.state === 'log' || e.code === 'KeyB' && G.state === 'shop' || e.code === 'Enter') closePanel();
    else if (e.code === 'KeyS') sellAll();
    else if (G.state === 'shop' && e.code === 'Digit1') buy('rod');
    else if (G.state === 'shop' && e.code === 'Digit2') buy('bait');
    else if (G.state === 'shop' && e.code === 'Digit3') buy('lamp');
    else if (e.code === 'KeyB') G.state = 'shop';
    else if (e.code === 'KeyL') G.state = 'log';
    return;
  }
  if (e.code === 'KeyL') { openPanel('log'); return; }
  if (e.code === 'KeyB') { openPanel('shop'); return; }
  if (e.code === 'KeyR' && (G.state === 'end' || G.state === 'title')) { startDay(); return; }
  if (e.code === 'Space' || e.code === 'Enter') pressAction();
});
window.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Space') releaseAction();
});
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
canvas.addEventListener('mousemove', (e) => {
  mouse = Object.assign(mouse, canvasPos(e));
  if (G.state === 'aim' || G.state === 'charge') {
    const dx = mouse.x - ANGLER.x, dy = ANGLER.y - 140 - mouse.y;
    if (dx > 60) G.angle = clamp(Math.atan2(Math.max(dy, -40), dx) * 180 / Math.PI + 18, 14, 66);
  }
});
canvas.addEventListener('mousedown', (e) => {
  const p = canvasPos(e); mouse.down = true; audio();
  for (const b of buttons) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) { b.fn(); return; }
  }
  pressAction();
});
window.addEventListener('mouseup', () => { mouse.down = false; releaseAction(); });
canvas.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.touches[0]; mouse.down = true; Object.assign(mouse, canvasPos(t)); pressAction(); }, { passive: false });
canvas.addEventListener('touchend', (e) => { e.preventDefault(); mouse.down = false; releaseAction(); }, { passive: false });

/* ---------- update ---------- */
let lastT = performance.now();
function update(dt) {
  if (SHOT) return; // frozen deterministic frame
  if (G.paused) return;
  if (G.msgT > 0) G.msgT -= dt;
  for (const p of G.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; }
  G.particles = G.particles.filter(p => p.t < p.life && p.y < WATER_Y + 30);
  for (const r of G.ripples) { r.t += dt; r.r += 46 * dt; }
  G.ripples = G.ripples.filter(r => r.t < 1.6);

  const fishing = !['title', 'end'].includes(G.state);
  if (fishing) {
    G.time += dt;
    if (G.time >= DAY_LEN && !['reel', 'caught', 'bite'].includes(G.state)) {
      G.state = 'end'; sfx.catch();
      return;
    }
  }
  if (G.state === 'aim') {
    if (keys.ArrowLeft || keys.KeyA) G.angle = clamp(G.angle - 42 * dt, 14, 66);
    if (keys.ArrowRight || keys.KeyD) G.angle = clamp(G.angle + 42 * dt, 14, 66);
    if (keys.ArrowUp) G.angle = clamp(G.angle + 42 * dt, 14, 66);
    if (keys.ArrowDown) G.angle = clamp(G.angle - 42 * dt, 14, 66);
  }
  if (G.state === 'charge') {
    G.power += G.chargeDir * 95 * dt;
    if (G.power >= 100) { G.power = 100; G.chargeDir = -1; }
    if (G.power <= 0) { G.power = 0; G.chargeDir = 1; }
  }
  if (G.state === 'fly') {
    G.bob.vy += 640 * dt;
    G.bob.x += G.bob.vx * dt;
    G.bob.y += G.bob.vy * dt;
    if (G.bob.x > 1235) { G.bob.x = 1235; G.bob.vx = 0; }
    if (G.bob.y >= WATER_Y + 3 && G.bob.vy > 0) landBobber();
  }
  if (G.state === 'wait') {
    G.waitT -= dt; G.nibbleT -= dt;
    if (G.nibbleT <= 0) { G.nibbleT = rr(0.7, 1.8); G.ripples.push({ x: G.bob.x + rr(-14, 14), y: WATER_Y + 4, r: 4, t: 0 }); }
    if (G.waitT <= 0) { G.state = 'bite'; G.biteT = 1.0; splash(G.bob.x, WATER_Y, 12, 60); sfx.bite(); }
  }
  if (G.state === 'bite') {
    G.biteT -= dt;
    if (G.biteT <= 0) { G.state = 'aim'; G.power = 0; say('It slipped the hook. Cast again.', 2.4); }
  }
  if (G.state === 'reel') {
    const reeling = keys.Space || mouse.down;
    const strength = G.fish.sp.strength * (0.7 + G.fish.weight / G.fish.sp.wMax * 0.6);
    G.runT -= dt;
    const running = G.runT < 0.55 && G.runT > -0.9;
    if (G.runT <= -0.9) G.runT = rr(1.0, 2.2) / (0.7 + strength * 0.35);
    const rodHelp = 1 + G.rod * 0.35;
    if (reeling) {
      G.dist -= (7.5 * rodHelp / (0.6 + strength * 0.55)) * dt * (running ? 0.25 : 1);
      G.tension += (running ? 46 * strength : 13 * strength) / rodHelp * dt;
    } else {
      G.tension -= 34 * dt;
      if (running) G.dist += 2.6 * strength * dt;
    }
    G.tension = clamp(G.tension, 0, 105);
    G.dist = clamp(G.dist, 0, G.distMax * 1.25);
    // fish swims toward the dock as distance closes; thrashes at the surface
    const frac = clamp(G.dist / G.distMax, 0, 1);
    G.fishX = lerp(ANGLER.x + 150, G.bob.x, frac) + Math.sin(performance.now() / 240) * (running ? 16 : 6);
    G.fishY = WATER_Y + 4 + Math.sin(performance.now() / 310) * 17;
    if (rnd() < dt * (running ? 9 : 3)) splash(G.fishX + rr(-26, 26), WATER_Y, 5, 70);
    if (G.tension >= 100) { sfx.snap(); loseFish('Snap! The line parted under the strain.'); }
    else if (G.dist <= 0.05) landFish();
  }
}

/* ---------- drawing helpers ---------- */
function rr2(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, color, align, bold, font) {
  ctx.font = (bold ? '700 ' : '') + size + 'px ' + (font || "Georgia,'Times New Roman',serif");
  ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function mixColor(c1, c2, t) {
  const p = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const a = p(c1), b = p(c2);
  return 'rgb(' + a.map((v, i) => Math.round(lerp(v, b[i], t))).join(',') + ')';
}
// pre-generated scenery (seeded, stable)
const STARS = [], PINES = [], REEDS = [], FLIES = [], SHADOW_FISH = [];
(function scenery() {
  let s = 987654321;
  const R = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  for (let i = 0; i < 150; i++) STARS.push({ x: R() * W, y: R() * 380, r: 0.7 + R() * 1.6, tw: R() * 6.28 });
  for (let x = -20; x < W + 40; x += 26 + R() * 30) PINES.push({ x, h: 52 + R() * 78, w: 22 + R() * 20 });
  for (let i = 0; i < 46; i++) REEDS.push({ x: 330 + R() * 920, h: 26 + R() * 46, lean: R() * 8 - 4 });
  for (let i = 0; i < 26; i++) FLIES.push({ x: 80 + R() * 1150, y: 380 + R() * 170, ph: R() * 6.28, sp: 0.4 + R() * 0.8 });
  for (let i = 0; i < 7; i++) SHADOW_FISH.push({ x: 420 + R() * 760, y: 610 + R() * 130, s: 0.5 + R() * 0.9, ph: R() * 6.28, sp: 8 + R() * 14 });
})();

function drawFishShape(x, y, len, sp, dir, flop) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(dir || 1, 1);
  if (flop) ctx.rotate(Math.sin(flop) * 0.16);
  const h = len * 0.34;
  // tail
  ctx.fillStyle = sp.fin;
  ctx.beginPath();
  ctx.moveTo(-len * 0.42, 0); ctx.lineTo(-len * 0.62, -h * 0.62); ctx.lineTo(-len * 0.56, 0); ctx.lineTo(-len * 0.62, h * 0.62);
  ctx.closePath(); ctx.fill();
  // body
  const grad = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  grad.addColorStop(0, sp.body); grad.addColorStop(0.55, sp.body); grad.addColorStop(1, sp.belly);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-len * 0.46, 0);
  ctx.quadraticCurveTo(-len * 0.1, -h * 0.62, len * 0.3, -h * 0.34);
  ctx.quadraticCurveTo(len * 0.52, -h * 0.1, len * 0.5, 0);
  ctx.quadraticCurveTo(len * 0.52, h * 0.16, len * 0.3, h * 0.36);
  ctx.quadraticCurveTo(-len * 0.1, h * 0.62, -len * 0.46, 0);
  ctx.fill();
  // dorsal + pectoral fins
  ctx.fillStyle = sp.fin;
  ctx.beginPath(); ctx.moveTo(-len * 0.12, -h * 0.42); ctx.quadraticCurveTo(len * 0.08, -h * 0.85, len * 0.2, -h * 0.4); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(len * 0.12, h * 0.18); ctx.quadraticCurveTo(len * 0.02, h * 0.62, -len * 0.08, h * 0.3); ctx.closePath(); ctx.fill();
  // spots / stripes
  ctx.fillStyle = sp.spots; ctx.globalAlpha = 0.75;
  for (let i = 0; i < 7; i++) {
    const sx = -len * 0.34 + i * len * 0.11, sy = Math.sin(i * 2.3) * h * 0.2;
    ctx.beginPath(); ctx.arc(sx, sy, len * 0.028 + (i % 3), 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // gill + eye + mouth
  ctx.strokeStyle = 'rgba(20,30,45,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(len * 0.3, 0, h * 0.34, -1.1, 1.1); ctx.stroke();
  ctx.fillStyle = '#101820';
  ctx.beginPath(); ctx.arc(len * 0.38, -h * 0.12, Math.max(2.4, len * 0.032), 0, 6.29); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(len * 0.39, -h * 0.16, Math.max(1, len * 0.012), 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(20,30,45,0.55)';
  ctx.beginPath(); ctx.moveTo(len * 0.5, h * 0.06); ctx.quadraticCurveTo(len * 0.44, h * 0.12, len * 0.4, h * 0.08); ctx.stroke();
  ctx.restore();
}

function drawScene(now) {
  const dayFrac = clamp(G.time / DAY_LEN, 0, 1);
  // sky: ember dusk -> deep night
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_Y);
  sky.addColorStop(0, mixColor('#2c3e70', '#0a1230', dayFrac));
  sky.addColorStop(0.55, mixColor('#7a5a8c', '#1c2a55', dayFrac));
  sky.addColorStop(0.85, mixColor('#e88a5a', '#3a4470', dayFrac));
  sky.addColorStop(1, mixColor('#f7b267', '#565a86', dayFrac));
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, WATER_Y);
  // stars fade in
  for (const st of STARS) {
    const a = (0.25 + dayFrac * 0.75) * (0.6 + 0.4 * Math.sin(now / 700 + st.tw));
    ctx.fillStyle = 'rgba(255,250,230,' + a.toFixed(2) + ')';
    ctx.beginPath(); ctx.arc(st.x, st.y, st.r, 0, 6.29); ctx.fill();
  }
  // moon rises across the day
  const mx = lerp(1010, 1120, dayFrac), my = lerp(210, 96, dayFrac);
  const glow = ctx.createRadialGradient(mx, my, 10, mx, my, 130);
  glow.addColorStop(0, 'rgba(255,244,200,0.5)'); glow.addColorStop(1, 'rgba(255,244,200,0)');
  ctx.fillStyle = glow; ctx.fillRect(mx - 140, my - 140, 280, 280);
  ctx.fillStyle = '#fdf6d8';
  ctx.beginPath(); ctx.arc(mx, my, 40, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(214,200,160,0.55)';
  [[-12, -8, 8], [14, 12, 6], [4, -20, 5], [-20, 16, 5]].forEach(c => { ctx.beginPath(); ctx.arc(mx + c[0], my + c[1], c[2], 0, 6.29); ctx.fill(); });
  // far mountains
  ctx.fillStyle = mixColor('#4a4a72', '#232c4e', dayFrac);
  ctx.beginPath(); ctx.moveTo(0, WATER_Y);
  const peaks = [[0, 430], [170, 330], [330, 420], [520, 300], [700, 415], [880, 335], [1050, 425], [1280, 360], [1280, WATER_Y]];
  peaks.forEach(p => ctx.lineTo(p[0], p[1]));
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,240,220,0.8)';
  [[520, 300], [170, 330], [880, 335]].forEach(p => {
    ctx.beginPath(); ctx.moveTo(p[0] - 26, p[1] + 30); ctx.lineTo(p[0], p[1]); ctx.lineTo(p[0] + 26, p[1] + 30);
    ctx.lineTo(p[0] + 10, p[1] + 20); ctx.lineTo(p[0], p[1] + 28); ctx.lineTo(p[0] - 12, p[1] + 18); ctx.closePath(); ctx.fill();
  });
  // pine shore
  ctx.fillStyle = mixColor('#22392f', '#101f2c', dayFrac);
  ctx.fillRect(0, WATER_Y - 26, W, 26);
  for (const p of PINES) {
    ctx.beginPath();
    ctx.moveTo(p.x - p.w / 2, WATER_Y - 18);
    ctx.lineTo(p.x, WATER_Y - 18 - p.h);
    ctx.lineTo(p.x + p.w / 2, WATER_Y - 18);
    ctx.closePath(); ctx.fill();
  }
  // water
  const wat = ctx.createLinearGradient(0, WATER_Y, 0, H);
  wat.addColorStop(0, mixColor('#3d6a8a', '#16283f', dayFrac));
  wat.addColorStop(0.25, mixColor('#2c5578', '#122238', dayFrac));
  wat.addColorStop(1, mixColor('#173a5c', '#0a182c', dayFrac));
  ctx.fillStyle = wat; ctx.fillRect(0, WATER_Y, W, H - WATER_Y);
  // moon glitter path
  for (let i = 0; i < 46; i++) {
    const yy = WATER_Y + 8 + i * 5.2;
    const wob = Math.sin(now / 480 + i * 1.7) * (8 + i * 0.7);
    const len = 14 + (i % 5) * 9 + dayFrac * 22;
    ctx.strokeStyle = 'rgba(255,240,195,' + (0.1 + dayFrac * 0.24).toFixed(2) + ')';
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(mx - len / 2 + wob, yy); ctx.lineTo(mx + len / 2 + wob, yy); ctx.stroke();
  }
  // sunset sheen left
  for (let i = 0; i < 22; i++) {
    const yy = WATER_Y + 6 + i * 6;
    ctx.strokeStyle = 'rgba(247,178,103,' + Math.max(0, 0.28 - dayFrac * 0.26).toFixed(2) + ')';
    ctx.lineWidth = 2;
    const xx = 120 + Math.sin(now / 600 + i * 2.1) * 40;
    ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx + 70 + (i % 4) * 26, yy); ctx.stroke();
  }
  // drifting wave lines
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 30; i++) {
    const yy = WATER_Y + 14 + i * 7.6;
    const xx = ((i * 173 + now / (26 + i)) % (W + 160)) - 80;
    ctx.strokeStyle = 'rgba(190,220,245,0.13)';
    ctx.beginPath(); ctx.moveTo(xx, yy); ctx.quadraticCurveTo(xx + 26, yy - 3, xx + 52, yy); ctx.stroke();
  }
  // fish shadows below the surface
  for (const f of SHADOW_FISH) {
    const fx = 420 + ((f.x - 420 + now / 1000 * f.sp) % 800);
    ctx.save(); ctx.globalAlpha = 0.34;
    drawFishShape(fx, f.y + Math.sin(now / 900 + f.ph) * 6, 74 * f.s, { body: '#0d2036', fin: '#0d2036', belly: '#0d2036', spots: '#0d2036' }, 1, 0);
    ctx.restore();
  }
  // lily pads + a flower
  [[560, 640], [640, 688], [1150, 660], [980, 720], [470, 716]].forEach((p, i) => {
    ctx.fillStyle = '#2e6b4f';
    ctx.beginPath(); ctx.ellipse(p[0], p[1], 34, 11, 0, 0.5, 5.9); ctx.fill();
    ctx.fillStyle = '#3a8563';
    ctx.beginPath(); ctx.ellipse(p[0] - 6, p[1] - 3, 24, 8, 0, 0.5, 5.9); ctx.fill();
    if (i % 2 === 0) { ctx.fillStyle = '#f4a7c3'; ctx.beginPath(); ctx.arc(p[0] + 10, p[1] - 8, 7, 0, 6.29); ctx.fill(); ctx.fillStyle = '#ffe9a3'; ctx.beginPath(); ctx.arc(p[0] + 10, p[1] - 8, 3, 0, 6.29); ctx.fill(); }
  });
  // reeds at the water edge
  ctx.strokeStyle = '#1e4636'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  for (const r of REEDS) {
    const sway = Math.sin(now / 1100 + r.x) * 3;
    ctx.beginPath(); ctx.moveTo(r.x, WATER_Y + 16);
    ctx.quadraticCurveTo(r.x + r.lean, WATER_Y + 16 - r.h * 0.6, r.x + r.lean + sway, WATER_Y + 16 - r.h);
    ctx.stroke();
  }
  // ripples
  for (const r of G.ripples) {
    ctx.strokeStyle = 'rgba(220,240,255,' + (0.55 * (1 - r.t / 1.6)).toFixed(2) + ')';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.26, 0, 0, 6.29); ctx.stroke();
  }
  drawDock(now, dayFrac);
}

function drawDock(now, dayFrac) {
  // posts
  ctx.fillStyle = '#4a3524';
  [70, 200, 330].forEach(x => ctx.fillRect(x, DOCK_Y, 18, 120));
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  [70, 200, 330].forEach(x => ctx.fillRect(x, WATER_Y + 26, 18, 70));
  // planks
  for (let i = 0; i < 9; i++) {
    const x = 18 + i * 44;
    ctx.fillStyle = i % 2 ? '#7a5a3a' : '#86643f';
    ctx.fillRect(x, DOCK_Y - 12, 42, 14);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x, DOCK_Y - 2, 42, 3);
    ctx.strokeStyle = 'rgba(60,40,20,0.5)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 6, DOCK_Y - 8); ctx.lineTo(x + 36, DOCK_Y - 8); ctx.stroke();
  }
  // lantern post + glow (brighter with lamp upgrades)
  const lx = 96, ly = DOCK_Y - 128;
  ctx.fillStyle = '#3d2c1c'; ctx.fillRect(lx - 4, ly, 8, 116);
  ctx.fillRect(lx - 4, ly - 6, 34, 7);
  const lampGlow = ctx.createRadialGradient(lx + 26, ly + 20, 4, lx + 26, ly + 20, 110 + G.lamp * 55);
  lampGlow.addColorStop(0, 'rgba(255,196,96,' + (0.5 + dayFrac * 0.3) + ')');
  lampGlow.addColorStop(1, 'rgba(255,196,96,0)');
  ctx.fillStyle = lampGlow; ctx.fillRect(lx - 130, ly - 110, 340, 300);
  ctx.strokeStyle = '#2c2013'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(lx + 26, ly + 1); ctx.lineTo(lx + 26, ly + 10); ctx.stroke();
  ctx.fillStyle = G.lamp === 2 ? '#ffe9b0' : '#ffc65e';
  rr2(lx + 15, ly + 10, 22, 28, 5); ctx.fill();
  ctx.strokeStyle = '#3d2c1c'; ctx.strokeRect(lx + 15, ly + 10, 22, 28);
  ctx.beginPath(); ctx.moveTo(lx + 26, ly + 10); ctx.lineTo(lx + 26, ly + 38); ctx.stroke();
  // creel basket beside the angler (fills with fish tails as you catch)
  const cx = 150, cy = DOCK_Y - 12;
  ctx.fillStyle = '#9a743f';
  ctx.beginPath(); ctx.moveTo(cx - 34, cy - 42); ctx.lineTo(cx + 34, cy - 42); ctx.lineTo(cx + 26, cy); ctx.lineTo(cx - 26, cy); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(80,55,25,0.65)'; ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(cx - 33 + i * 2, cy - 34 + i * 9); ctx.lineTo(cx + 33 - i * 2, cy - 34 + i * 9); ctx.stroke(); }
  ctx.fillStyle = '#7a5a2e'; ctx.fillRect(cx - 37, cy - 48, 74, 9);
  const tails = Math.min(G.creel.length, 4);
  for (let i = 0; i < tails; i++) {
    const f = G.creel[G.creel.length - 1 - i];
    ctx.save(); ctx.translate(cx - 18 + i * 13, cy - 50); ctx.rotate(-0.5 + i * 0.32);
    ctx.fillStyle = f.sp.fin;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-11, -17); ctx.lineTo(2, -13); ctx.lineTo(12, -18); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  // bucket
  ctx.fillStyle = '#5d7d8c';
  ctx.beginPath(); ctx.moveTo(330, DOCK_Y - 44); ctx.lineTo(368, DOCK_Y - 44); ctx.lineTo(362, DOCK_Y - 12); ctx.lineTo(336, DOCK_Y - 12); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#8fc3d9'; ctx.beginPath(); ctx.ellipse(349, DOCK_Y - 44, 19, 5, 0, 0, 6.29); ctx.fill();
  // fireflies
  for (const f of FLIES) {
    const fx = f.x + Math.sin(now / 1400 * f.sp + f.ph) * 26;
    const fy = f.y + Math.cos(now / 1100 * f.sp + f.ph * 2) * 14;
    const a = 0.25 + dayFrac * 0.65;
    ctx.fillStyle = 'rgba(255,236,150,' + (a * (0.5 + 0.5 * Math.sin(now / 400 + f.ph * 3))).toFixed(2) + ')';
    ctx.beginPath(); ctx.arc(fx, fy, 2.4, 0, 6.29); ctx.fill();
  }
}

function drawAngler(now) {
  const x = ANGLER.x, y = ANGLER.y - 12;
  const bend = G.state === 'reel' ? G.tension * 0.55 : G.state === 'charge' ? G.power * 0.22 : G.state === 'bite' ? 26 : 6;
  const tip = rodTip(bend);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(x + 8, y + 4, 44, 8, 0, 0, 6.29); ctx.fill();
  // legs + boots
  ctx.strokeStyle = '#33415c'; ctx.lineWidth = 15; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x - 4, y - 62); ctx.lineTo(x - 14, y - 8); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 10, y - 62); ctx.lineTo(x + 24, y - 8); ctx.stroke();
  ctx.fillStyle = '#26303e';
  ctx.fillRect(x - 28, y - 12, 30, 11); ctx.fillRect(x + 12, y - 12, 32, 11);
  // coat
  const lean = G.state === 'reel' ? -7 : G.state === 'charge' ? -G.power * 0.05 : 0;
  ctx.save(); ctx.translate(x, y - 60); ctx.rotate(lean * Math.PI / 180);
  const coat = ctx.createLinearGradient(0, -70, 0, 10);
  coat.addColorStop(0, '#c95f38'); coat.addColorStop(1, '#a34a2a');
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.moveTo(-22, 6); ctx.quadraticCurveTo(-27, -44, -14, -66);
  ctx.quadraticCurveTo(4, -76, 18, -64);
  ctx.quadraticCurveTo(27, -34, 23, 6);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#8a3d20'; ctx.fillRect(-22, -8, 46, 8); // belt
  ctx.fillStyle = '#f2c14e'; ctx.fillRect(-3, -8, 11, 8);
  ctx.fillStyle = 'rgba(255,235,200,0.85)';
  [-52, -38, -24].forEach(by => { ctx.beginPath(); ctx.arc(6, by, 2.6, 0, 6.29); ctx.fill(); });
  // scarf
  ctx.fillStyle = '#e9c46a';
  ctx.beginPath(); ctx.ellipse(2, -66, 16, 8, 0.2, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-12, -62); ctx.quadraticCurveTo(-30 + Math.sin(now / 500) * 4, -40, -24, -22); ctx.lineTo(-10, -28); ctx.closePath(); ctx.fill();
  ctx.restore();
  // head + hat
  const hx = x + 4 + lean * 0.6, hy = y - 142;
  ctx.fillStyle = '#f0c297';
  ctx.beginPath(); ctx.arc(hx, hy, 19, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#5a3d2b'; // hair
  ctx.beginPath(); ctx.arc(hx - 3, hy - 4, 18, Math.PI * 0.75, Math.PI * 1.75); ctx.fill();
  ctx.fillStyle = '#2a6f6a'; // hat
  ctx.beginPath(); ctx.ellipse(hx + 2, hy - 13, 30, 8, -0.06, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(hx + 1, hy - 14, 18, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#e9c46a'; ctx.fillRect(hx - 17, hy - 17, 37, 5);
  ctx.fillStyle = '#22303e'; // eye + smile
  ctx.beginPath(); ctx.arc(hx + 10, hy + 1, 2.4, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#9a5f3d'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(hx + 9, hy + 7, 6, 0.3, 1.7); ctx.stroke();
  ctx.fillStyle = 'rgba(240,140,120,0.55)';
  ctx.beginPath(); ctx.arc(hx + 14, hy + 7, 5, 0, 6.29); ctx.fill();
  // arms to the rod grip
  const gx = tip.bx, gy = tip.by;
  ctx.strokeStyle = '#b5522f'; ctx.lineWidth = 13;
  ctx.beginPath(); ctx.moveTo(x + 14, y - 118); ctx.quadraticCurveTo(x + 34, y - 104, gx + 4, gy + 8); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 8, y - 112); ctx.quadraticCurveTo(x + 26, y - 92, gx - 8, gy + 20); ctx.stroke();
  ctx.fillStyle = '#f0c297';
  ctx.beginPath(); ctx.arc(gx + 4, gy + 8, 7, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(gx - 8, gy + 20, 7, 0, 6.29); ctx.fill();
  // rod (curved under load)
  const midX = (gx + tip.x) / 2, midY = (gy + tip.y) / 2 - 14 + bend * 0.35;
  ctx.strokeStyle = G.rod === 2 ? '#26324a' : G.rod === 1 ? '#7a5a34' : '#5f7a3a';
  ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(gx - 22, gy + 34); ctx.quadraticCurveTo(midX, midY, tip.x, tip.y); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(gx - 20, gy + 32); ctx.quadraticCurveTo(midX, midY - 2, tip.x, tip.y - 1); ctx.stroke();
  // reel
  ctx.fillStyle = '#c9a227';
  ctx.beginPath(); ctx.arc(gx - 2, gy + 26, 9, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#7a5f14';
  ctx.beginPath(); ctx.arc(gx - 2, gy + 26, 4, 0, 6.29); ctx.fill();
  if (G.state === 'reel' && (keys.Space || mouse.down)) {
    ctx.strokeStyle = '#f2c14e'; ctx.lineWidth = 3;
    const a = now / 60;
    ctx.beginPath(); ctx.moveTo(gx - 2, gy + 26); ctx.lineTo(gx - 2 + Math.cos(a) * 15, gy + 26 + Math.sin(a) * 15); ctx.stroke();
  }
  return tip;
}

function drawLineAndBobber(now, tip) {
  ctx.strokeStyle = 'rgba(240,248,255,0.9)'; ctx.lineWidth = 1.8;
  if (G.state === 'aim' || G.state === 'charge' || G.state === 'title') {
    // dangling lure
    const lx = tip.x + 6, ly = tip.y + 52 + Math.sin(now / 600) * 4;
    ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.quadraticCurveTo(tip.x + 10, tip.y + 30, lx, ly); ctx.stroke();
    ctx.fillStyle = '#e4572e';
    ctx.beginPath(); ctx.arc(lx, ly + 4, 6, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(lx, ly + 1, 6, Math.PI, 0); ctx.fill();
    if (G.state === 'aim' || G.state === 'charge') {
      // dotted aim arc preview
      const p = G.state === 'charge' ? 0.25 + (G.power / 100) * 0.75 : 0.62;
      const a = G.angle * Math.PI / 180;
      let px = tip.x, py = tip.y, vx = Math.cos(a) * 620 * p, vy = -Math.sin(a) * 620 * p;
      ctx.fillStyle = 'rgba(255,240,200,0.75)';
      for (let i = 0; i < 42; i++) {
        vy += 640 * 0.045; px += vx * 0.045; py += vy * 0.045;
        if (py > WATER_Y) break;
        if (i % 2 === 0) { ctx.beginPath(); ctx.arc(px, py, 3, 0, 6.29); ctx.fill(); }
      }
      if (py <= WATER_Y + 8) {
        ctx.strokeStyle = 'rgba(255,240,200,0.8)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(px, WATER_Y + 4, 17, 5, 0, 0, 6.29); ctx.stroke();
      }
    }
  }
  if (G.state === 'fly') {
    ctx.beginPath(); ctx.moveTo(tip.x, tip.y);
    ctx.quadraticCurveTo((tip.x + G.bob.x) / 2, Math.min(tip.y, G.bob.y) - 30, G.bob.x, G.bob.y);
    ctx.stroke();
    drawBobber(G.bob.x, G.bob.y, 0);
  }
  if (G.state === 'wait' || G.state === 'bite') {
    const dip = G.state === 'bite' ? 13 + Math.sin(now / 60) * 3 : Math.sin(now / 700) * 2.4;
    const bx = G.bob.x, by = WATER_Y + 3 + dip;
    ctx.beginPath(); ctx.moveTo(tip.x, tip.y);
    ctx.quadraticCurveTo((tip.x + bx) / 2, (tip.y + by) / 2 + 42, bx, by - 8);
    ctx.stroke();
    drawBobber(bx, by, dip);
    if (G.state === 'bite') {
      ctx.fillStyle = '#ffdf5e';
      ctx.strokeStyle = '#8a5a00'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(bx, by - 66, 27, 0, 6.29); ctx.fill(); ctx.stroke();
      text('!', bx, by - 64, 42, '#7a3b00', 'center', true);
    }
  }
  if (G.state === 'reel' && G.fish) {
    const fx = G.fishX, fy = G.fishY;
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(tip.x, tip.y);
    ctx.quadraticCurveTo((tip.x + fx) / 2, (tip.y + fy) / 2 + 26 - G.tension * 0.22, fx + 34, fy - 6);
    ctx.stroke();
    // the fish, thrashing at the surface on the end of the line
    const len = 86 + G.fish.weight * 13;
    drawFishShape(fx, fy, len, G.fish.sp, -1, now / 130);
    splashMarks(fx, now);
    drawBobber(fx + 52, WATER_Y + 4 + Math.sin(now / 200) * 3, 4);
  }
  if (G.state === 'caught' && G.fish) {
    const fx = ANGLER.x + 54, fy = WATER_Y - 92 + Math.sin(now / 300) * 5;
    ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.quadraticCurveTo(tip.x + 44, tip.y + 40, fx + 30, fy - 8); ctx.stroke();
    drawFishShape(fx, fy, 104 + G.fish.weight * 12, G.fish.sp, -1, now / 160);
  }
  // splash particles
  ctx.fillStyle = 'rgba(225,243,255,0.9)';
  for (const p of G.particles) { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill(); }
}
function splashMarks(x, now) {
  ctx.strokeStyle = 'rgba(230,246,255,0.85)'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    const a = -2.6 + i * 0.42 + Math.sin(now / 140 + i) * 0.12;
    const r1 = 34, r2 = 52 + (i % 3) * 13;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r1, WATER_Y + Math.sin(a) * r1 * 0.55);
    ctx.lineTo(x + Math.cos(a) * r2, WATER_Y + Math.sin(a) * r2 * 0.55);
    ctx.stroke();
  }
  ctx.beginPath(); ctx.ellipse(x, WATER_Y + 5, 74, 13, 0, 0, 6.29);
  ctx.strokeStyle = 'rgba(230,246,255,0.5)'; ctx.stroke();
}
function drawBobber(x, y, dip) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = '#e4572e';
  ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI); ctx.fill();
  ctx.fillStyle = '#fdfdf8';
  ctx.beginPath(); ctx.arc(0, 0, 10, Math.PI, 0); ctx.fill();
  ctx.strokeStyle = 'rgba(30,40,55,0.5)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(0, 0, 10, 0, 6.29); ctx.stroke();
  ctx.strokeStyle = '#333'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(0, -22); ctx.stroke();
  ctx.fillStyle = '#ffdf5e';
  ctx.beginPath(); ctx.arc(0, -24, 4.4, 0, 6.29); ctx.fill();
  ctx.restore();
  if (dip < 8) {
    ctx.strokeStyle = 'rgba(220,240,255,0.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(x, WATER_Y + 5, 24, 6, 0, 0, 6.29); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x, WATER_Y + 5, 40, 9, 0, 0, 6.29); ctx.stroke();
  }
}

/* ---------- HUD & panels ---------- */
function panel(x, y, w, h, alpha) {
  ctx.fillStyle = 'rgba(16,24,44,' + (alpha || 0.88) + ')';
  rr2(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(242,193,78,0.65)'; ctx.lineWidth = 2; ctx.stroke();
}
function button(x, y, w, h, label, fn, accent) {
  buttons.push({ x, y, w, h, label, fn });
  const hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  ctx.fillStyle = accent ? (hover ? '#e8a93d' : '#d99a2b') : (hover ? 'rgba(70,92,140,0.95)' : 'rgba(42,58,96,0.92)');
  rr2(x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = accent ? '#ffe1a0' : 'rgba(190,210,240,0.6)'; ctx.lineWidth = 1.8; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, 19, accent ? '#2c1c05' : '#eef3ff', 'center', true);
}
function meter(x, y, w, h, frac, color, label) {
  ctx.fillStyle = 'rgba(8,14,28,0.75)'; rr2(x, y, w, h, h / 2); ctx.fill();
  ctx.fillStyle = color;
  if (frac > 0.01) { rr2(x + 2, y + 2, Math.max(h - 4, (w - 4) * clamp(frac, 0, 1)), h - 4, (h - 4) / 2); ctx.fill(); }
  ctx.strokeStyle = 'rgba(230,240,255,0.55)'; ctx.lineWidth = 1.6; rr2(x, y, w, h, h / 2); ctx.stroke();
  if (label) text(label, x + w / 2, y + h / 2 + 1, 15, '#fff', 'center', true);
}
function drawHUD(now) {
  if (G.state === 'title') return;
  panel(18, 16, 560, 64, 0.78);
  // coins
  ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.arc(48, 48, 15, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#a87c14'; ctx.lineWidth = 2.4; ctx.stroke();
  text('¢', 48, 49, 19, '#7a5a00', 'center', true);
  text(G.coins + ' coins', 72, 48, 24, '#ffe9b0', 'left', true);
  // creel count + value
  text('Creel: ' + G.creel.length + ' fish · ' + creelValue() + '¢', 252, 38, 20, '#eef3ff', 'left', true);
  text('Caught today: ' + G.log.length + '   Day worth: ' + dayWorth() + '¢', 252, 64, 17, '#bcd2f2', 'left');
  // day clock
  panel(884, 16, 378, 64, 0.78);
  const left = Math.max(0, DAY_LEN - G.time);
  const mm = Math.floor(left / 60), ss = Math.floor(left % 60);
  text('☾  ' + mm + ':' + String(ss).padStart(2, '0') + ' of dusk left', 1073, 38, 21, '#ffe9b0', 'center', true);
  meter(906, 56, 334, 13, 1 - G.time / DAY_LEN, '#8fb8e8');
  // side buttons
  if (!['log', 'shop', 'end'].includes(G.state)) {
    button(1112, 96, 150, 44, '📖 Log  [L]', () => openPanel('log'));
    button(1112, 150, 150, 44, '🏮 Stall  [B]', () => openPanel('shop'));
  }
  // contextual prompt bar
  let prompt = '';
  if (G.state === 'aim') prompt = 'Aim: mouse or ← →    ·    Hold SPACE / mouse: charge cast    ·    Farther = rarer fish';
  else if (G.state === 'charge') prompt = 'Release to cast!';
  else if (G.state === 'fly') prompt = 'Away it goes…';
  else if (G.state === 'wait') prompt = 'Watch the bobber… strike the moment it dives!';
  else if (G.state === 'bite') prompt = 'NOW! Press SPACE or click to strike!';
  else if (G.state === 'reel') prompt = 'Hold SPACE / mouse to reel · release when it runs to drop tension';
  if (prompt) {
    ctx.font = '700 21px Georgia,serif';
    const w = ctx.measureText(prompt).width + 52;
    panel((W - w) / 2, H - 58, w, 42, 0.8);
    text(prompt, W / 2, H - 36, 21, G.state === 'bite' ? '#ffdf5e' : '#eef3ff', 'center', true);
  }
  if (G.msgT > 0 && G.msg) {
    ctx.font = 'italic 700 23px Georgia,serif';
    const w = ctx.measureText(G.msg).width + 48;
    panel((W - w) / 2, 96, w, 44, 0.82);
    text(G.msg, W / 2, 119, 23, '#ffe9b0', 'center', true);
  }
  // power meter
  if (G.state === 'charge' || G.state === 'aim') {
    const x = 470, y = 700;
    text('CAST POWER', x + 170, y - 16, 16, '#ffe9b0', 'center', true);
    meter(x, y, 340, 24, G.power / 100, G.power > 82 ? '#e4572e' : G.power > 50 ? '#f2c14e' : '#7fc97f', G.state === 'charge' ? Math.round(G.power) + '%' : '');
    text('angle ' + Math.round(G.angle) + '°', x + 170, y + 42, 16, '#bcd2f2', 'center');
  }
  // reeling meters
  if (G.state === 'reel' && G.fish) {
    panel(390, 636, 500, 104, 0.85);
    text('Something ' + (G.fish.weight > 2.5 ? 'big' : 'lively') + ' is on the line!', 640, 660, 21, '#ffe9b0', 'center', true);
    text('TENSION', 420, 690, 15, '#ffb3a0', 'left', true);
    meter(512, 678, 348, 22, G.tension / 100, G.tension > 75 ? '#e63b2e' : G.tension > 48 ? '#f08a2e' : '#7fc97f');
    text('DISTANCE', 420, 722, 15, '#a8c8ec', 'left', true);
    meter(512, 710, 348, 20, 1 - clamp(G.dist / G.distMax, 0, 1), '#6ab0e8', G.dist.toFixed(1) + ' m to the dock');
  }
  if (G.paused) {
    ctx.fillStyle = 'rgba(6,10,24,0.55)'; ctx.fillRect(0, 0, W, H);
    text('Paused — press P or click to resume', W / 2, H / 2, 36, '#ffe9b0', 'center', true);
  }
}

function drawTitle(now) {
  ctx.fillStyle = 'rgba(8,12,30,0.38)'; ctx.fillRect(0, 0, W, H);
  panel(290, 88, 700, 512, 0.9);
  text('☾', 640, 158, 44, '#f2c14e', 'center');
  text('Moonlit Creel', 640, 222, 74, '#fdf3d0', 'center', true);
  text('One dusk. One dock. A creel to fill before the moon climbs.', 640, 272, 22, '#c8d8f2', 'center');
  const lines = [
    '🎣  Aim with mouse or ← →. Hold SPACE / mouse, release to cast.',
    '👀  Watch the bobber. When it dives and “!” flashes, strike at once!',
    '🐟  Hold to reel, but ease off when the fish runs or the line will snap.',
    '🏮  Sell your creel at the lantern stall; buy a better rod, bait and lamp.',
    '☾   You have 4 minutes of dusk. Farther casts find rarer, richer fish.',
  ];
  lines.forEach((l, i) => text(l, 640, 326 + i * 38, 19, '#e6eefc', 'center'));
  button(490, 530, 300, 58, '▶  Start fishing', () => startDay(), true);
  text('L = catch log · B = stall · P = pause · M = sound', 640, 640, 17, '#9fb4d8', 'center');
}

function drawCaught(now) {
  const f = G.fish; if (!f) return;
  ctx.fillStyle = 'rgba(8,12,30,0.35)'; ctx.fillRect(0, 0, W, H);
  panel(360, 150, 560, 420, 0.94);
  text('Catch #' + G.log.length + ' counted!', 640, 200, 34, '#ffe9b0', 'center', true);
  drawFishShape(640, 300, 300, f.sp, 1, now / 240);
  text(f.sp.name, 640, 392, 42, '#ffffff', 'center', true);
  text(f.sp.rarity + '  ·  ' + f.weight.toFixed(2) + ' kg  ·  worth ' + f.value + ' coins', 640, 438, 23, '#c8d8f2', 'center');
  text('Creel now holds ' + G.creel.length + ' fish worth ' + creelValue() + '¢  ·  Day worth ' + dayWorth() + '¢', 640, 480, 20, '#a8e6b0', 'center', true);
  button(500, 506, 280, 50, 'Keep fishing  ⏎', () => { G.state = 'aim'; G.power = 0; G.fish = null; }, true);
}

function drawLogShop(now) {
  const shop = G.state === 'shop';
  ctx.fillStyle = 'rgba(8,12,30,0.45)'; ctx.fillRect(0, 0, W, H);
  panel(190, 84, 900, 632, 0.96);
  text(shop ? '🏮  The Lantern Stall' : '📖  Catch Log', 640, 132, 40, '#ffe9b0', 'center', true);
  text('Coins: ' + G.coins + '¢    ·    Creel: ' + G.creel.length + ' fish (' + creelValue() + '¢)    ·    Sold today: ' + G.earned + '¢    ·    Day worth: ' + dayWorth() + '¢',
    640, 176, 21, '#e6eefc', 'center', true);
  // left: the log list
  text(shop ? 'In your creel' : 'Every catch today', 430, 216, 20, '#f2c14e', 'center', true);
  const list = shop ? G.creel : G.log;
  if (!list.length) text(shop ? 'Empty — go catch something!' : 'Nothing yet. The lake is waiting.', 430, 262, 19, '#9fb4d8', 'center');
  list.slice(-11).forEach((f, i) => {
    const y = 248 + i * 33;
    drawFishShape(300, y, 62, f.sp, 1, 0);
    text(f.sp.name, 348, y, 19, '#eef3ff', 'left', true);
    text(f.weight.toFixed(2) + ' kg', 562, y, 18, '#bcd2f2', 'right');
    text(f.value + '¢', 616, y, 18, '#ffe9b0', 'right', true);
  });
  if (list.length > 11) text('…and ' + (list.length - 11) + ' earlier', 430, 248 + 11 * 33, 16, '#9fb4d8', 'center');
  // divider
  ctx.strokeStyle = 'rgba(242,193,78,0.4)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(640, 210); ctx.lineTo(640, 610); ctx.stroke();
  // right: stall goods / day summary
  if (shop) {
    const goods = [
      { kind: 'rod', icon: '🎣', name: 'Rod', cur: ROD_NAMES[G.rod], next: G.rod < 2 ? ROD_NAMES[G.rod + 1] : null, cost: G.rod < 2 ? ROD_COST[G.rod + 1] : 0, desc: 'Reel faster, calmer tension' },
      { kind: 'bait', icon: '🪱', name: 'Bait', cur: BAIT_NAMES[G.bait], next: G.bait < 2 ? BAIT_NAMES[G.bait + 1] : null, cost: G.bait < 2 ? BAIT_COST[G.bait + 1] : 0, desc: 'Quicker bites, rarer fish' },
      { kind: 'lamp', icon: '🏮', name: 'Lamp', cur: LAMP_NAMES[G.lamp], next: G.lamp < 2 ? LAMP_NAMES[G.lamp + 1] : null, cost: G.lamp < 2 ? LAMP_COST[G.lamp + 1] : 0, desc: 'Brighter dock, +25s of dusk' },
    ];
    goods.forEach((g, i) => {
      const y = 232 + i * 108;
      text(g.icon + ' ' + g.name + ': ' + g.cur, 672, y, 21, '#ffffff', 'left', true);
      text(g.desc, 672, y + 28, 17, '#bcd2f2', 'left');
      if (g.next) button(672, y + 44, 368, 42, '[' + (i + 1) + ']  ' + g.next + ' — ' + g.cost + '¢', () => buy(g.kind), G.coins >= g.cost);
      else text('★ Finest the stall sells', 672, y + 64, 18, '#f2c14e', 'left', true);
    });
  } else {
    const best = G.best;
    text('The day so far', 860, 216, 20, '#f2c14e', 'center', true);
    const rows = [
      ['Fish caught', String(G.log.length)],
      ['In the creel', G.creel.length + ' fish · ' + creelValue() + '¢'],
      ['Already sold', G.soldCount + ' fish · ' + G.earned + '¢'],
      ['Best catch', best ? best.sp.name + ' (' + best.value + '¢)' : '—'],
      ['Gear', ROD_NAMES[G.rod] + ' · ' + BAIT_NAMES[G.bait]],
      ['Day worth', dayWorth() + '¢'],
      ['Score', String(score())],
    ];
    rows.forEach((r, i) => {
      const y = 262 + i * 46;
      text(r[0], 672, y, 19, '#bcd2f2', 'left');
      text(r[1], 1048, y, 19, '#ffffff', 'right', true);
    });
  }
  button(250, 636, 330, 52, '💰 Sell whole creel  [S]', () => sellAll(), G.creel.length > 0);
  button(700, 636, 330, 52, shop ? '📖 View log  [L]' : '🏮 Visit stall  [B]', () => { G.state = shop ? 'log' : 'shop'; });
  button(1086, 100, 44, 44, '✕', () => closePanel());
  text('Esc to return to the dock', 640, 706, 16, '#9fb4d8', 'center');
}

function drawEnd(now) {
  ctx.fillStyle = 'rgba(8,12,30,0.5)'; ctx.fillRect(0, 0, W, H);
  panel(320, 110, 640, 560, 0.96);
  text('☾  The moon is up', 640, 172, 46, '#fdf3d0', 'center', true);
  text('Dusk is done, and the creel tells the story:', 640, 218, 21, '#c8d8f2', 'center');
  const rows = [
    ['Fish caught', String(G.log.length)],
    ['Sold at the stall', G.soldCount + ' fish · ' + G.earned + '¢'],
    ['Still in the creel', G.creel.length + ' fish · ' + creelValue() + '¢'],
    ['Best catch', G.best ? G.best.sp.name + ', ' + G.best.weight.toFixed(2) + ' kg (' + G.best.value + '¢)' : 'the one that got away'],
    ['What the day was worth', dayWorth() + '¢'],
  ];
  rows.forEach((r, i) => {
    const y = 272 + i * 48;
    text(r[0], 400, y, 21, '#bcd2f2', 'left');
    text(r[1], 880, y, 21, '#ffffff', 'right', true);
  });
  ctx.strokeStyle = 'rgba(242,193,78,0.5)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(400, 508); ctx.lineTo(880, 508); ctx.stroke();
  text('FINAL SCORE   ' + score(), 640, 548, 38, '#f2c14e', 'center', true);
  button(480, 592, 320, 56, '↻  Fish another dusk  [R]', () => startDay(), true);
}

/* ---------- deterministic screenshot states (?shot=1..4) ---------- */
function setupShot(n) {
  resetDay();
  const mk = (idx, weight, value) => ({ sp: SPECIES[idx], weight, value });
  G.log = [mk(1, 0.62, 8), mk(2, 1.1, 15), mk(0, 0.3, 5), mk(3, 1.9, 22), mk(2, 1.4, 18), mk(5, 4.2, 44)];
  G.creel = G.log.slice(2);
  G.best = G.log[5];
  G.coins = 86; G.earned = 23; G.soldCount = 2;
  G.rod = 1; G.bait = 1; G.lamp = 1;
  if (n === 1) {           // line in the water, waiting on the bobber
    G.state = 'wait'; G.time = 52; G.zone = 0.78;
    G.bob.x = 952; G.bob.y = WATER_Y + 3;
    G.ripples = [{ x: 952, y: WATER_Y + 4, r: 26, t: 0.4 }, { x: 952, y: WATER_Y + 4, r: 52, t: 0.9 }];
    say('Far out, in the deep water… watch the bobber.', 99);
  } else if (n === 2) {    // fish hooked, thrashing on the line
    G.state = 'reel'; G.time = 118; G.zone = 0.7;
    G.fish = mk(3, 2.35, 29);
    G.bob.x = 920; G.distMax = 34; G.dist = 13.5; G.tension = 62;
    G.fishX = 806; G.fishY = WATER_Y - 18;
    G.ripples = [{ x: 806, y: WATER_Y + 4, r: 60, t: 0.5 }];
    say('Hooked! Ease off when it runs!', 99);
  } else if (n === 3) {    // catch counted
    G.state = 'caught'; G.time = 164;
    G.fish = mk(6, 2.4, 78);
    G.log.push(G.fish); G.creel.push(G.fish); G.best = G.fish;
  } else if (n === 4) {    // log / stall: what the day was worth
    G.state = 'shop'; G.prevState = 'aim'; G.time = 196;
    G.log.push(mk(6, 2.4, 78)); G.creel.push(G.log[6]); G.best = G.log[6];
  }
}
if (SHOT) setupShot(SHOT);

/* ---------- main loop ---------- */
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  update(dt);
  buttons = [];
  const t = SHOT ? 42000 : now;
  drawScene(t);
  const tip = drawAngler(t);
  drawLineAndBobber(t, tip);
  drawHUD(t);
  if (G.state === 'title') drawTitle(t);
  else if (G.state === 'caught') drawCaught(t);
  else if (G.state === 'log' || G.state === 'shop') drawLogShop(t);
  else if (G.state === 'end') drawEnd(t);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
