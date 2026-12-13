// Procedural sound only: every effect is synthesized with WebAudio, no audio files.
// The context is created on the first user gesture, as browsers require.
let ctx = null;
let master = null;
let muted = false;
let ambientStarted = false;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.55;
  master.connect(ctx.destination);
  startAmbient();
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.55;
  return muted;
}
export function isMuted() { return muted; }

function tone(freq, dur, { type = 'sine', gain = 0.2, slide = 0, delay = 0 } = {}) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(master);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}

function noise(dur, { gain = 0.2, freq = 900, q = 0.8, delay = 0, slide = 0 } = {}) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, (dur * ctx.sampleRate) | 0);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = buf;
  const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.Q.value = q;
  filter.frequency.setValueAtTime(freq, t0);
  if (slide) filter.frequency.exponentialRampToValueAtTime(Math.max(60, freq + slide), t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(g).connect(master);
  src.start(t0);
}

// A slow dusk pad (two detuned triangles through a lowpass) plus soft water noise.
function startAmbient() {
  if (!ctx || ambientStarted) return;
  ambientStarted = true;
  const padGain = ctx.createGain(); padGain.gain.value = 0.035;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 620;
  padGain.connect(lp).connect(master);
  [196, 246.9, 293.7].forEach((f, i) => {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    o.detune.value = i * 4 - 4;
    o.connect(padGain); o.start();
  });
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
  const lfoGain = ctx.createGain(); lfoGain.gain.value = 180;
  lfo.connect(lfoGain).connect(lp.frequency); lfo.start();
  // Water: looped filtered noise, breathing slowly.
  const len = ctx.sampleRate * 3;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i += 1) { last = last * 0.96 + (Math.random() * 2 - 1) * 0.04; d[i] = last * 3; }
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'lowpass'; bp.frequency.value = 480;
  const wg = ctx.createGain(); wg.gain.value = 0.16;
  src.connect(bp).connect(wg).connect(master); src.start();
}

export const sfx = {
  cast() { noise(0.45, { gain: 0.16, freq: 500, slide: 1400, q: 2 }); },
  plop(big = false) {
    tone(big ? 210 : 330, 0.22, { gain: 0.25, slide: -170 });
    noise(0.3, { gain: big ? 0.3 : 0.18, freq: 700, slide: -400 });
  },
  nibble() { tone(660, 0.09, { type: 'triangle', gain: 0.14, slide: 160 }); },
  bite() { tone(880, 0.14, { type: 'square', gain: 0.1 }); tone(1174, 0.2, { type: 'square', gain: 0.1, delay: 0.1 }); },
  hook() { noise(0.2, { gain: 0.22, freq: 1200, slide: 900, q: 2 }); tone(520, 0.18, { type: 'triangle', gain: 0.18, slide: 320 }); },
  reelTick() { noise(0.03, { gain: 0.07, freq: 2600, q: 6 }); },
  splash() { noise(0.5, { gain: 0.26, freq: 900, slide: -550 }); },
  snap() { noise(0.12, { gain: 0.3, freq: 3200, q: 8 }); tone(1400, 0.3, { gain: 0.12, slide: -1100 }); },
  escape() { tone(392, 0.35, { type: 'triangle', gain: 0.16, slide: -180 }); },
  coin() { tone(1318, 0.1, { type: 'square', gain: 0.07 }); tone(1760, 0.22, { type: 'square', gain: 0.07, delay: 0.08 }); },
  catchJingle(rare = false) {
    [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.34, { type: 'triangle', gain: 0.16, delay: i * 0.09 }));
    if (rare) [1318, 1568].forEach((f, i) => tone(f, 0.5, { type: 'triangle', gain: 0.14, delay: 0.4 + i * 0.12 }));
  },
  buy() { sfx.coin(); tone(784, 0.25, { type: 'triangle', gain: 0.14, delay: 0.16 }); },
  deny() { tone(196, 0.22, { type: 'square', gain: 0.08 }); },
  ui() { tone(740, 0.07, { type: 'triangle', gain: 0.09 }); },
  dayEnd() { [392, 330, 262, 392].forEach((f, i) => tone(f, 0.6, { type: 'triangle', gain: 0.14, delay: i * 0.22 })); },
};
