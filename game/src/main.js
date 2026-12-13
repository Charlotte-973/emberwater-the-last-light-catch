// EMBERWATER — The Last Light Catch.
// One dusk on a cutaway lake: charge a cast, sink the lure to the depth where the fish
// you want are cruising, hook on the bite, then win the reel fight by holding and easing
// to keep line tension in the green. Every catch is weighed, priced and written into the
// creel log; coins buy rod, lure and line upgrades at the dockside shop before dark.
import { SPECIES, JUNK, pickSpecies } from './species.js';
import { initAudio, toggleMute, isMuted, sfx } from './audio.js';

const W = 1280, H = 720;
const WATER_Y = 312;            // the waterline
const BED_Y = 692;              // the lake bed
const DOCK_X = 288;             // end of the dock
const ANGLER = { x: 214, y: 300 };
const DAY_SECONDS = 150;
const QUOTA = 340;              // coins the buyer wants by dark
const FONT = 'Georgia, "Times New Roman", serif';
const SANS = 'system-ui, "Segoe UI", sans-serif';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

// ---- deterministic rng (seeded so screenshot scenes are identical every load) ----
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
const shotName = params.get('shot');
const seed = Number(params.get('seed') || 7);
let rng = mulberry32(seed);
const rand = (lo, hi) => lo + rng() * (hi - lo);

// ---- state ----
const G = {
  screen: 'title',          // title | play | shop | dayend
  phase: 'aim',             // aim | charge | flight | wait | reel | caught
  paused: false,
  t: 0,                     // animation clock
  dayLeft: DAY_SECONDS,
  day: 1,
  coins: 0,
  earned: 0,
  catches: [],              // {species, weight, value, perfect}
  seen: new Set(),
  upgrades: { rod: 0, lure: 0, line: 0 },
  angle: -0.72,             // rod aim, radians
  power: 0, powerDir: 1,
  bobber: null,             // {x,y,vx,vy,landed}
  lureDepth: 0.4,           // 0..1 below the bobber
  fish: [],                 // swimming fish
  target: null,             // fish interested in the lure
  nibbleTimer: 0, nibbles: 0, biteTimer: 0, biting: false,
  fight: null,              // {fish, weight, dist, stamina, tension, surge, surgeWarn, slack}
  caughtCard: null, caughtTimer: 0,
  message: '', messageTimer: 0,
  particles: [], ripples: [], floaters: [],
  shake: 0,
  combo: 0,
  best: null,
  holding: false,
  reelTickTimer: 0,
  shopFrom: 'play',
};

const UPGRADES = [
  { id: 'rod',  name: 'Emberwood Rod',  icon: 'rod',  desc: 'Reel faster, tire fish sooner.', costs: [60, 130, 240] },
  { id: 'lure', name: 'Glowmoth Lure',  icon: 'lure', desc: 'Rare fish notice you first.',    costs: [50, 120, 220] },
  { id: 'line', name: 'Spider-Silk Line', icon: 'line', desc: 'Tension climbs far more slowly.', costs: [55, 125, 230] },
];

function say(text) { statusEl.textContent = text; }
function flash(text, seconds = 2.2) { G.message = text; G.messageTimer = seconds; say(text); }

// ---- fish population ----
function spawnFish(species, x) {
  const depthY = WATER_Y + 46 + species.depth * (BED_Y - WATER_Y - 90);
  return {
    species, x: x ?? rand(420, 1140), y: depthY + rand(-16, 16),
    homeY: depthY, dir: rng() < 0.5 ? -1 : 1,
    speed: species.speed * rand(0.8, 1.2), phase: rand(0, Math.PI * 2),
    scale: species.size * rand(0.85, 1.2), state: 'cruise', interest: 0,
  };
}
function stockLake() {
  G.fish = [];
  // Slot the fish across the lake so the school never piles up in one corner.
  const slots = [440, 520, 600, 675, 745, 815, 880, 940, 1000, 1060, 1115];
  for (let i = slots.length - 1; i > 0; i -= 1) {
    const j = (rng() * (i + 1)) | 0;
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  for (let i = 0; i < 11; i += 1) G.fish.push(spawnFish(pickSpecies(rng, G.upgrades.lure), slots[i] + rand(-24, 24)));
  // Guarantee a spread of depths so every lure depth has somebody home.
  G.fish.push(spawnFish(SPECIES[0], 640), spawnFish(SPECIES[4], 905), spawnFish(SPECIES[7], 1045));
}

function resetDay(keepUpgrades) {
  G.dayLeft = DAY_SECONDS;
  G.coins = keepUpgrades ? G.coins : 0;
  G.earned = 0;
  G.catches = [];
  G.combo = 0;
  G.best = null;
  if (!keepUpgrades) { G.upgrades = { rod: 0, lure: 0, line: 0 }; G.seen = new Set(); G.day = 1; }
  G.phase = 'aim'; G.bobber = null; G.target = null; G.fight = null; G.caughtCard = null;
  stockLake();
}

// ---- casting ----
function rodTip() {
  const bend = G.fight ? G.fight.tension / 100 * 0.5 : G.phase === 'charge' ? G.power / 100 * 0.35 : 0.06;
  const a = G.angle + bend;
  return { x: ANGLER.x + 26 + Math.cos(a) * 150, y: ANGLER.y - 96 + Math.sin(a) * 150 };
}
function startCharge() {
  if (G.screen !== 'play' || G.phase !== 'aim') return;
  G.phase = 'charge'; G.power = 0; G.powerDir = 1; G.holding = true;
}
function releaseCast() {
  if (G.phase !== 'charge') return;
  G.holding = false;
  const tip = rodTip();
  const speed = 330 + G.power * 6.4;
  G.bobber = { x: tip.x, y: tip.y, vx: Math.cos(G.angle) * speed, vy: Math.sin(G.angle) * speed, landed: false };
  G.phase = 'flight';
  G.target = null; G.nibbles = 0; G.biting = false;
  sfx.cast();
  say('Cast away. Use W and S or the mouse wheel to set lure depth.');
}
function lurePos() {
  if (!G.bobber) return null;
  if (G.fight) return { x: G.fight.x, y: G.fight.y };
  const depthPx = 30 + G.lureDepth * (BED_Y - WATER_Y - 70);
  return { x: G.bobber.x + Math.sin(G.t * 1.7) * 4, y: Math.min(BED_Y - 14, WATER_Y + depthPx) };
}

// ---- bite & hook ----
function updateWait(dt) {
  const lure = lurePos();
  if (!lure) return;
  if (G.biting) {
    G.biteTimer -= dt;
    if (G.biteTimer <= 0) {
      G.biting = false; G.nibbles = 0; G.nibbleTimer = rand(1.2, 2.4);
      if (G.target) { G.target.state = 'cruise'; G.target = null; }
      G.combo = 0;
      flash('Too slow — it spat the hook!', 1.8);
      sfx.escape();
    }
    return;
  }
  if (!G.target) {
    // The fish whose cruising depth best matches the lure gets curious.
    let bestFish = null, bestScore = 0.08 + G.upgrades.lure * 0.05;
    for (const f of G.fish) {
      const depthGap = Math.abs((f.y - WATER_Y) / (BED_Y - WATER_Y) - G.lureDepth);
      const distGap = Math.abs(f.x - lure.x) / 900;
      const score = 0.34 - depthGap - distGap * 0.4 + (f.species.value > 80 ? G.upgrades.lure * 0.03 : 0);
      if (score > bestScore) { bestScore = score; bestFish = f; }
    }
    if (bestFish && rng() < dt * 0.9) {
      G.target = bestFish; bestFish.state = 'approach'; G.nibbleTimer = rand(1.4, 2.6);
    }
    return;
  }
  const f = G.target;
  const dx = lure.x - f.x, dy = lure.y - f.y;
  const dist = Math.hypot(dx, dy);
  if (dist > 46) {
    f.dir = dx >= 0 ? 1 : -1;
    f.x += (dx / dist) * f.speed * 1.25 * dt;
    f.y += (dy / dist) * f.speed * 0.9 * dt;
  } else {
    f.dir = dx >= 0 ? 1 : -1;
    f.x += Math.sin(G.t * 2.2 + f.phase) * 9 * dt;
    f.y += Math.cos(G.t * 1.8 + f.phase) * 6 * dt;
    G.nibbleTimer -= dt;
    if (G.nibbleTimer <= 0) {
      G.nibbles += 1;
      splashAt(G.bobber.x, WATER_Y, 5, '#cfe8ff');
      ripple(G.bobber.x, 12);
      if (G.nibbles >= 3 || (G.nibbles >= 2 && rng() < 0.45)) {
        G.biting = true; G.biteTimer = 0.95;
        splashAt(G.bobber.x, WATER_Y, 16, '#ffffff');
        ripple(G.bobber.x, 26);
        sfx.bite();
        say('Bite! Press Space or click to hook!');
      } else {
        G.nibbleTimer = rand(0.8, 1.6);
        sfx.nibble();
      }
    }
  }
}

function reelIn() {
  // Give up on this spot: wind the lure back and cast again somewhere better.
  if (G.screen !== 'play' || G.phase !== 'wait') return;
  if (G.target) { G.target.state = 'cruise'; G.target = null; }
  G.bobber = null; G.biting = false; G.nibbles = 0; G.phase = 'aim';
  flash('Reeled in. Cast again — try another depth.', 1.6);
  sfx.ui();
}
function hook() {
  if (G.phase !== 'wait') return;
  if (!G.biting || !G.target) {
    // Yanking early scares the curious fish off.
    if (G.target) { G.target.state = 'cruise'; G.target = null; G.nibbles = 0; flash('You yanked too early — it spooked.', 1.6); }
    return;
  }
  const perfect = G.biteTimer > 0.6;
  const f = G.target;
  const [lo, hi] = f.species.weight;
  const weight = lo + Math.pow(rng(), 1.4) * (hi - lo);
  G.fight = {
    fish: f, weight, perfect,
    x: f.x, y: f.y,
    dist: Math.max(24, (f.x - DOCK_X) / 9),   // metres of line out
    stamina: 100, tension: 42, slack: 0,
    surge: 0, surgeWarn: 0, surgeTimer: rand(2.2, 4.2),
  };
  G.biting = false;
  G.phase = 'reel';
  G.holding = false;
  splashAt(f.x, WATER_Y, 22, '#ffffff');
  ripple(f.x, 34);
  sfx.hook(); sfx.splash();
  flash(perfect ? 'PERFECT HOOK! It is stunned — reel!' : 'Hooked! Hold to reel, ease off on surges.', 2);
}

function updateReel(dt) {
  const F = G.fight;
  if (!F) return;
  const str = F.fish.species.strength;
  const rodBonus = 1 + G.upgrades.rod * 0.28;
  const lineBonus = 1 - G.upgrades.line * 0.2;

  // Surge cycle: a warning shiver, then the fish lunges and tension spikes.
  F.surgeTimer -= dt;
  if (F.surgeTimer <= 0 && F.surge <= 0 && F.surgeWarn <= 0) { F.surgeWarn = 0.75; }
  if (F.surgeWarn > 0) { F.surgeWarn -= dt; if (F.surgeWarn <= 0) { F.surge = rand(0.7, 1.15); splashAt(F.x, WATER_Y, 12, '#ffe9c9'); } }
  if (F.surge > 0) F.surge -= dt;
  if (F.surge <= 0 && F.surgeWarn <= 0 && F.surgeTimer <= 0) F.surgeTimer = rand(2.4, 4.6) / (0.7 + str * 0.4);

  if (G.holding) {
    const inGreen = F.tension >= 34 && F.tension <= 82;
    F.dist -= (7.5 * rodBonus * (inGreen ? 1.25 : 0.8)) * dt;
    F.stamina -= (9 * rodBonus + (F.perfect ? 3 : 0)) * dt;
    F.tension += (26 * str * lineBonus + (F.surge > 0 ? 55 * str : 0)) * dt;
    G.reelTickTimer -= dt;
    if (G.reelTickTimer <= 0) { G.reelTickTimer = 0.09; sfx.reelTick(); }
    if (rng() < dt * 6) splashAt(F.x, WATER_Y, 3, '#dff2ff');
  } else {
    F.tension -= 46 * dt;
    F.stamina = Math.min(100, F.stamina + 4.5 * dt);
    F.dist += (F.surge > 0 ? 5.5 : 1.1) * str * dt;
  }
  F.tension = Math.max(0, Math.min(112, F.tension));
  F.dist = Math.min(105, F.dist);

  // The fish fights toward open water and dives when fresh.
  const tired = 1 - F.stamina / 100;
  const targetX = DOCK_X + 60 + F.dist * 8.6;
  F.x += (targetX - F.x) * Math.min(1, dt * 2.4);
  const diveY = WATER_Y + 90 + F.fish.species.depth * 300 * (1 - tired * 0.75);
  F.y += (diveY + Math.sin(G.t * (3 + str * 2)) * (10 + (F.surge > 0 ? 16 : 0)) - F.y) * Math.min(1, dt * 2);
  F.fish.x = F.x; F.fish.y = F.y; F.fish.dir = F.surge > 0 ? 1 : -1;

  if (F.tension < 9) { F.slack += dt; } else F.slack = Math.max(0, F.slack - dt * 2);

  if (F.tension >= 100) return loseFish('SNAP! The line gave way.', true);
  if (F.slack > 1.6) return loseFish('Slack line — it shook free.', false);
  if (F.dist <= 4 || F.stamina <= 0) return landFish();
}

function loseFish(text, snapped) {
  const f = G.fight.fish;
  f.state = 'cruise'; f.y = f.homeY;
  G.fight = null; G.target = null; G.bobber = null; G.phase = 'aim'; G.combo = 0;
  G.shake = snapped ? 7 : 3;
  flash(text, 2.2);
  if (snapped) sfx.snap(); else sfx.escape();
}

function landFish() {
  const F = G.fight;
  const sp = F.fish.species;
  const comboBonus = 1 + Math.min(G.combo, 5) * 0.1;
  const value = Math.max(1, Math.round(F.weight * sp.value * comboBonus * (F.perfect ? 1.25 : 1)));
  const isNew = !G.seen.has(sp.id);
  G.seen.add(sp.id);
  G.combo += 1;
  G.coins += value; G.earned += value;
  const record = { species: sp, weight: F.weight, value, perfect: F.perfect, isNew };
  G.catches.push(record);
  if (!G.best || value > G.best.value) G.best = record;
  G.caughtCard = record;
  G.caughtTimer = 3.4;
  G.phase = 'caught';
  G.fight = null; G.target = null;
  // The caught fish leaves the lake; a fresh one drifts in from the far shore.
  const idx = G.fish.indexOf(F.fish);
  if (idx >= 0) G.fish[idx] = spawnFish(pickSpecies(rng, G.upgrades.lure), rand(1020, 1150));
  splashAt(DOCK_X + 70, WATER_Y, 30, '#ffffff');
  ripple(DOCK_X + 70, 44);
  floater(DOCK_X + 120, WATER_Y - 120, `+${value} coins`, '#ffd968');
  sfx.catchJingle(sp.value >= 80); sfx.coin();
  say(`Caught a ${sp.name}, ${F.weight.toFixed(1)} kilograms, worth ${value} coins. Catch number ${G.catches.length}.`);
}

// ---- particles / ripples / floaters ----
function splashAt(x, y, n, color) {
  for (let i = 0; i < n; i += 1) {
    G.particles.push({ x: x + rand(-8, 8), y, vx: rand(-70, 70), vy: rand(-190, -40), life: rand(0.35, 0.8), max: 0.8, color, r: rand(1.5, 3.6) });
  }
}
function ripple(x, r) { G.ripples.push({ x, r, alpha: 0.55 }); }
function floater(x, y, text, color) { G.floaters.push({ x, y, text, color, life: 1.8 }); }

// ---- main update ----
function update(dt) {
  G.t += dt;
  if (G.messageTimer > 0) G.messageTimer -= dt;
  G.shake = Math.max(0, G.shake - dt * 26);
  for (const p of G.particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 620 * dt; }
  G.particles = G.particles.filter((p) => p.life > 0);
  for (const r of G.ripples) { r.r += 46 * dt; r.alpha -= dt * 0.5; }
  G.ripples = G.ripples.filter((r) => r.alpha > 0);
  for (const f of G.floaters) { f.life -= dt; f.y -= 34 * dt; }
  G.floaters = G.floaters.filter((f) => f.life > 0);

  // Ambient fish always cruise, whatever the screen.
  for (const f of G.fish) {
    if (G.fight && G.fight.fish === f) continue;
    if (G.target === f && G.phase === 'wait') continue;
    f.x += f.dir * f.speed * dt;
    f.y += Math.sin(G.t * 1.3 + f.phase) * 7 * dt + (f.homeY - f.y) * dt * 0.25;
    if (f.x > 1168) f.dir = -1;
    if (f.x < 356) f.dir = 1;
  }
  if (rng() < dt * 0.5) ripple(rand(420, 1200), rand(6, 14)); // rising fish dimple the surface

  if (G.screen !== 'play' || G.paused) return;
  G.dayLeft -= dt;
  if (G.dayLeft <= 0) { endDay(); return; }

  if (G.phase === 'charge') {
    G.power += G.powerDir * 118 * dt;
    if (G.power >= 100) { G.power = 100; G.powerDir = -1; }
    if (G.power <= 0) { G.power = 0; G.powerDir = 1; }
  } else if (G.phase === 'flight' && G.bobber) {
    const b = G.bobber;
    b.vy += 780 * dt; b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.y >= WATER_Y && b.vy > 0) {
      b.y = WATER_Y; b.landed = true;
      G.phase = 'wait'; G.nibbleTimer = rand(1.6, 3);
      splashAt(b.x, WATER_Y, 18, '#ffffff'); ripple(b.x, 30);
      // A cast into the deep weeds sometimes snags junk instead of a fish.
      if (b.x > 1040 && rng() < 0.16) {
        const junk = JUNK[(rng() * JUNK.length) | 0];
        const jf = spawnFish(junk, b.x); jf.y = BED_Y - 26; jf.homeY = jf.y;
        G.fish.push(jf); G.target = jf; G.nibbles = 2; G.nibbleTimer = 0.9;
        flash('Something heavy down there…', 1.6);
      }
      sfx.plop(b.x > 900);
    }
    if (b.x > 1268) { G.bobber = null; G.phase = 'aim'; flash('Cast clean over the far shore!', 1.8); }
  } else if (G.phase === 'wait') {
    updateWait(dt);
  } else if (G.phase === 'reel') {
    updateReel(dt);
  } else if (G.phase === 'caught') {
    G.caughtTimer -= dt;
    if (G.caughtTimer <= 0) { G.caughtCard = null; G.bobber = null; G.phase = 'aim'; }
  }
}

function endDay() {
  G.screen = 'dayend';
  G.phase = 'aim'; G.bobber = null; G.fight = null; G.target = null;
  sfx.dayEnd();
  say(`Dark. ${G.catches.length} catches worth ${G.earned} coins.`);
}

function buyUpgrade(index) {
  const up = UPGRADES[index];
  if (!up) return;
  const level = G.upgrades[up.id];
  if (level >= 3) { flash(`${up.name} is already the finest on the lake.`, 1.6); sfx.deny(); return; }
  const cost = up.costs[level];
  if (G.coins < cost) { flash(`Not enough coins — ${up.name} costs ${cost}.`, 1.8); sfx.deny(); return; }
  G.coins -= cost;
  G.upgrades[up.id] += 1;
  flash(`${up.name} upgraded to level ${level + 1}!`, 2);
  sfx.buy();
}

// ============================== RENDERING ==============================
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function panel(x, y, w, h, alpha = 0.82) {
  ctx.save();
  ctx.fillStyle = `rgba(24,18,38,${alpha})`;
  rr(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,201,120,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.restore();
}
function text(str, x, y, { size = 18, color = '#fff6e8', font = SANS, weight = 600, align = 'left', alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
  ctx.restore();
}
const lerpColor = (a, b, t) => {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(',')})`;
};
const dayProgress = () => 1 - Math.max(0, G.dayLeft) / DAY_SECONDS;

function drawSky() {
  const p = dayProgress();
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_Y);
  sky.addColorStop(0, lerpColor('#2e3a67', '#141021', p));
  sky.addColorStop(0.55, lerpColor('#b3556e', '#3a2340', p));
  sky.addColorStop(1, lerpColor('#f7a54b', '#7a3b4d', p));
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, WATER_Y + 2);
  // Stars fade in as the light goes.
  const starRng = mulberry32(99);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 90; i += 1) {
    const x = starRng() * W, y = starRng() * 190, r = starRng() * 1.5 + 0.4;
    ctx.globalAlpha = Math.max(0, p - 0.25) * (0.4 + 0.6 * Math.abs(Math.sin(G.t * 0.8 + i)));
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Sun sinking to the far shore, moon rising opposite.
  const sunX = 880 - p * 130, sunY = 96 + p * 196;
  const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 190);
  glow.addColorStop(0, 'rgba(255,190,90,0.85)'); glow.addColorStop(1, 'rgba(255,140,60,0)');
  ctx.fillStyle = glow; ctx.fillRect(sunX - 200, sunY - 200, 400, 400);
  ctx.fillStyle = '#ffd98a'; ctx.beginPath(); ctx.arc(sunX, sunY, 34, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff3cf'; ctx.beginPath(); ctx.arc(sunX, sunY, 27, 0, Math.PI * 2); ctx.fill();
  const moonX = 180 + p * 90, moonY = 150 - p * 78;
  ctx.globalAlpha = 0.25 + p * 0.75;
  ctx.fillStyle = '#e9edf7'; ctx.beginPath(); ctx.arc(moonX, moonY, 19, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = lerpColor('#2e3a67', '#141021', p);
  ctx.beginPath(); ctx.arc(moonX + 9, moonY - 5, 16, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  // Clouds, lit from beneath.
  const cloudRng = mulberry32(41);
  for (let i = 0; i < 7; i += 1) {
    const cx = ((cloudRng() * 1400 + G.t * (4 + i)) % 1500) - 110;
    const cy = 44 + cloudRng() * 120, s = 0.7 + cloudRng() * 0.9;
    ctx.fillStyle = `rgba(58,38,72,${0.5})`;
    for (const [ox, oy, r] of [[0, 0, 34], [36, 6, 26], [-38, 8, 24], [12, -12, 24]]) {
      ctx.beginPath(); ctx.ellipse(cx + ox * s, cy + oy * s, r * s * 1.5, r * s * 0.55, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,160,90,0.35)';
    ctx.beginPath(); ctx.ellipse(cx, cy + 13 * s, 52 * s, 7 * s, 0, 0, Math.PI * 2); ctx.fill();
  }
  // Mountain ridges and the pine shore.
  ridge(238, '#4a3054', 7, 46);
  ridge(272, '#33213f', 13, 30);
  ctx.fillStyle = '#241832';
  ctx.beginPath(); ctx.moveTo(0, WATER_Y);
  for (let x = 0; x <= W; x += 16) ctx.lineTo(x, WATER_Y - 14 - Math.abs(Math.sin(x * 0.011)) * 20);
  ctx.lineTo(W, WATER_Y); ctx.closePath(); ctx.fill();
  const pineRng = mulberry32(23);
  for (let i = 0; i < 46; i += 1) {
    const x = pineRng() * W, h = 22 + pineRng() * 34;
    if (x < 330) continue;
    pine(x, WATER_Y - 8 - Math.abs(Math.sin(x * 0.011)) * 16, h, '#1b1229');
  }
  // Birds heading home.
  ctx.strokeStyle = 'rgba(30,18,40,0.8)'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
  for (let i = 0; i < 5; i += 1) {
    const bx = ((G.t * 26 + i * 170) % 1500) - 110;
    const by = 84 + i * 17 + Math.sin(G.t * 2 + i) * 5;
    const flap = Math.sin(G.t * 7 + i * 1.7) * 5;
    ctx.beginPath();
    ctx.moveTo(bx - 11, by + flap); ctx.quadraticCurveTo(bx - 4, by - 4, bx, by);
    ctx.quadraticCurveTo(bx + 4, by - 4, bx + 11, by + flap);
    ctx.stroke();
  }
}
function ridge(baseY, color, seedN, amp) {
  const r = mulberry32(seedN);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(0, WATER_Y);
  let y = baseY;
  for (let x = 0; x <= W; x += 64) { y = baseY - r() * amp; ctx.lineTo(x, y); }
  ctx.lineTo(W, WATER_Y); ctx.closePath(); ctx.fill();
}
function pine(x, baseY, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x - 1.6, baseY - h * 0.18, 3.2, h * 0.18);
  for (let i = 0; i < 3; i += 1) {
    const w = h * (0.42 - i * 0.1), y = baseY - h * (0.14 + i * 0.27);
    ctx.beginPath(); ctx.moveTo(x - w / 2, y); ctx.lineTo(x + w / 2, y); ctx.lineTo(x, y - h * 0.36); ctx.closePath(); ctx.fill();
  }
}

function drawWater() {
  const p = dayProgress();
  const grad = ctx.createLinearGradient(0, WATER_Y, 0, H);
  grad.addColorStop(0, lerpColor('#2a6f8e', '#173a52', p));
  grad.addColorStop(0.4, lerpColor('#1d5273', '#10293f', p));
  grad.addColorStop(1, '#0a1c2e');
  ctx.fillStyle = grad; ctx.fillRect(0, WATER_Y, W, H - WATER_Y);
  // Sun glitter path on the surface.
  const sunX = 880 - p * 130;
  const glit = mulberry32(7);
  for (let i = 0; i < 70; i += 1) {
    const gx = sunX + (glit() - 0.5) * (90 + i * 2.4);
    const gy = WATER_Y + 4 + glit() * 46;
    ctx.globalAlpha = (0.5 - i / 160) * (0.6 + 0.4 * Math.sin(G.t * 3 + i * 2.1));
    ctx.fillStyle = '#ffc978';
    ctx.fillRect(gx, gy, 8 + glit() * 20, 2.2);
  }
  ctx.globalAlpha = 1;
  // God rays slanting into the depths.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 5; i += 1) {
    const x = 480 + i * 165 + Math.sin(G.t * 0.22 + i * 1.9) * 26;
    const ray = ctx.createLinearGradient(x, WATER_Y, x - 90, BED_Y);
    ray.addColorStop(0, 'rgba(255,190,110,0.13)'); ray.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(x - 26, WATER_Y); ctx.lineTo(x + 26, WATER_Y);
    ctx.lineTo(x - 40, BED_Y); ctx.lineTo(x - 140, BED_Y);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  // Lake bed: sand shelf, rocks, weed beds, a sunken rowboat silhouette.
  ctx.fillStyle = '#12303f';
  ctx.beginPath(); ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 32) ctx.lineTo(x, BED_Y + Math.sin(x * 0.008) * 9);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,205,140,0.10)';
  ctx.beginPath(); ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 32) ctx.lineTo(x, BED_Y + Math.sin(x * 0.008) * 9 + 5);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  drawSunkenBoat(1010, BED_Y - 4);
  const rockRng = mulberry32(31);
  for (let i = 0; i < 16; i += 1) {
    const x = 340 + rockRng() * 900, s = 12 + rockRng() * 30;
    ctx.fillStyle = i % 2 ? '#1d3d4d' : '#274b5c';
    ctx.beginPath(); ctx.ellipse(x, BED_Y + 6, s, s * 0.5, 0, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(190,230,220,0.16)';
    ctx.beginPath(); ctx.ellipse(x - s * 0.25, BED_Y - s * 0.28, s * 0.4, s * 0.16, -0.4, 0, Math.PI * 2); ctx.fill();
  }
  const weedRng = mulberry32(53);
  for (let i = 0; i < 34; i += 1) {
    const x = 350 + weedRng() * 890, h = 44 + weedRng() * 96;
    const sway = Math.sin(G.t * 0.9 + x * 0.05) * 9;
    ctx.strokeStyle = i % 3 ? 'rgba(64,160,120,0.75)' : 'rgba(96,190,140,0.8)';
    ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, BED_Y + 4);
    ctx.quadraticCurveTo(x + sway * 0.4, BED_Y - h * 0.55, x + sway, BED_Y - h);
    ctx.stroke();
    ctx.fillStyle = 'rgba(140,220,170,0.8)';
    ctx.beginPath(); ctx.arc(x + sway, BED_Y - h, 3, 0, Math.PI * 2); ctx.fill();
  }
  // Drifting motes / plankton sparkle.
  const moteRng = mulberry32(61);
  ctx.fillStyle = '#bfe8ff';
  for (let i = 0; i < 60; i += 1) {
    const x = 330 + moteRng() * 920;
    const y = WATER_Y + 20 + ((moteRng() * 360 + G.t * (3 + moteRng() * 5)) % 360);
    ctx.globalAlpha = 0.14 + 0.2 * Math.abs(Math.sin(G.t + i));
    ctx.beginPath(); ctx.arc(x, y, 1.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Surface line with moving wavelets.
  ctx.strokeStyle = 'rgba(210,240,255,0.85)'; ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 8) {
    const y = WATER_Y + Math.sin(x * 0.035 + G.t * 2.4) * 2.2;
    if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(150,210,240,0.35)'; ctx.lineWidth = 1.6;
  for (let row = 0; row < 3; row += 1) {
    ctx.beginPath();
    for (let x = 330; x <= W; x += 10) {
      const y = WATER_Y + 12 + row * 13 + Math.sin(x * 0.028 + G.t * 1.7 + row * 2) * 2;
      if (x === 330) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (const r of G.ripples) {
    ctx.strokeStyle = `rgba(220,245,255,${Math.max(0, r.alpha)})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(r.x, WATER_Y + 3, r.r, r.r * 0.22, 0, 0, Math.PI * 2); ctx.stroke();
  }
}
function drawSunkenBoat(x, y) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(-0.06);
  ctx.fillStyle = 'rgba(16,34,46,0.9)';
  ctx.beginPath();
  ctx.moveTo(-96, -6); ctx.quadraticCurveTo(0, 30, 104, -16);
  ctx.lineTo(88, -26); ctx.quadraticCurveTo(0, 2, -80, -18);
  ctx.closePath(); ctx.fill();
  ctx.fillRect(-4, -72, 5, 52);
  ctx.strokeStyle = 'rgba(120,180,190,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-80, -18); ctx.quadraticCurveTo(0, 2, 88, -26); ctx.stroke();
  ctx.restore();
}

// A fish drawn facing +x, centred on the origin. Patterns make each species read at a glance.
function drawFish(sp, scale, wag, alpha = 1) {
  const L = 74 * scale, Hh = 30 * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (sp.pattern === 'boot' || sp.pattern === 'kettle') { drawJunk(sp, scale); ctx.restore(); return; }
  // Tail, wagging.
  const wagY = Math.sin(wag) * Hh * 0.34;
  ctx.fillStyle = sp.fin;
  ctx.beginPath();
  ctx.moveTo(-L * 0.38, 0);
  ctx.quadraticCurveTo(-L * 0.66, -Hh * 0.62 + wagY, -L * 0.72, -Hh * 0.78 + wagY);
  ctx.quadraticCurveTo(-L * 0.58, wagY * 0.6, -L * 0.72, Hh * 0.78 + wagY);
  ctx.quadraticCurveTo(-L * 0.66, Hh * 0.62 + wagY, -L * 0.38, 0);
  ctx.fill();
  // Dorsal + pectoral fins.
  ctx.beginPath();
  ctx.moveTo(-L * 0.18, -Hh * 0.42);
  ctx.quadraticCurveTo(L * 0.02, -Hh * 0.95, L * 0.24, -Hh * 0.4);
  ctx.quadraticCurveTo(0, -Hh * 0.3, -L * 0.18, -Hh * 0.42);
  ctx.fill();
  // Body with a lit back and pale belly.
  const bodyGrad = ctx.createLinearGradient(0, -Hh / 2, 0, Hh / 2);
  bodyGrad.addColorStop(0, sp.body); bodyGrad.addColorStop(0.62, sp.body); bodyGrad.addColorStop(1, sp.belly);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-L * 0.46, 0);
  ctx.quadraticCurveTo(-L * 0.1, -Hh * 0.58, L * 0.3, -Hh * 0.34);
  ctx.quadraticCurveTo(L * 0.54, -Hh * 0.1, L * 0.54, 0);
  ctx.quadraticCurveTo(L * 0.54, Hh * 0.16, L * 0.3, Hh * 0.38);
  ctx.quadraticCurveTo(-L * 0.1, Hh * 0.58, -L * 0.46, 0);
  ctx.fill();
  // Patterns, clipped to the body.
  ctx.save(); ctx.clip();
  ctx.fillStyle = sp.stripe;
  if (sp.pattern === 'bars') {
    ctx.globalAlpha = alpha * 0.75;
    for (let i = 0; i < 4; i += 1) {
      const x = -L * 0.3 + i * L * 0.19;
      ctx.beginPath(); ctx.ellipse(x, 0, L * 0.045, Hh * 0.55, 0.16, 0, Math.PI * 2); ctx.fill();
    }
  } else if (sp.pattern === 'stripe') {
    ctx.globalAlpha = alpha * 0.85;
    ctx.fillRect(-L * 0.5, -Hh * 0.09, L, Hh * 0.18);
  } else if (sp.pattern === 'spots' || sp.pattern === 'scales') {
    const r = mulberry32(sp.id.length * 17 + 3);
    ctx.globalAlpha = alpha * (sp.pattern === 'scales' ? 0.5 : 0.8);
    for (let i = 0; i < 26; i += 1) {
      ctx.beginPath();
      ctx.arc(-L * 0.42 + r() * L * 0.85, -Hh * 0.42 + r() * Hh * 0.8, (2 + r() * 3.4) * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (sp.pattern === 'patches') {
    ctx.globalAlpha = alpha * 0.9;
    for (const [x, y, rad] of [[-0.28, -0.16, 0.17], [0.02, 0.14, 0.14], [0.3, -0.2, 0.12], [-0.05, -0.3, 0.1]]) {
      ctx.beginPath(); ctx.ellipse(x * L, y * Hh, rad * L, rad * Hh * 1.5, 0.4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#e8b04b';
    ctx.beginPath(); ctx.ellipse(L * 0.16, Hh * 0.05, L * 0.07, Hh * 0.2, 0.3, 0, Math.PI * 2); ctx.fill();
  } else if (sp.pattern === 'plates') {
    ctx.globalAlpha = alpha * 0.85;
    for (let i = 0; i < 6; i += 1) {
      const x = -L * 0.36 + i * L * 0.15;
      ctx.beginPath();
      ctx.moveTo(x, -Hh * 0.5); ctx.lineTo(x + L * 0.05, -Hh * 0.16); ctx.lineTo(x - L * 0.05, -Hh * 0.16);
      ctx.closePath(); ctx.fill();
    }
  } else if (sp.pattern === 'glow') {
    ctx.globalAlpha = alpha * (0.55 + 0.35 * Math.sin(G.t * 3));
    ctx.fillStyle = '#d8fff2';
    for (let i = 0; i < 7; i += 1) {
      ctx.beginPath(); ctx.arc(-L * 0.38 + i * L * 0.13, Math.sin(i * 1.4) * Hh * 0.14, 2.6 * scale, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
  // Gill curve, pectoral fin, eye, mouth.
  ctx.strokeStyle = 'rgba(20,16,30,0.35)'; ctx.lineWidth = 2 * scale;
  ctx.beginPath(); ctx.arc(L * 0.26, 0, Hh * 0.34, -1.1, 1.1); ctx.stroke();
  ctx.fillStyle = sp.fin;
  ctx.save(); ctx.translate(L * 0.08, Hh * 0.22); ctx.rotate(0.7 + Math.sin(wag * 1.4) * 0.25);
  ctx.beginPath(); ctx.ellipse(0, Hh * 0.16, L * 0.07, Hh * 0.24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  if (sp.pattern === 'whiskers') {
    ctx.strokeStyle = sp.belly; ctx.lineWidth = 2.2 * scale; ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(L * 0.5, Hh * 0.08 * s);
      ctx.quadraticCurveTo(L * 0.72, Hh * 0.3 * s, L * 0.86, Hh * 0.16 * s + Math.sin(wag) * 3);
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(L * 0.38, -Hh * 0.13, 4.6 * scale, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#171226';
  ctx.beginPath(); ctx.arc(L * 0.4, -Hh * 0.13, 2.6 * scale, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(20,16,30,0.55)'; ctx.lineWidth = 2 * scale;
  ctx.beginPath(); ctx.arc(L * 0.5, Hh * 0.1, Hh * 0.13, 0.4, 2.2); ctx.stroke();
  ctx.restore();
}
function drawJunk(sp, scale) {
  const s = scale * 34;
  if (sp.pattern === 'boot') {
    ctx.fillStyle = sp.body;
    ctx.beginPath();
    ctx.moveTo(-s * 0.3, -s); ctx.lineTo(s * 0.28, -s); ctx.lineTo(s * 0.34, s * 0.25);
    ctx.quadraticCurveTo(s * 1.05, s * 0.4, s * 1.02, s * 0.78);
    ctx.lineTo(-s * 0.42, s * 0.78); ctx.lineTo(-s * 0.42, s * 0.45); ctx.lineTo(-s * 0.3, s * 0.4);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = sp.stripe; ctx.fillRect(-s * 0.44, s * 0.72, s * 1.5, s * 0.18);
    ctx.fillStyle = sp.belly; ctx.fillRect(-s * 0.34, -s * 1.06, s * 0.68, s * 0.16);
  } else {
    ctx.fillStyle = sp.body;
    ctx.beginPath(); ctx.ellipse(0, s * 0.25, s * 0.72, s * 0.6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(s * 0.6, 0); ctx.lineTo(s * 1.15, -s * 0.42); ctx.lineTo(s * 0.78, s * 0.22); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = sp.fin; ctx.lineWidth = s * 0.14;
    ctx.beginPath(); ctx.arc(0, -s * 0.3, s * 0.5, Math.PI, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = sp.stripe; ctx.beginPath(); ctx.arc(0, -s * 0.42, s * 0.14, 0, Math.PI * 2); ctx.fill();
  }
}

function drawDockAndAngler() {
  // Rocky bank under the dock.
  ctx.fillStyle = '#2b2038';
  ctx.beginPath();
  ctx.moveTo(0, H); ctx.lineTo(0, 330);
  ctx.quadraticCurveTo(150, 352, 300, 470);
  ctx.quadraticCurveTo(360, 560, 330, H);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#382a47';
  const bankRng = mulberry32(17);
  for (let i = 0; i < 22; i += 1) {
    ctx.beginPath();
    ctx.ellipse(bankRng() * 300, 380 + bankRng() * 320, 14 + bankRng() * 30, 9 + bankRng() * 16, bankRng(), 0, Math.PI * 2);
    ctx.fill();
  }
  pine(52, 332, 128, '#1d142e'); pine(112, 340, 92, '#241a38'); pine(18, 338, 78, '#241a38');
  // Dock planks + posts.
  for (const px of [36, 150, 262]) {
    ctx.fillStyle = '#4a3220'; ctx.fillRect(px, 306, 15, 118);
    ctx.fillStyle = 'rgba(255,190,120,0.25)'; ctx.fillRect(px, 306, 4, 118);
  }
  for (let i = 0; i < 9; i += 1) {
    const x = 8 + i * 33;
    ctx.fillStyle = i % 2 ? '#7a5230' : '#86603a';
    rr(x, 292, 30, 15, 3); ctx.fill();
    ctx.fillStyle = 'rgba(255,205,150,0.35)'; ctx.fillRect(x + 2, 293, 26, 3);
  }
  ctx.fillStyle = '#5d3f24'; ctx.fillRect(4, 306, DOCK_X, 8);
  // Creel basket, tackle box, coiled rope, lantern post.
  ctx.fillStyle = '#a97c46';
  ctx.beginPath(); ctx.moveTo(96, 292); ctx.lineTo(104, 258); ctx.lineTo(152, 258); ctx.lineTo(160, 292); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#7c5527'; ctx.lineWidth = 2.4;
  for (let i = 0; i < 3; i += 1) { ctx.beginPath(); ctx.moveTo(100 + i * 3, 268 + i * 9); ctx.lineTo(156 - i * 3, 268 + i * 9); ctx.stroke(); }
  ctx.beginPath(); ctx.arc(128, 258, 24, Math.PI, Math.PI * 2); ctx.stroke();
  if (G.catches.length > 0) { // a tail flopping out of the creel per few catches
    ctx.save(); ctx.translate(138, 256); ctx.rotate(-0.55 + Math.sin(G.t * 6) * 0.14);
    ctx.fillStyle = G.catches[G.catches.length - 1].species.fin;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(15, -11); ctx.lineTo(11, 0); ctx.lineTo(15, 11); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#37586b'; rr(164, 268, 44, 24, 4); ctx.fill();
  ctx.fillStyle = '#e8b04b'; ctx.fillRect(180, 262, 12, 7);
  ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(262, 288, 17, 6, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(262, 285, 12, 4.4, 0, 0, Math.PI * 2); ctx.stroke();
  // Lantern: post, warm glow, flickering flame. The glow grows as dusk deepens.
  const flicker = 0.9 + Math.sin(G.t * 11) * 0.05 + Math.sin(G.t * 23) * 0.04;
  ctx.fillStyle = '#3d2a18'; ctx.fillRect(282, 196, 7, 100);
  ctx.fillRect(258, 194, 31, 6);
  const lg = ctx.createRadialGradient(266, 222, 4, 266, 222, 120 * flicker);
  lg.addColorStop(0, `rgba(255,196,96,${0.5 + dayProgress() * 0.3})`);
  lg.addColorStop(1, 'rgba(255,170,70,0)');
  ctx.fillStyle = lg; ctx.fillRect(140, 96, 260, 260);
  ctx.fillStyle = '#2c1e10'; rr(254, 204, 24, 34, 4); ctx.fill();
  ctx.fillStyle = '#ffd98a'; rr(258, 209, 16, 24, 3); ctx.fill();
  ctx.fillStyle = '#fff6da';
  ctx.beginPath(); ctx.ellipse(266, 222 + Math.sin(G.t * 13) * 1.2, 4.4, 8 * flicker, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#2c1e10'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(266, 200); ctx.lineTo(266, 204); ctx.stroke();

  // The angler: mustard coat, teal scarf, flat cap, seated on a crate.
  const ax = ANGLER.x, ay = ANGLER.y;
  const lean = G.phase === 'charge' ? -G.power / 100 * 0.1 : G.fight ? -0.14 - G.fight.tension / 900 : Math.sin(G.t * 0.9) * 0.02;
  ctx.fillStyle = '#6e4a2a'; rr(ax - 30, ay - 26, 52, 28, 3); ctx.fill();
  ctx.strokeStyle = '#4c3319'; ctx.lineWidth = 2.4; ctx.strokeRect(ax - 30, ay - 26, 52, 28);
  ctx.save(); ctx.translate(ax, ay - 24); ctx.rotate(lean);
  // Legs dangling off the crate, boots swinging gently.
  const swing = Math.sin(G.t * 1.6) * 4;
  ctx.strokeStyle = '#33415e'; ctx.lineWidth = 13; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(6, 2); ctx.lineTo(26, 8); ctx.lineTo(28 + swing * 0.4, 34); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-4, 4); ctx.lineTo(12, 12); ctx.lineTo(10 - swing * 0.4, 36); ctx.stroke();
  ctx.fillStyle = '#3a2716';
  rr(20 + swing * 0.4, 30, 20, 9, 4); ctx.fill();
  rr(2 - swing * 0.4, 32, 20, 9, 4); ctx.fill();
  // Coat body.
  const coat = ctx.createLinearGradient(0, -78, 0, 8);
  coat.addColorStop(0, '#e0a83c'); coat.addColorStop(1, '#c07f24');
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.moveTo(-19, 6); ctx.quadraticCurveTo(-24, -44, -10, -68);
  ctx.quadraticCurveTo(6, -80, 17, -66);
  ctx.quadraticCurveTo(26, -34, 21, 6);
  ctx.quadraticCurveTo(0, 13, -19, 6);
  ctx.fill();
  ctx.fillStyle = 'rgba(120,70,16,0.55)'; ctx.fillRect(-2, -64, 4, 68);
  ctx.fillStyle = '#8c5a18';
  for (let i = 0; i < 3; i += 1) { ctx.beginPath(); ctx.arc(6, -48 + i * 17, 2.6, 0, Math.PI * 2); ctx.fill(); }
  // Scarf, fluttering.
  ctx.strokeStyle = '#2e8f86'; ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(-4, -66);
  ctx.quadraticCurveTo(-30, -58 + Math.sin(G.t * 3.1) * 4, -44, -40 + Math.sin(G.t * 3.7) * 6);
  ctx.stroke();
  ctx.fillStyle = '#35a79c'; rr(-13, -76, 30, 13, 6); ctx.fill();
  // Head + cap.
  ctx.fillStyle = '#f2c49b';
  ctx.beginPath(); ctx.arc(4, -88, 16.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#8a5a34';
  ctx.beginPath(); ctx.arc(-2, -96, 15, Math.PI * 0.95, Math.PI * 1.95); ctx.fill();
  ctx.fillStyle = '#37586b';
  ctx.beginPath(); ctx.ellipse(2, -101, 18, 8.5, -0.12, Math.PI, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(19, -99, 11, 3.6, 0.18, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#241a30';
  ctx.beginPath(); ctx.arc(13, -87, 2.3, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#b07a4e'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(12, -79, 5, 0.3, 1.7); ctx.stroke();
  ctx.fillStyle = 'rgba(240,130,110,0.55)';
  ctx.beginPath(); ctx.arc(8, -80, 4.4, 0, Math.PI * 2); ctx.fill();
  // Arms reaching to the rod grip.
  const gripX = 26, gripY = -72;
  ctx.strokeStyle = '#c98d2c'; ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(10, -56); ctx.quadraticCurveTo(24, -48, gripX + 4, gripY + 16); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(8, -50); ctx.quadraticCurveTo(18, -62, gripX, gripY + 2); ctx.stroke();
  ctx.fillStyle = '#f2c49b';
  ctx.beginPath(); ctx.arc(gripX, gripY + 2, 6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(gripX + 5, gripY + 17, 6, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // Rod: a tapered curve that bends with charge and fight tension.
  const grip = { x: ax + 26, y: ay - 96 };
  const tip = rodTip();
  const bend = G.fight ? G.fight.tension / 100 : G.phase === 'charge' ? G.power / 100 : 0.12;
  const midX = (grip.x + tip.x) / 2 + 26, midY = (grip.y + tip.y) / 2 - 34 + bend * 66;
  ctx.strokeStyle = '#5d3a1a'; ctx.lineCap = 'round';
  for (let i = 0; i < 5; i += 1) {
    const t0 = i / 5, t1 = (i + 1) / 5;
    const px = (t) => (1 - t) * (1 - t) * grip.x + 2 * (1 - t) * t * midX + t * t * tip.x;
    const py = (t) => (1 - t) * (1 - t) * grip.y + 2 * (1 - t) * t * midY + t * t * tip.y;
    ctx.lineWidth = 5.4 - i * 0.95;
    ctx.beginPath(); ctx.moveTo(px(t0), py(t0)); ctx.lineTo(px(t1), py(t1)); ctx.stroke();
  }
  // Reel spool.
  ctx.fillStyle = '#8a94a2'; ctx.beginPath(); ctx.arc(grip.x + 3, grip.y + 13, 8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#4c5563'; ctx.beginPath(); ctx.arc(grip.x + 3, grip.y + 13, 3.4, 0, Math.PI * 2); ctx.fill();
  return tip;
}

function drawLineAndBobber(tip) {
  const b = G.bobber;
  if (!b && !G.fight) {
    // Idle: line dangles from the tip with the lure swinging.
    const sway = Math.sin(G.t * 1.8) * 7;
    ctx.strokeStyle = 'rgba(240,248,255,0.75)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(tip.x, tip.y);
    ctx.quadraticCurveTo(tip.x + 6, tip.y + 44, tip.x + sway, tip.y + 82);
    ctx.stroke();
    drawLure(tip.x + sway, tip.y + 88, 1);
    return;
  }
  const lure = lurePos();
  const end = G.fight ? { x: G.fight.x + G.fight.fish.dir * 30 * G.fight.fish.scale, y: G.fight.y }
    : b.landed ? { x: b.x, y: WATER_Y - 4 } : { x: b.x, y: b.y };
  const tension = G.fight ? G.fight.tension : 18;
  const sag = Math.max(0, 90 - tension * 1.1);
  ctx.strokeStyle = tension > 82 ? 'rgba(255,150,130,0.95)' : 'rgba(240,248,255,0.88)';
  ctx.lineWidth = tension > 82 ? 2.2 : 1.7;
  ctx.beginPath(); ctx.moveTo(tip.x, tip.y);
  ctx.quadraticCurveTo((tip.x + end.x) / 2, Math.min(tip.y, end.y) + sag, end.x, end.y);
  ctx.stroke();
  if (b && !G.fight) {
    // Bobber: red-and-white, dipping on nibbles, plunging on the bite.
    const dip = G.biting ? 9 : G.phase === 'wait' && G.nibbles > 0 ? Math.max(0, Math.sin(G.t * 9)) * 3.5 : Math.sin(G.t * 2.6) * 1.8;
    ctx.save(); ctx.translate(b.x, (b.landed ? WATER_Y : b.y) + dip);
    ctx.fillStyle = '#f4f1e8'; ctx.beginPath(); ctx.arc(0, 2, 9, 0, Math.PI); ctx.fill();
    ctx.fillStyle = '#d93b2e'; ctx.beginPath(); ctx.arc(0, 2, 9, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd968'; ctx.fillRect(-1.6, -16, 3.2, 9);
    ctx.beginPath(); ctx.arc(0, -17, 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (b.landed && lure) {
      // The underwater leader from bobber down to the lure, with a depth tick.
      ctx.strokeStyle = 'rgba(220,240,255,0.55)'; ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 5]);
      ctx.beginPath(); ctx.moveTo(b.x, WATER_Y + 4); ctx.lineTo(lure.x, lure.y); ctx.stroke();
      ctx.setLineDash([]);
      drawLure(lure.x, lure.y, 1);
    }
  }
  if (G.fight) drawLure(end.x, end.y, 0.8);
}
function drawLure(x, y, s) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, 26);
  glow.addColorStop(0, 'rgba(255,214,110,0.75)'); glow.addColorStop(1, 'rgba(255,214,110,0)');
  ctx.fillStyle = glow; ctx.fillRect(-27, -27, 54, 54);
  ctx.fillStyle = '#ffb84d';
  ctx.beginPath(); ctx.ellipse(0, 0, 8, 5.4, 0.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff0c4';
  ctx.beginPath(); ctx.ellipse(-2, -2, 3.4, 2, 0.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#d8dee8'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(6, 7, 5, -0.4, 2.4); ctx.stroke();
  ctx.restore();
}

function drawFishLayer() {
  const sorted = [...G.fish].sort((a, b) => a.y - b.y);
  for (const f of sorted) {
    const isFight = G.fight && G.fight.fish === f;
    const wagSpeed = isFight ? 15 : f.state === 'approach' ? 9 : 5.5;
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.scale(f.dir, 1);
    if (isFight && G.fight.surge > 0) ctx.rotate(Math.sin(G.t * 18) * 0.09);
    drawFish(f.species, f.scale, G.t * wagSpeed + f.phase);
    ctx.restore();
    // Curiosity / bite markers.
    if (G.target === f && G.phase === 'wait' && !G.biting && G.nibbles > 0) {
      text('· · ·', f.x, f.y - 44 * f.scale, { size: 22, color: '#cfe8ff', align: 'center', weight: 800 });
    }
  }
  if (G.biting && G.bobber) {
    const bounce = Math.abs(Math.sin(G.t * 10)) * 8;
    ctx.save(); ctx.translate(G.bobber.x, WATER_Y - 56 - bounce);
    ctx.fillStyle = '#ffd968';
    ctx.beginPath(); ctx.arc(0, 0, 21, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#8c5a18'; ctx.lineWidth = 3; ctx.stroke();
    text('!', 0, 1, { size: 30, color: '#5d3410', align: 'center', weight: 900 });
    ctx.restore();
    // Shrinking hook window ring.
    ctx.strokeStyle = G.biteTimer > 0.6 ? '#7ee787' : '#ff9d6b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(G.bobber.x, WATER_Y - 56 - bounce, 28, -Math.PI / 2, -Math.PI / 2 + (G.biteTimer / 0.95) * Math.PI * 2);
    ctx.stroke();
  }
  // Bubbles from the fighting / curious fish.
  if (!shotName && rng() < 0.3) {
    const src = G.fight ? G.fight : G.target;
    if (src) G.particles.push({ x: src.x + rand(-16, 16), y: src.y - 12, vx: rand(-6, 6), vy: rand(-46, -26), life: 1.1, max: 1.1, color: 'rgba(200,235,255,0.8)', r: rand(1.6, 3.4), bubble: true });
  }
}

function drawHUD() {
  // Top bar: title, dusk clock, coins, catch count, quota progress.
  panel(14, 12, 1252, 54, 0.72);
  text('EMBERWATER', 28, 39, { size: 21, font: FONT, weight: 700, color: '#ffd98a' });
  text(`Day ${G.day} · The Last Light Catch`, 188, 40, { size: 14.5, color: '#cdbfe0', weight: 500 });
  // Dusk clock: a sun sliding along an arc to the horizon.
  const cx = 512, cy = 52;
  ctx.strokeStyle = 'rgba(255,217,138,0.5)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(cx, cy, 30, Math.PI, Math.PI * 2); ctx.stroke();
  const a = Math.PI + dayProgress() * Math.PI;
  ctx.fillStyle = '#ffd98a';
  ctx.beginPath(); ctx.arc(cx + Math.cos(a) * 30, cy + Math.sin(a) * 30, 6.5, 0, Math.PI * 2); ctx.fill();
  const left = Math.max(0, Math.ceil(G.dayLeft));
  text(`${(left / 60) | 0}:${String(left % 60).padStart(2, '0')} to dark`, 566, 39, { size: 17, color: left < 25 ? '#ff9d6b' : '#fff6e8' });
  // Coins.
  ctx.fillStyle = '#ffd968'; ctx.beginPath(); ctx.arc(756, 39, 11, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#b8860b'; ctx.lineWidth = 2; ctx.stroke();
  text('c', 756, 40, { size: 13, color: '#7a5510', align: 'center', weight: 900 });
  text(`${G.coins} coins`, 776, 39, { size: 19, color: '#ffd968' });
  // Catch count — the number that must never be ambiguous.
  text(`🐟 ${G.catches.length} caught`, 922, 39, { size: 19, color: '#a8e6ff' });
  if (G.combo >= 2) text(`×${G.combo} streak!`, 922, 60, { size: 13, color: '#ffb84d', weight: 800 });
  // Quota bar.
  text(`Buyer quota ${Math.min(G.earned, QUOTA)}/${QUOTA}c`, 1064, 27, { size: 13.5, color: '#cdbfe0', weight: 600 });
  ctx.fillStyle = 'rgba(255,255,255,0.16)'; rr(1064, 40, 182, 13, 6); ctx.fill();
  const qw = Math.min(1, G.earned / QUOTA) * 182;
  const qg = ctx.createLinearGradient(1064, 0, 1246, 0);
  qg.addColorStop(0, '#e8843c'); qg.addColorStop(1, '#ffd968');
  ctx.fillStyle = qg; if (qw > 4) { rr(1064, 40, qw, 13, 6); ctx.fill(); }
  if (G.earned >= QUOTA) text('QUOTA MET ✓', 1155, 60, { size: 12.5, color: '#7ee787', align: 'center', weight: 800 });
}

function drawCreelLog() {
  // The day's ledger, always on screen: every catch counted and priced.
  const x = 1006, y = 78, w = 260;
  const rows = Math.min(6, G.catches.length);
  const h = 74 + Math.max(1, rows) * 31 + 40;
  panel(x, y, w, h, 0.8);
  text('🧺 CREEL LOG', x + 16, y + 24, { size: 17, font: FONT, weight: 700, color: '#ffd98a' });
  text(`${G.catches.length} fish`, x + w - 16, y + 24, { size: 15, color: '#a8e6ff', align: 'right', weight: 700 });
  ctx.strokeStyle = 'rgba(255,201,120,0.4)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(x + 14, y + 40); ctx.lineTo(x + w - 14, y + 40); ctx.stroke();
  if (G.catches.length === 0) {
    text('Nothing yet — the lake', x + 16, y + 62, { size: 14.5, color: '#cdbfe0', weight: 500 });
    text('is keeping its secrets.', x + 16, y + 82, { size: 14.5, color: '#cdbfe0', weight: 500 });
  } else {
    const recent = G.catches.slice(-6).reverse();
    recent.forEach((c, i) => {
      const ry = y + 58 + i * 31;
      ctx.save(); ctx.translate(x + 34, ry); ctx.scale(0.42, 0.42);
      drawFish(c.species, Math.min(1.05, c.species.size), 1.2);
      ctx.restore();
      text(c.species.name, x + 66, ry - 6, { size: 14.5, weight: 700 });
      text(`${c.weight.toFixed(1)} kg${c.perfect ? ' · perfect' : ''}`, x + 66, ry + 10, { size: 12, color: '#cdbfe0', weight: 500 });
      text(`+${c.value}c`, x + w - 14, ry, { size: 16, color: '#ffd968', align: 'right', weight: 800 });
    });
  }
  const totalY = y + h - 22;
  ctx.strokeStyle = 'rgba(255,201,120,0.4)';
  ctx.beginPath(); ctx.moveTo(x + 14, totalY - 16); ctx.lineTo(x + w - 14, totalY - 16); ctx.stroke();
  text("Today's worth", x + 16, totalY, { size: 14.5, color: '#cdbfe0', weight: 600 });
  text(`${G.earned} coins`, x + w - 14, totalY, { size: 17, color: '#ffd968', align: 'right', weight: 800 });
}

function drawDepthGauge() {
  if (G.phase !== 'wait' && G.phase !== 'flight') return;
  const x = 356, y = WATER_Y + 26, h = BED_Y - WATER_Y - 104;
  panel(x - 8, y - 30, 118, h + 66, 0.66);
  text('LURE DEPTH', x + 51, y - 14, { size: 12.5, color: '#a8e6ff', align: 'center', weight: 800 });
  const grad = ctx.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, '#3d84a8'); grad.addColorStop(1, '#0d2c42');
  ctx.fillStyle = grad; rr(x + 8, y, 26, h, 8); ctx.fill();
  // Species depth ticks: who lives where.
  for (const sp of SPECIES) {
    const ty = y + sp.depth * h;
    const known = G.seen.has(sp.id);
    ctx.fillStyle = known ? sp.body : 'rgba(255,255,255,0.35)';
    ctx.beginPath(); ctx.arc(x + 21, ty, 4, 0, Math.PI * 2); ctx.fill();
    text(known ? sp.name.split(' ').pop() : '?', x + 42, ty, { size: 11.5, color: known ? '#e8f4ff' : '#8fa3b8', weight: 600 });
  }
  const ly = y + G.lureDepth * h;
  ctx.fillStyle = '#ffd968';
  ctx.beginPath(); ctx.moveTo(x + 2, ly); ctx.lineTo(x + 12, ly - 7); ctx.lineTo(x + 12, ly + 7); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#ffd968'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(x + 8, ly); ctx.lineTo(x + 34, ly); ctx.stroke();
  text('W / S or wheel', x + 51, y + h + 18, { size: 11.5, color: '#cdbfe0', align: 'center', weight: 500 });
}

function drawPowerMeter() {
  if (G.phase !== 'charge' && G.phase !== 'aim') return;
  const x = 470, y = 648, w = 340;
  panel(x - 16, y - 34, w + 32, 66, 0.72);
  text(G.phase === 'charge' ? 'RELEASE TO CAST!' : 'HOLD mouse / SPACE to charge your cast', x + w / 2, y - 16,
    { size: 15, color: G.phase === 'charge' ? '#ffd968' : '#fff6e8', align: 'center', weight: 800 });
  ctx.fillStyle = 'rgba(255,255,255,0.15)'; rr(x, y, w, 17, 8); ctx.fill();
  // Sweet zones: shallows / mid-lake / the deep far shore.
  ctx.fillStyle = 'rgba(126,231,135,0.5)'; ctx.fillRect(x + w * 0.34, y, w * 0.36, 17);
  ctx.fillStyle = 'rgba(255,157,107,0.55)'; ctx.fillRect(x + w * 0.82, y, w * 0.18, 17);
  if (G.phase === 'charge') {
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, '#7ee787'); g.addColorStop(0.65, '#ffd968'); g.addColorStop(1, '#ff7a59');
    ctx.fillStyle = g; rr(x, y, Math.max(10, w * G.power / 100), 17, 8); ctx.fill();
  }
  text('shallows', x + w * 0.17, y + 28, { size: 11.5, color: '#cdbfe0', align: 'center', weight: 500 });
  text('mid-lake', x + w * 0.52, y + 28, { size: 11.5, color: '#cdbfe0', align: 'center', weight: 500 });
  text('deep shore', x + w * 0.91, y + 28, { size: 11.5, color: '#ffb59d', align: 'center', weight: 600 });
  // Aim guide: dotted arc preview while aiming.
  if (G.screen === 'play') {
    const tip = rodTip();
    ctx.fillStyle = 'rgba(255,246,232,0.65)';
    let px = tip.x, py = tip.y;
    let vx = Math.cos(G.angle) * (330 + (G.phase === 'charge' ? G.power : 55) * 6.4);
    let vy = Math.sin(G.angle) * (330 + (G.phase === 'charge' ? G.power : 55) * 6.4);
    for (let i = 0; i < 26; i += 1) {
      vy += 780 * 0.055; px += vx * 0.055; py += vy * 0.055;
      if (py > WATER_Y) break;
      if (i % 2 === 0) { ctx.beginPath(); ctx.arc(px, py, 2.6, 0, Math.PI * 2); ctx.fill(); }
    }
  }
}

function drawReelMeters() {
  const F = G.fight;
  if (!F) return;
  const x = 400, y = 596, w = 480;
  panel(x - 18, y - 58, w + 36, 148, 0.85);
  text(`🎣 ${F.fish.species.name} — ${F.weight.toFixed(1)} kg`, x, y - 38, { size: 19, font: FONT, weight: 700, color: '#ffd98a' });
  text(`${Math.max(0, F.dist).toFixed(0)} m of line out`, x + w, y - 38, { size: 15, color: '#a8e6ff', align: 'right', weight: 700 });
  // Tension bar with slack / green / danger zones.
  text('LINE TENSION', x, y - 14, { size: 12, color: '#cdbfe0', weight: 800 });
  ctx.fillStyle = 'rgba(120,170,255,0.55)'; rr(x, y - 4, w * 0.34, 20, 7); ctx.fill();
  ctx.fillStyle = 'rgba(126,231,135,0.75)'; ctx.fillRect(x + w * 0.34, y - 4, w * 0.48, 20);
  ctx.fillStyle = 'rgba(255,90,70,0.8)'; ctx.fillRect(x + w * 0.82, y - 4, w * 0.18, 20);
  const tx = x + Math.min(1, F.tension / 100) * w;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(tx, y - 12); ctx.lineTo(tx - 8, y - 24); ctx.lineTo(tx + 8, y - 24); ctx.closePath(); ctx.fill();
  ctx.fillRect(tx - 2, y - 6, 4, 24);
  text('slack', x + w * 0.17, y + 27, { size: 11.5, color: '#a8c8ff', align: 'center', weight: 600 });
  text('KEEP IT HERE — HOLD to reel', x + w * 0.58, y + 27, { size: 12.5, color: '#7ee787', align: 'center', weight: 800 });
  text('SNAP!', x + w * 0.91, y + 27, { size: 11.5, color: '#ff9d8a', align: 'center', weight: 800 });
  // Fish stamina.
  text('FISH STAMINA', x, y + 48, { size: 12, color: '#cdbfe0', weight: 800 });
  ctx.fillStyle = 'rgba(255,255,255,0.15)'; rr(x + 118, y + 40, w - 118, 14, 7); ctx.fill();
  ctx.fillStyle = F.stamina > 35 ? '#ffb84d' : '#ff7a59';
  if (F.stamina > 1) { rr(x + 118, y + 40, (w - 118) * F.stamina / 100, 14, 7); ctx.fill(); }
  if (F.surgeWarn > 0) {
    const pulse = 0.75 + Math.sin(G.t * 16) * 0.25;
    text('⚠ IT IS ABOUT TO SURGE — EASE OFF!', x + w / 2, y + 74, { size: 17, color: '#ffd968', align: 'center', weight: 900, alpha: pulse });
  } else if (F.surge > 0) {
    text('💥 SURGE! LET GO OF THE REEL!', x + w / 2, y + 74, { size: 17, color: '#ff9d6b', align: 'center', weight: 900 });
  } else if (F.slack > 0.5) {
    text('Too slack — reel before it shakes free!', x + w / 2, y + 74, { size: 15.5, color: '#a8c8ff', align: 'center', weight: 800 });
  }
}

function drawCaughtCard() {
  const c = G.caughtCard;
  if (!c) return;
  const x = 390, y = 128, w = 500, h = 218;
  const pop = 1 + Math.max(0, G.caughtTimer - 3.1) * 0.35;
  ctx.save(); ctx.translate(x + w / 2, y + h / 2); ctx.scale(pop, pop); ctx.translate(-w / 2, -h / 2);
  panel(0, 0, w, h, 0.92);
  const rays = ctx.createRadialGradient(w / 2, 92, 6, w / 2, 92, 190);
  rays.addColorStop(0, 'rgba(255,205,110,0.4)'); rays.addColorStop(1, 'rgba(255,205,110,0)');
  ctx.fillStyle = rays; ctx.fillRect(0, 0, w, h);
  text(c.perfect ? '★ PERFECT CATCH ★' : 'CAUGHT!', w / 2, 30, { size: 21, font: FONT, weight: 700, color: '#ffd98a', align: 'center' });
  ctx.save(); ctx.translate(w / 2, 96); ctx.rotate(Math.sin(G.t * 5) * 0.05);
  drawFish(c.species, Math.min(1.7, c.species.size * 1.45), G.t * 9);
  ctx.restore();
  text(c.species.name, w / 2, 152, { size: 27, font: FONT, weight: 700, align: 'center' });
  text(`${c.weight.toFixed(2)} kg · worth ${c.value} coins · catch #${G.catches.length}`, w / 2, 180,
    { size: 16.5, color: '#ffd968', align: 'center', weight: 700 });
  text(c.species.blurb, w / 2, 202, { size: 13.5, color: '#cdbfe0', align: 'center', weight: 500 });
  if (c.isNew) {
    ctx.fillStyle = '#2e8f86'; rr(w - 118, 14, 104, 26, 13); ctx.fill();
    text('NEW SPECIES!', w - 66, 28, { size: 12.5, align: 'center', weight: 900 });
  }
  ctx.restore();
}

function drawHintBar() {
  let hint = '';
  if (G.screen === 'play') {
    if (G.phase === 'aim') hint = 'Mouse / ↑ ↓ aim · HOLD + release to cast · B shop · L log is on the right · P pause · M mute';
    else if (G.phase === 'charge') hint = 'Release in the green for mid-lake — deep shore holds the giants (and the junk).';
    else if (G.phase === 'wait') hint = G.biting ? 'BITE! Click or press SPACE — NOW!' : 'W / S or wheel: sink the lure to where your fish cruise · C / right-click: reel in & recast';
    else if (G.phase === 'reel') hint = 'HOLD mouse / SPACE to reel · RELEASE when it surges · keep tension in the green';
    else if (G.phase === 'caught') hint = 'Into the creel it goes — the log on the right keeps the count.';
  }
  if (!hint) return;
  panel(300, 682, 680, 32, 0.66);
  text(hint, 640, 699, { size: 14.5, align: 'center', weight: 600 });
}

function drawShop() {
  ctx.fillStyle = 'rgba(12,8,24,0.62)'; ctx.fillRect(0, 0, W, H);
  const x = 190, y = 82, w = 900, h = 540;
  panel(x, y, w, h, 0.96);
  text('🏮 THE DOCKSIDE SHOP', x + w / 2, y + 44, { size: 34, font: FONT, weight: 700, color: '#ffd98a', align: 'center' });
  text(`Old Marla weighs your creel and sells gear by lantern light.   You hold ${G.coins} coins · ${G.catches.length} fish today worth ${G.earned}c`,
    x + w / 2, y + 80, { size: 15.5, color: '#cdbfe0', align: 'center', weight: 500 });
  UPGRADES.forEach((up, i) => {
    const cx = x + 36 + i * 288, cy = y + 104, cw = 264, ch = 262;
    const level = G.upgrades[up.id];
    const maxed = level >= 3;
    const cost = maxed ? null : up.costs[level];
    const afford = !maxed && G.coins >= cost;
    ctx.fillStyle = afford ? 'rgba(62,44,84,0.95)' : 'rgba(40,30,58,0.95)';
    rr(cx, cy, cw, ch, 16); ctx.fill();
    ctx.strokeStyle = afford ? 'rgba(255,217,138,0.85)' : 'rgba(160,140,190,0.4)';
    ctx.lineWidth = 2; ctx.stroke();
    drawUpgradeIcon(up.icon, cx + cw / 2, cy + 66, level);
    text(up.name, cx + cw / 2, cy + 128, { size: 20, font: FONT, weight: 700, align: 'center' });
    text(up.desc, cx + cw / 2, cy + 154, { size: 13.5, color: '#cdbfe0', align: 'center', weight: 500 });
    for (let p = 0; p < 3; p += 1) {
      ctx.fillStyle = p < level ? '#ffd968' : 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.arc(cx + cw / 2 - 26 + p * 26, cy + 184, 8, 0, Math.PI * 2); ctx.fill();
    }
    text(`Level ${level} / 3`, cx + cw / 2, cy + 208, { size: 13, color: '#a8e6ff', align: 'center', weight: 700 });
    ctx.fillStyle = maxed ? '#2e8f86' : afford ? '#e8843c' : '#4a3d5e';
    rr(cx + 42, cy + ch - 46, cw - 84, 34, 17); ctx.fill();
    text(maxed ? 'FINEST ON THE LAKE' : `Buy — ${cost} coins  [${i + 1}]`, cx + cw / 2, cy + ch - 28,
      { size: 15, align: 'center', weight: 800 });
  });
  // Species album strip: what the lake still hides.
  text('LAKE ALBUM', x + 36, y + 398, { size: 14, color: '#ffd98a', weight: 800 });
  SPECIES.forEach((sp, i) => {
    const ax = x + 70 + i * 104, ay = y + 434;
    const known = G.seen.has(sp.id);
    ctx.save(); ctx.translate(ax, ay); ctx.globalAlpha = known ? 1 : 0.32;
    drawFish(sp, 0.62, 1.1);
    ctx.restore();
    text(known ? sp.name : '???', ax, ay + 30, { size: 11.5, color: known ? '#fff6e8' : '#8fa3b8', align: 'center', weight: 600 });
  });
  text('Press 1 / 2 / 3 or click to buy · B or ESC to return to the dock', x + w / 2, y + h - 24,
    { size: 14.5, color: '#cdbfe0', align: 'center', weight: 500 });
}
function drawUpgradeIcon(icon, x, y, level) {
  ctx.save(); ctx.translate(x, y);
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 52);
  glow.addColorStop(0, 'rgba(255,205,110,0.4)'); glow.addColorStop(1, 'rgba(255,205,110,0)');
  ctx.fillStyle = glow; ctx.fillRect(-54, -54, 108, 108);
  if (icon === 'rod') {
    ctx.strokeStyle = '#c98d4d'; ctx.lineCap = 'round';
    ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(-42, 34); ctx.quadraticCurveTo(6, -6, 46, -40); ctx.stroke();
    ctx.strokeStyle = 'rgba(240,248,255,0.9)'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(46, -40); ctx.quadraticCurveTo(52, -8, 44, 16); ctx.stroke();
    drawLure(44, 22, 0.9);
    ctx.fillStyle = '#8a94a2'; ctx.beginPath(); ctx.arc(-30, 26, 9, 0, Math.PI * 2); ctx.fill();
  } else if (icon === 'lure') {
    drawLure(0, 0, 2.6);
    ctx.fillStyle = '#ffe9a8';
    for (let i = 0; i < 6; i += 1) {
      const a = i / 6 * Math.PI * 2 + G.t * 0.6;
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(G.t * 4 + i);
      ctx.beginPath(); ctx.arc(Math.cos(a) * 40, Math.sin(a) * 30, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.strokeStyle = 'rgba(240,248,255,0.95)'; ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i <= 40; i += 1) {
      const px = -48 + i * 2.4, py = Math.sin(i * 0.55) * 17;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.fillStyle = '#d8dee8';
    ctx.beginPath(); ctx.arc(52, Math.sin(40 * 0.55) * 17 + 8, 6, 0.6, 4.6); ctx.stroke();
  }
  if (level > 0) text('★'.repeat(level), 0, 48, { size: 17, color: '#ffd968', align: 'center', weight: 900 });
  ctx.restore();
}

function drawTitle() {
  ctx.fillStyle = 'rgba(12,8,24,0.34)'; ctx.fillRect(0, 0, W, H);
  text('EMBERWATER', 640, 118, { size: 88, font: FONT, weight: 700, color: '#ffd98a', align: 'center' });
  text('— THE LAST LIGHT CATCH —', 640, 172, { size: 24, font: FONT, weight: 700, color: '#ffb59d', align: 'center' });
  text('One dusk. One dock. The buyer wants 340 coins of fish before dark —', 640, 212, { size: 18, align: 'center', weight: 500 });
  text('and the Sunscale only rises while the light lasts.', 640, 238, { size: 18, align: 'center', weight: 500 });
  const steps = [
    ['1 · CAST', 'Hold + release mouse\nor SPACE. Aim with\nthe mouse or ↑ ↓.'],
    ['2 · SINK & WAIT', 'W / S or wheel sets lure\ndepth. Each species\ncruises its own layer.'],
    ['3 · HOOK & REEL', 'Click on the ! then hold\nto reel — ease off on\nsurges, mind the green.'],
  ];
  steps.forEach(([head, body], i) => {
    const x = 316 + i * 228, y = 432;
    panel(x, y, 204, 138, 0.86);
    text(head, x + 102, y + 28, { size: 17, font: FONT, weight: 700, color: '#ffd98a', align: 'center' });
    body.split('\n').forEach((line, j) => text(line, x + 102, y + 62 + j * 23, { size: 14.5, color: '#e8def5', align: 'center', weight: 500 }));
  });
  const pulse = 0.82 + Math.sin(G.t * 3.2) * 0.18;
  ctx.fillStyle = '#e8843c'; rr(500, 604, 280, 54, 27); ctx.fill();
  ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 2.4; ctx.stroke();
  text('🎣  START FISHING', 640, 632, { size: 22, align: 'center', weight: 900, alpha: pulse });
  text('Enter or click · B opens the dockside shop · every catch is counted in the creel log', 640, 686,
    { size: 14, color: '#cdbfe0', align: 'center', weight: 500 });
}

function drawDayEnd() {
  ctx.fillStyle = 'rgba(10,6,20,0.66)'; ctx.fillRect(0, 0, W, H);
  const x = 300, y = 66, w = 680, h = 588;
  panel(x, y, w, h, 0.97);
  const met = G.earned >= QUOTA;
  text('🌙 DARK ON EMBERWATER', x + w / 2, y + 46, { size: 36, font: FONT, weight: 700, color: '#ffd98a', align: 'center' });
  text(met ? 'Marla counts the coins twice, then smiles. Quota met — the lantern stays lit another night.'
           : 'Marla shakes her head kindly. The quota slipped away with the light… this time.',
    x + w / 2, y + 84, { size: 15, color: '#cdbfe0', align: 'center', weight: 500 });
  // The day's ledger, itemised.
  const lx = x + 44, lw = w - 88;
  text("THE DAY'S LEDGER", lx, y + 122, { size: 15, color: '#ffd98a', weight: 800 });
  text(`${G.catches.length} catches`, lx + lw, y + 122, { size: 15, color: '#a8e6ff', align: 'right', weight: 700 });
  ctx.strokeStyle = 'rgba(255,201,120,0.45)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(lx, y + 138); ctx.lineTo(lx + lw, y + 138); ctx.stroke();
  const bySpecies = new Map();
  for (const c of G.catches) {
    const row = bySpecies.get(c.species.id) || { species: c.species, n: 0, kg: 0, coins: 0 };
    row.n += 1; row.kg += c.weight; row.coins += c.value;
    bySpecies.set(c.species.id, row);
  }
  const rows = [...bySpecies.values()].sort((a, b) => b.coins - a.coins);
  if (rows.length === 0) text('An empty creel. The fish tell stories about you now.', lx, y + 168, { size: 16, color: '#cdbfe0', weight: 500 });
  rows.slice(0, 7).forEach((row, i) => {
    const ry = y + 164 + i * 40;
    ctx.save(); ctx.translate(lx + 34, ry); drawFish(row.species, 0.52, 1.2); ctx.restore();
    text(`${row.species.name} × ${row.n}`, lx + 76, ry, { size: 17, weight: 700 });
    text(`${row.kg.toFixed(1)} kg`, lx + lw - 110, ry, { size: 15.5, color: '#cdbfe0', align: 'right', weight: 500 });
    text(`${row.coins}c`, lx + lw, ry, { size: 17, color: '#ffd968', align: 'right', weight: 800 });
  });
  const sumY = y + 164 + Math.max(1, Math.min(7, rows.length)) * 40 + 8;
  ctx.strokeStyle = 'rgba(255,201,120,0.45)';
  ctx.beginPath(); ctx.moveTo(lx, sumY); ctx.lineTo(lx + lw, sumY); ctx.stroke();
  const totalKg = G.catches.reduce((s, c) => s + c.weight, 0);
  text(`TOTAL — ${G.catches.length} fish · ${totalKg.toFixed(1)} kg`, lx, sumY + 28, { size: 18, font: FONT, weight: 700 });
  text(`${G.earned} coins`, lx + lw, sumY + 28, { size: 21, color: '#ffd968', align: 'right', weight: 900 });
  text(`Buyer quota ${QUOTA}c — ${met ? 'MET ✓' : `missed by ${QUOTA - G.earned}c`} · coins in purse: ${G.coins}` +
       (G.best ? ` · finest catch: ${G.best.species.name} (${G.best.value}c)` : ''),
    x + w / 2, sumY + 60, { size: 14.5, color: met ? '#7ee787' : '#ffb59d', align: 'center', weight: 700 });
  const grade = G.earned >= 640 ? 'S — Legend of the Lake' : G.earned >= 470 ? 'A — Lantern Keeper'
    : G.earned >= QUOTA ? 'B — Quota Fisher' : G.earned >= 180 ? 'C — Dusk Dabbler' : 'D — Friend of Fish';
  text(`Day ${G.day} grade:  ${grade}`, x + w / 2, y + h - 96, { size: 20, font: FONT, weight: 700, color: '#ffd98a', align: 'center' });
  ctx.fillStyle = '#e8843c'; rr(x + w / 2 - 190, y + h - 70, 380, 48, 24); ctx.fill();
  ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 2.2; ctx.stroke();
  text(`▶  FISH DAY ${G.day + 1} (keep gear & coins)`, x + w / 2, y + h - 45, { size: 17.5, align: 'center', weight: 900 });
  text('B — spend coins at the shop first · R — fresh start', x + w / 2, y + h - 12 + 2, { size: 13, color: '#cdbfe0', align: 'center', weight: 500 });
}

function drawParticles() {
  for (const p of G.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max) * 0.95;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    if (p.bubble) {
      ctx.strokeStyle = 'rgba(220,245,255,0.8)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r + 1.4, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  for (const f of G.floaters) {
    text(f.text, f.x, f.y, { size: 24, color: f.color, align: 'center', weight: 900, alpha: Math.min(1, f.life) });
  }
  // Fireflies over the bank as it darkens.
  const ff = mulberry32(71);
  for (let i = 0; i < 16; i += 1) {
    const x = 30 + ff() * 420 + Math.sin(G.t * 0.7 + i * 2.4) * 22;
    const y = 250 + ff() * 200 + Math.cos(G.t * 0.9 + i * 1.7) * 16;
    const a = Math.max(0, dayProgress() - 0.15) * Math.max(0, Math.sin(G.t * 1.8 + i * 2.9));
    if (a <= 0.02) continue;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 13);
    g.addColorStop(0, `rgba(255,240,160,${a})`); g.addColorStop(1, 'rgba(255,240,160,0)');
    ctx.fillStyle = g; ctx.fillRect(x - 14, y - 14, 28, 28);
  }
}

function render() {
  // Fit the 1280x720 stage into the window, letterboxed.
  const scale = Math.min(canvas.width / W, canvas.height / H);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#141021'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const ox = (canvas.width - W * scale) / 2, oy = (canvas.height - H * scale) / 2;
  ctx.setTransform(scale, 0, 0, scale, ox, oy);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  if (G.shake > 0) ctx.translate(rand(-G.shake, G.shake) * 0.6, rand(-G.shake, G.shake) * 0.6);
  drawSky();
  drawWater();
  drawFishLayer();
  const tip = drawDockAndAngler();
  drawLineAndBobber(tip);
  drawParticles();
  ctx.restore();
  if (G.screen !== 'title') { drawHUD(); if (G.screen === 'play') drawCreelLog(); }
  if (G.screen === 'play') {
    drawDepthGauge(); drawPowerMeter(); drawReelMeters(); drawCaughtCard(); drawHintBar();
    if (G.messageTimer > 0 && G.phase !== 'caught') {
      panel(390, 84, 500, 42, 0.85);
      text(G.message, 640, 106, { size: 17.5, align: 'center', weight: 800, color: '#ffe9c9' });
    }
    if (G.paused) {
      ctx.fillStyle = 'rgba(12,8,24,0.55)'; ctx.fillRect(0, 0, W, H);
      text('⏸ PAUSED', 640, 330, { size: 46, font: FONT, weight: 700, color: '#ffd98a', align: 'center' });
      text('P or ESC to resume · the fish wait with you', 640, 378, { size: 16, color: '#cdbfe0', align: 'center', weight: 500 });
    }
  }
  if (G.screen === 'shop') drawShop();
  if (G.screen === 'title') drawTitle();
  if (G.screen === 'dayend') drawDayEnd();
  if (isMuted()) text('🔇 muted (M)', 1248, 700, { size: 13, color: '#cdbfe0', align: 'right', weight: 600 });
}

// ============================== INPUT ==============================
function toStage(event) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H);
  return {
    x: (event.clientX - rect.left - (rect.width - W * scale) / 2) / scale,
    y: (event.clientY - rect.top - (rect.height - H * scale) / 2) / scale,
  };
}
function press() {
  initAudio();
  if (G.screen === 'title') { startGame(); return; }
  if (G.screen === 'dayend') { nextDay(); return; }
  if (G.screen !== 'play' || G.paused) return;
  if (G.phase === 'aim') startCharge();
  else if (G.phase === 'wait') hook();
  else if (G.phase === 'reel') G.holding = true;
  else if (G.phase === 'caught') { G.caughtTimer = Math.min(G.caughtTimer, 0.05); }
}
function release() {
  if (G.phase === 'charge') releaseCast();
  G.holding = false;
}
function startGame() {
  resetDay(false);
  G.screen = 'play';
  flash('Hold to charge, release to cast. 340 coins before dark!', 3);
  sfx.ui();
}
function nextDay() {
  G.day += 1;
  resetDay(true);
  G.screen = 'play';
  flash(`Day ${G.day} — the lake has restocked itself overnight.`, 2.6);
  sfx.ui();
}

canvas.addEventListener('pointerdown', (e) => {
  const p = toStage(e);
  if (G.screen === 'shop') {
    initAudio();
    for (let i = 0; i < 3; i += 1) {
      const cx = 190 + 36 + i * 288, cy = 82 + 104;
      if (p.x >= cx && p.x <= cx + 264 && p.y >= cy && p.y <= cy + 268) { buyUpgrade(i); return; }
    }
    return;
  }
  press();
});
window.addEventListener('pointerup', release);
canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); initAudio(); reelIn(); });
canvas.addEventListener('pointermove', (e) => {
  if (G.screen !== 'play' || (G.phase !== 'aim' && G.phase !== 'charge')) return;
  const p = toStage(e);
  const tipBase = { x: ANGLER.x + 26, y: ANGLER.y - 96 };
  const a = Math.atan2(p.y - tipBase.y, Math.max(60, p.x - tipBase.x));
  G.angle = Math.max(-1.25, Math.min(-0.18, a));
});
canvas.addEventListener('wheel', (e) => {
  if (G.screen === 'play' && G.phase === 'wait') {
    e.preventDefault();
    G.lureDepth = Math.max(0, Math.min(1, G.lureDepth + Math.sign(e.deltaY) * 0.06));
  }
}, { passive: false });

const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.repeat) { keys.add(e.code); return; }
  keys.add(e.code);
  initAudio();
  const code = e.code;
  if (code === 'Space') { e.preventDefault(); press(); }
  else if (code === 'Enter') {
    if (G.screen === 'title') startGame();
    else if (G.screen === 'dayend') nextDay();
  } else if (code === 'KeyM') { flash(toggleMute() ? 'Sound off.' : 'Sound on.', 1.2); }
  else if (code === 'KeyP' || code === 'Escape') {
    if (G.screen === 'shop') { G.screen = G.shopFrom; sfx.ui(); }
    else if (G.screen === 'play') G.paused = !G.paused;
  } else if (code === 'KeyB') {
    if (G.screen === 'play' && G.phase !== 'reel') { G.shopFrom = 'play'; G.screen = 'shop'; sfx.ui(); }
    else if (G.screen === 'dayend') { G.shopFrom = 'dayend'; G.screen = 'shop'; sfx.ui(); }
    else if (G.screen === 'shop') { G.screen = G.shopFrom; sfx.ui(); }
  } else if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3') {
    if (G.screen === 'shop') buyUpgrade(Number(code.slice(-1)) - 1);
  } else if (code === 'KeyR') {
    if (G.screen === 'dayend' || G.screen === 'play') startGame();
  } else if (code === 'KeyC') {
    reelIn();
  } else if (code === 'KeyW' || code === 'KeyS') {
    if (G.phase === 'wait') G.lureDepth = Math.max(0, Math.min(1, G.lureDepth + (code === 'KeyS' ? 0.07 : -0.07)));
  }
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'Space') release();
});
function pollKeys(dt) {
  if (G.screen !== 'play') return;
  if (G.phase === 'aim' || G.phase === 'charge') {
    if (keys.has('ArrowUp')) G.angle = Math.max(-1.25, G.angle - 1.1 * dt);
    if (keys.has('ArrowDown')) G.angle = Math.min(-0.18, G.angle + 1.1 * dt);
  }
  if (G.phase === 'wait') {
    if (keys.has('KeyW')) G.lureDepth = Math.max(0, G.lureDepth - 0.55 * dt);
    if (keys.has('KeyS')) G.lureDepth = Math.min(1, G.lureDepth + 0.55 * dt);
  }
}

// ============================== SCREENSHOT SCENES ==============================
// ?shot=cover|bite|reel|shop stages a real mid-game moment deterministically:
// genuine catches in the log, a genuine fight on the line, the clock frozen.
function stageShot(name) {
  rng = mulberry32(seed);
  resetDay(false);
  G.screen = 'play';
  G.t = 14.6;
  const logCatch = (speciesIdx, weight, perfect) => {
    const sp = SPECIES[speciesIdx];
    const value = Math.round(weight * sp.value * (perfect ? 1.25 : 1));
    G.catches.push({ species: sp, weight, value, perfect, isNew: false });
    G.seen.add(sp.id); G.earned += value; G.coins += value;
  };
  logCatch(1, 0.8, false); logCatch(0, 0.25, false); logCatch(2, 1.4, true); logCatch(3, 1.9, false);
  G.combo = 3;
  G.best = G.catches[3];
  if (name === 'cover') {
    // The money shot: a Lantern Koi just landed, card up, log and quota in view,
    // line still dripping over the water.
    G.dayLeft = 84;
    logCatch(3, 2.6, true);
    G.combo = 4;
    G.caughtCard = { ...G.catches[G.catches.length - 1], isNew: false };
    G.caughtTimer = 2.6;
    G.phase = 'caught';
    G.bobber = { x: 560, y: WATER_Y, vx: 0, vy: 0, landed: true };
    G.lureDepth = 0.42;
    ripple(560, 30); ripple(430, 18);
    splashAt(392, WATER_Y, 14, '#ffffff');
    floater(296, WATER_Y - 158, `+${G.caughtCard.value} coins`, '#ffd968');
  } else if (name === 'bite') {
    G.dayLeft = 112;
    G.phase = 'wait';
    G.bobber = { x: 742, y: WATER_Y, vx: 0, vy: 0, landed: true };
    G.lureDepth = 0.48;
    const trout = G.fish.find((f) => f.species.id === 'trout') || G.fish[0];
    trout.x = 706; trout.y = WATER_Y + 30 + 0.48 * (BED_Y - WATER_Y - 70);
    trout.dir = 1; trout.state = 'approach';
    G.target = trout; G.nibbles = 3; G.biting = true; G.biteTimer = 0.72;
    ripple(742, 24); ripple(742, 12);
    splashAt(742, WATER_Y, 12, '#ffffff');
    flash('BITE! Click or press SPACE — NOW!', 99);
  } else if (name === 'reel') {
    G.dayLeft = 58;
    const sun = spawnFish(SPECIES[6], 760);
    sun.scale = 1.5; sun.y = WATER_Y + 190; sun.dir = -1;
    G.fish.push(sun);
    G.phase = 'reel';
    G.bobber = { x: 760, y: WATER_Y, vx: 0, vy: 0, landed: true };
    G.fight = {
      fish: sun, weight: 3.4, perfect: true, x: 760, y: WATER_Y + 190,
      dist: 47, stamina: 58, tension: 68, slack: 0,
      surge: 0, surgeWarn: 0.5, surgeTimer: 99,
    };
    G.holding = true;
    ripple(760, 36); splashAt(760, WATER_Y, 16, '#ffe9c9');
  } else if (name === 'shop') {
    G.dayLeft = 66;
    logCatch(4, 3.2, false); logCatch(5, 1.1, true);
    G.upgrades = { rod: 1, lure: 1, line: 0 };
    G.coins = 164;
    G.screen = 'shop'; G.shopFrom = 'play';
    G.phase = 'aim';
  } else {
    G.screen = 'title';
    G.dayLeft = DAY_SECONDS;
  }
  // Settle particles/ripples into the frozen frame.
  for (let i = 0; i < 26; i += 1) {
    for (const p of G.particles) { p.x += p.vx / 60; p.y += p.vy / 60; p.vy += 620 / 60; }
    for (const r of G.ripples) { r.r += 46 / 60; r.alpha -= 0.5 / 60; }
  }
}

// ============================== BOOT ==============================
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();
resetDay(false);
if (shotName) stageShot(shotName);

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!shotName) { pollKeys(dt); update(dt); }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
