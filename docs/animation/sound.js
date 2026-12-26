// The animation's soundtrack: synthesised effects on cues taken from the timeline (soundCues in
// anim.js) over a soft pad that changes chord with each chapter.
//
// Like the pictures, the soundtrack is a pure function of time: renderSoundtrack() builds the whole
// track at once in an OfflineAudioContext from oscillators, one seeded noise buffer and gain
// envelopes (no sample files, no Math.random). The page plays that buffer from the current time;
// the exporter muxes the same render into the MP4 and WebM.
import { soundCues, CHAPTERS, DURATION, FADE } from './anim.js'

const midi = (m) => 440 * Math.pow(2, (m - 69) / 12)
// small deterministic PRNG (mulberry32)
function prng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// One chord per chapter, voiced around D major: home, wander, and back home for deployment.
const CHORDS = [
  [50, 57, 64, 66], // 0 Meet the agents: D  A  E  F#  (Dadd9)
  [47, 54, 57, 62], // 1 Step k: Bm7
  [43, 50, 54, 59], // 2 Policies act: Gmaj7
  [52, 55, 59, 66], // 3 LLM critic: Em9
  [45, 52, 59, 61], // 4 Parsers: Aadd9
  [42, 49, 52, 57], // 5 Batching: F#m7
  [43, 50, 57, 59], // 6 Double DQN update: G6/9
  [45, 52, 55, 61], // 7 Next iteration: A7-ish
  [50, 57, 61, 66], // 8 Decentralized: Dmaj7
]
const BLIP = { obs: 76, rew: 74, act: 69, credit: 78, task: 81 } // packet pitches (MIDI)

// ---- voices: each schedules a few nodes into the offline graph
function envGain(ctx, t, a, d, v) {
  const g = ctx.createGain()
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(v, t + a)
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d)
  return g
}
function panned(S, dest, pan) {
  const p = S.ctx.createStereoPanner()
  p.pan.value = pan
  p.connect(dest)
  return p
}
// an oscillator with an optional pitch glide and low-pass, under an attack/decay envelope
function tone(S, t, f, o = {}) {
  const { ctx } = S
  const a = o.a ?? 0.004, d = o.d ?? 0.15
  const osc = ctx.createOscillator()
  osc.type = o.type ?? 'sine'
  osc.frequency.setValueAtTime(f, t)
  if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + (o.glide ?? a + d))
  if (o.detune) osc.detune.value = o.detune
  let node = osc
  if (o.lp) {
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = o.lp
    node.connect(lp)
    node = lp
  }
  const g = envGain(ctx, t, a, d, o.v ?? 0.15)
  node.connect(g)
  g.connect(panned(S, o.dest ?? S.sfx, o.pan ?? 0))
  osc.start(t)
  osc.stop(t + a + d + 0.05)
}
// filtered noise, from a random point of the shared seeded buffer
function noise(S, t, o = {}) {
  const { ctx } = S
  const a = o.a ?? 0.002, d = o.d ?? 0.05
  const src = ctx.createBufferSource()
  src.buffer = S.noise
  const f = ctx.createBiquadFilter()
  f.type = o.type ?? 'bandpass'
  f.Q.value = o.q ?? 1
  f.frequency.setValueAtTime(o.f ?? 2000, t)
  if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t + a + d)
  const g = envGain(ctx, t, a, d, o.v ?? 0.1)
  src.connect(f)
  f.connect(g)
  g.connect(panned(S, o.dest ?? S.sfx, o.pan ?? 0))
  src.start(t, S.rand() * (S.noise.duration - 1.2), a + d + 0.05)
}
// a struck bell: inharmonic partials, the higher ones dying sooner
function bell(S, t, f, o = {}) {
  ;[[1, 1, 1.6], [2.01, 0.45, 1.0], [2.76, 0.3, 0.7], [5.4, 0.12, 0.35]].forEach(([k, v, d]) =>
    tone(S, t, f * k, { a: 0.003, d: d * (o.len ?? 1), v: (o.v ?? 0.06) * v, pan: o.pan, dest: o.dest }))
}

const VOICES = {
  whoosh: (S, c) => noise(S, c.t, { a: c.d * 0.85, d: 0.12, f: 2600, f2: 380, q: 1.4, v: 0.16, pan: c.pan }),
  thud: (S, c) => {
    tone(S, c.t, 140, { f2: 48, d: 0.3, v: 0.32, pan: c.pan })
    tone(S, c.t, 300, { type: 'triangle', f2: 190, d: 0.07, v: 0.12, pan: c.pan }) // the wooden knock
    noise(S, c.t, { type: 'lowpass', f: 900, d: 0.06, v: 0.18, pan: c.pan })
  },
  step: (S, c) => {
    noise(S, c.t, { f: 1700, q: 2.2, d: 0.035, v: 0.07, pan: c.pan })
    tone(S, c.t, 230, { f2: 150, d: 0.05, v: 0.05, pan: c.pan })
  },
  effort: (S, c) => tone(S, c.t, 250, { type: 'triangle', f2: 470, glide: 0.14, a: 0.02, d: 0.16, v: 0.11, lp: 1800, pan: c.pan }),
  bonk: (S, c) => {
    tone(S, c.t, 210, { f2: 85, d: 0.32, v: 0.32, pan: c.pan })
    tone(S, c.t, 420, { type: 'triangle', f2: 170, d: 0.12, v: 0.09, pan: c.pan })
  },
  no: (S, c) => [0, 0.15].forEach((dt, i) => tone(S, c.t + dt, i ? 123 : 131, { type: 'sawtooth', a: 0.01, d: 0.16, v: 0.1, lp: 650, pan: c.pan })),
  yes: (S, c) => {
    tone(S, c.t, midi(79), { type: 'triangle', d: 0.22, v: 0.13, pan: c.pan })
    tone(S, c.t + 0.11, midi(86), { type: 'triangle', d: 0.4, v: 0.13, pan: c.pan })
    tone(S, c.t + 0.11, midi(86), { d: 0.5, v: 0.06, pan: c.pan })
  },
  pop: (S, c) => {
    for (let i = 0; i < c.n; i++) {
      const t = c.t + i * 0.075
      tone(S, t, 480 + 60 * i, { f2: 1150 + 90 * i, d: 0.06, v: 0.16, pan: c.pan })
      noise(S, t, { type: 'highpass', f: 3000, d: 0.02, v: 0.05, pan: c.pan })
    }
  },
  chime: (S, c) => bell(S, c.t, midi(88), { v: 0.07, pan: c.pan, len: 0.9 }),
  coin: (S, c) => {
    tone(S, c.t, midi(83), { type: 'square', d: 0.07, v: 0.05, lp: 3200, pan: c.pan })
    tone(S, c.t + 0.075, midi(88), { type: 'square', d: 0.42, v: 0.05, lp: 3200, pan: c.pan })
    tone(S, c.t + 0.075, midi(88), { d: 0.5, v: 0.05, pan: c.pan })
  },
  blip: (S, c) => {
    tone(S, c.t, midi(BLIP[c.k]), { a: 0.003, d: 0.09, v: 0.08, pan: c.pan })
    tone(S, c.t, midi(BLIP[c.k] + 12), { type: 'triangle', a: 0.003, d: 0.05, v: 0.025, pan: c.pan })
  },
  type: (S, c) => {
    noise(S, c.t, { type: 'highpass', f: 2600, d: 0.018, v: 0.11, pan: c.pan })
    tone(S, c.t, 1800, { type: 'square', d: 0.008, v: 0.015, pan: c.pan })
  },
  think: (S, c) => {
    // a soft burble: short glides at seeded pitches
    const n = Math.max(3, Math.round(c.d * 9))
    for (let i = 0; i < n; i++) {
      const f = 320 + S.rand() * 480
      tone(S, c.t + (i * c.d) / n, f, { f2: f * (0.75 + S.rand() * 0.6), a: 0.012, d: 0.08, v: 0.045, lp: 1300, pan: 0.1 })
    }
  },
  click: (S, c) => {
    noise(S, c.t, { f: 4200, q: 3, d: 0.015, v: 0.13, pan: c.pan })
    tone(S, c.t, 1250, { type: 'square', d: 0.008, v: 0.025, pan: c.pan })
  },
  uhoh: (S, c) => {
    tone(S, c.t, midi(67), { type: 'triangle', a: 0.01, d: 0.16, v: 0.12, pan: c.pan })
    tone(S, c.t + 0.18, midi(62), { type: 'triangle', a: 0.01, d: 0.36, v: 0.12, pan: c.pan })
  },
  tick: (S, c) => {
    tone(S, c.t, 1500, { d: 0.03, v: 0.045, pan: c.pan })
    noise(S, c.t, { f: 5000, d: 0.01, v: 0.035, pan: c.pan })
  },
  card: (S, c) => noise(S, c.t, { f: 2400, q: 0.8, a: 0.004, d: 0.05, v: 0.08, pan: c.pan }),
  sweep: (S, c) => {
    const { ctx } = S
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 7
    lp.frequency.setValueAtTime(260, c.t)
    lp.frequency.exponentialRampToValueAtTime(3400, c.t + c.d)
    const g = envGain(ctx, c.t, c.d * 0.75, c.d * 0.5, 0.032)
    lp.connect(g)
    g.connect(panned(S, S.sfx, c.pan))
    for (const det of [-7, 7]) {
      const o = ctx.createOscillator()
      o.type = 'sawtooth'
      o.frequency.value = midi(45)
      o.detune.value = det
      o.connect(lp)
      o.start(c.t)
      o.stop(c.t + c.d * 1.3 + 0.05)
    }
  },
  pop1: (S, c) => tone(S, c.t, 420, { f2: 900, d: 0.08, v: 0.13, pan: c.pan }),
  bell: (S, c) => bell(S, c.t, midi(CHORDS[c.chapter][0] + 24), { v: 0.045, dest: S.music, len: 1.4 }),
}

// The music bed: a detuned pad per chapter chord through a slowly breathing low-pass,
// crossfading at chapter boundaries.
function padFilter(S) {
  const { ctx } = S
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 950
  lp.Q.value = 0.6
  lp.frequency.automationRate = 'k-rate' // the LFO is slow: once per render quantum is plenty
  lp.connect(S.music)
  const lfo = ctx.createOscillator(), depth = ctx.createGain()
  lfo.frequency.value = 0.07
  depth.gain.value = 260
  lfo.connect(depth)
  depth.connect(lp.frequency)
  lfo.start(0)
  lfo.stop(DURATION)
  return lp
}
const padStart = (i) => Math.max(0, CHAPTERS[i].t - 0.8)
function padChord(S, lp, i) {
  const { ctx } = S
  const start = CHAPTERS[i].t, end = CHAPTERS[i + 1]?.t ?? DURATION
  const g = ctx.createGain()
  const t0 = padStart(i), t1 = start + 1.6
  g.gain.setValueAtTime(0, t0)
  g.gain.linearRampToValueAtTime(1, t1)
  g.gain.setValueAtTime(1, Math.max(t1, end - 0.8))
  g.gain.linearRampToValueAtTime(0, Math.min(DURATION, end + 1.6))
  g.connect(lp)
  CHORDS[i].forEach((m, j) => {
    for (const [type, det, v] of [['triangle', -6, 0.05], ['sine', 7, 0.055]]) {
      const o = ctx.createOscillator()
      o.type = type
      o.frequency.value = midi(m)
      o.detune.value = det + (j - 1.5) * 1.5
      const og = ctx.createGain()
      og.gain.value = v
      o.connect(og)
      og.connect(g)
      o.start(t0)
      o.stop(Math.min(DURATION, end + 1.7))
    }
  })
}

// Render the whole soundtrack (stereo, DURATION s). Deterministic: same input, same samples.
export async function renderSoundtrack(sampleRate = 44100) {
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(DURATION * sampleRate), sampleRate })
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -16
  comp.knee.value = 8
  comp.ratio.value = 3
  comp.attack.value = 0.004
  comp.release.value = 0.2
  // then a soft clipper with a -1 dBFS ceiling, so transients (the landing thuds) never clip:
  // y = 0.89 tanh(x / 0.89), nearly linear at normal levels. The curve spans inputs of ±2.
  const CEIL = 0.89, N = 4097
  const curve = new Float32Array(N)
  for (let i = 0; i < N; i++) { const x = ((i / (N - 1)) * 2 - 1) * 2; curve[i] = CEIL * Math.tanh(x / CEIL) }
  const pre = ctx.createGain()
  pre.gain.value = 0.5 // map ±2 onto the shaper's ±1 input range
  const clip = ctx.createWaveShaper()
  clip.curve = curve
  const makeup = ctx.createGain()
  makeup.gain.value = 2 // about +6 dB
  comp.connect(makeup)
  makeup.connect(pre)
  pre.connect(clip)
  clip.connect(ctx.destination)
  // master: fades in and out with the picture, so the loop seam is silent at both ends
  const master = ctx.createGain()
  master.gain.setValueAtTime(0, 0)
  master.gain.linearRampToValueAtTime(1, FADE.in)
  master.gain.setValueAtTime(1, DURATION - FADE.out)
  master.gain.linearRampToValueAtTime(0, DURATION - 0.02)
  master.connect(comp)
  const sfx = ctx.createGain()
  sfx.gain.value = 2
  sfx.connect(master)
  const music = ctx.createGain()
  music.gain.value = 0.125 // the bed sits about 12 dB under the effects
  music.connect(master)

  const rand = prng(20250218)
  const noiseBuf = ctx.createBuffer(1, sampleRate * 3, sampleRate)
  const data = noiseBuf.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1

  const S = { ctx, sfx, music, noise: noiseBuf, rand }
  const lp = padFilter(S)
  // Every node is built just before it sounds: the render pauses every CHUNK s to schedule the
  // next window's voices. Built all at once, the idle nodes for the whole track would be pulled
  // through every render quantum, which makes the render several times slower.
  const jobs = [
    ...CHAPTERS.map((c, i) => [padStart(i), () => padChord(S, lp, i)]),
    ...soundCues().map((c) => [c.t, () => VOICES[c.kind](S, c)]),
  ].sort((p, q) => p[0] - q[0])
  const CHUNK = 2, LEAD = 0.1 // a window's voices are scheduled LEAD s before it starts
  let j = 0
  const runUntil = (end) => { while (j < jobs.length && jobs[j][0] < end) jobs[j++][1]() }
  runUntil(CHUNK)
  for (let T = CHUNK - LEAD; T < DURATION; T += CHUNK) {
    const end = T + LEAD + CHUNK
    ctx.suspend(T).then(() => { runUntil(end); ctx.resume() })
  }
  return ctx.startRendering()
}

// 16-bit PCM WAV of an AudioBuffer (for the exporter)
export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels, n = buffer.length, rate = buffer.sampleRate
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2))
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE')
  str(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true)
  out.setUint32(24, rate, true); out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true)
  str(36, 'data'); out.setUint32(40, n * ch * 2, true)
  const chans = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c))
  let o = 44
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]))
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true)
      o += 2
    }
  }
  return out.buffer
}
