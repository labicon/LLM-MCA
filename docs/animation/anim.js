// LLM-MCA / LLM-TACA explainer: one training iteration on a Level-Based Foraging mockup.
//
// Everything on screen is a pure function of time: render(t) rebuilds the frame from scratch,
// so seek(t) is exact and the exporter can step through frames deterministically.
// World coordinates are the 1600x900 overview of the whole system; a camera (centre + zoom)
// moves over that world. Captions, the cast list and the benchmark strip live in screen space.

import {
  COLORS, T, AGENTS, AGENT_LEVEL, AGENT_COLOR, AGENT_BLURB, APPLE_SPOTS,
  el, mix, lighten, darken, f1, fitCamera, cellXZ, text, smallCaps, piLabel, checkMark, crossMark,
  drawAgent, drawTree, drawApple, nameTag, treeTag, drawBoard, groundPath, chatIcon, pill, avatar,
  chip, taskChip, CHIP, chipKind, wrapLines,
} from './draw.js'

// ---------------------------------------------------------------- time helpers
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x)
const lerp = (a, b, u) => a + (b - a) * u
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
const easeOut = (x) => 1 - Math.pow(1 - x, 3)
const easeIn = (x) => x * x
const back = (x) => { const c1 = 1.70158, c3 = c1 + 1; return x <= 0 ? 0 : 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2) }
const seg = (t, a, b) => clamp01((t - a) / (b - a))
// alpha for something visible during [a, b], fading in/out at the ends
const win = (t, a, b, fi = 0.35, fo = 0.35) => Math.min(seg(t, a, a + fi), 1 - seg(t, b - fo, b))
// 0 -> 1 -> 0 bump over [a, b]
const bump = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin(Math.PI * (t - a) / (b - a)))

function interp(a, b, u) {
  if (typeof a === 'number') return lerp(a, b, u)
  if (Array.isArray(a)) return a.map((v, i) => lerp(v, b[i], u))
  const o = {}
  for (const k in a) o[k] = lerp(a[k], b[k], u)
  return o
}
// A walk between grid cells, as [time, [col, row]] keys: position plus a little hop per cell
// crossed. Agents only ever move along a row or a column, so every leg changes one coordinate.
const manhattan = (a, b) => Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1])
const walkEase = (u) => 0.6 * u + 0.4 * u * u * (3 - 2 * u)
function walk(keys, t) {
  if (t <= keys[0][0]) return { c: keys[0][1], hop: 0 }
  for (let i = 1; i < keys.length; i++) {
    if (t < keys[i][0]) {
      const [t0, a] = keys[i - 1], [t1, b] = keys[i]
      const d = manhattan(a, b)
      if (d < 1e-6) return { c: a, hop: 0 }
      const ue = walkEase(seg(t, t0, t1))
      return { c: interp(a, b, ue), hop: 0.09 * Math.abs(Math.sin(Math.PI * ue * Math.max(1, Math.round(d)))) }
    }
  }
  return { c: keys[keys.length - 1][1], hop: 0 }
}
// walk keys through axis-aligned waypoints over [a, b], each leg timed by its length
function route(pts, a, b) {
  const lens = pts.slice(1).map((p, i) => manhattan(pts[i], p))
  const L = lens.reduce((x, y) => x + y, 0)
  const keys = [[a, pts[0]]]
  let acc = 0
  lens.forEach((l, i) => { acc += l; keys.push([a + (b - a) * (acc / L), pts[i + 1]]) })
  return keys
}
// dev check: a leg that changes both coordinates would cut diagonally across the grid
function checkAxis(keys, label) {
  for (let i = 1; i < keys.length; i++) {
    const [a, b] = [keys[i - 1][1], keys[i][1]]
    if (a[0] !== b[0] && a[1] !== b[1]) console.warn(`[anim] diagonal walk in ${label}: [${a}] -> [${b}] at ${keys[i - 1][0]}`)
  }
}
// point at fraction u along a polyline
function along(pts, u) {
  const lens = []
  let L = 0
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); lens.push(l); L += l }
  let d = clamp01(u) * L
  for (let i = 0; i < lens.length; i++) {
    if (d <= lens[i] || i === lens.length - 1) {
      const k = lens[i] ? d / lens[i] : 0
      return [lerp(pts[i][0], pts[i + 1][0], k), lerp(pts[i][1], pts[i + 1][1], k)]
    }
    d -= lens[i]
  }
  return pts[pts.length - 1]
}
function cubic(p0, p1, p2, p3, n = 24) {
  const out = []
  for (let i = 0; i <= n; i++) {
    const u = i / n, v = 1 - u
    out.push([0, 1].map((k) => v * v * v * p0[k] + 3 * v * v * u * p1[k] + 3 * v * u * u * p2[k] + u * u * u * p3[k]))
  }
  return out
}
const pathD = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'} ${f1(p[0])} ${f1(p[1])}`).join(' ')

// ---------------------------------------------------------------- chapters
// Two clocks. Everything below is scripted on the *story* clock. The *display* clock is what the
// page, the scrubber and the export see: it plays the story at SPEED, with WARPS applied. A warp
// [at, d] at story time `at` either skips -d story seconds (d < 0) or holds the frame for d story
// seconds of extra display time (d > 0: the story clock stops, only ambient motion keeps going).
// render(time) looks everything up at story(time); toDisplay() goes the other way (the sound cues
// are written in story time).
const SPEED = 0.75
const WARPS = [
  [24.6, -1.4], // trim the wait before the critic chapter
  [39.9, 1.6], // hold the task-hint close-up once the dropout curve is drawn
  [63.0, 3.0], // hold the whole framework, with its own caption, before the critic dims
]
const story = (time) => {
  const u = time * SPEED
  let c = 0 // display (in story units) minus story so far
  for (const [at, d] of WARPS) {
    if (u < at + c) break
    if (d > 0 && u < at + c + d) return at
    c += d
  }
  return u - c
}
export const toDisplay = (s) => {
  let c = 0
  for (const [at, d] of WARPS) {
    if (s < at) break
    if (d < 0 && s < at - d) return null
    c += d
  }
  return (s + c) / SPEED
}
const STORY_END = 73.5 // the strip holds a few seconds before the closing fade
export const DURATION = toDisplay(STORY_END)
// fade from / to paper at the loop seam, in display seconds (the soundtrack follows it)
export const FADE = { in: 0.6 / SPEED, out: 1.2 / SPEED }
export const CHAPTERS = [
  { t: 0, title: 'Meet the agents' },
  { t: 13, title: 'Environment step k' },
  { t: 15.8, title: 'Policies act' },
  { t: 22.6, title: 'Centralized LLM critic' },
  { t: 33, title: 'Credit & task parsers' },
  { t: 40, title: 'Batching the credit' },
  { t: 46.6, title: 'Double DQN update' },
  { t: 50.6, title: 'Next iteration' },
  { t: 63.0, title: 'Decentralized rollouts' },
].map((c) => ({ ...c, t: toDisplay(c.t) }))
// the overview during the replay (story 57.9): agents at tree A, credits and targets in, the
// dropout inset and the task lanes showing, packets heading to the critic
export const POSTER_T = toDisplay(57.9)
const chapterAt = (time) => { let i = 0; CHAPTERS.forEach((c, j) => { if (time >= c.t) i = j }); return i }

// ---------------------------------------------------------------- world layout
const ENV = { x: 30, y: 130, w: 560, h: 560 }
const cam = fitCamera({ height: T.camHeight, dist: T.camDist, yaw: T.yaw }, { x: 45, y: 178, w: 530, h: 500 }, T.slabDepth, 1.45)
const TREES = { A: { level: 3, cell: [5, 2] }, B: { level: 1, cell: [1, 5] }, C: { level: 2, cell: [6, 5] } }
const TRAIN = { x: 615, y: 120, w: 960, h: 715 }
const CRITIC = { x: 720, y: 212, w: 470, h: 470 }
const CARD = { x: 745, y: 272, w: 270, h: 232 }
// the card's contents are centred: bullet highlights and the two input chips
const BULLET_W = 190, BULLET_X = CARD.x + (CARD.w - BULLET_W) / 2
const CHIP_W = 150, CHIP_X = CARD.x + (CARD.w - CHIP_W) / 2, CHIP_Y = CARD.y + 148
const LLM = { x: 745, y: 552, w: 270, h: 80 }
const PARSER = { credit: { x: 1050, y: 520, w: 108, h: 58 }, task: { x: 1050, y: 604, w: 108, h: 58 } }
const DROP = { x: 720, y: 700, w: 470, h: 112 }
const PI = { x: 1290, w: 160, h: 96, y: { Alice: 190, Bob: 330, Chad: 470 } }
const PI_BOX = { x: 1282, y: 182, w: 176, h: 390 } // backdrop that DQN updates as a whole
const CHIPX = 1226, CHIPW = 46
const PORT = { obs: 20, credit: 36, task: 70, act: 62 } // y offsets of each π's ports
const DEMUX = { x: 638, y: 200, w: 56, h: 420 }
const MUX = { x: 1490, y: 196, w: 40, h: 380 }
const BUS_Y = 168, LANE_X = 1468 // individualized observations: top bus, then a lane beside the policies
const CREDIT_X = 1196, TASK_X = 1210 // vertical lanes from the parsers
const GRID = { x: 1215, y: 646, w: 238, h: 172 }
const DQN = { x: 1302, y: 596, w: 136, h: 36 }
const DECK = { x: 1480, y: 735 }

// Routing: orthogonal lanes, so no two edges run on top of each other. The few crossings that
// can't be avoided (inputs from opposite sides meeting interleaved ports) get a small hop.
const PATHS = {
  obsEnv: [[520, 130], [520, 88], [662, 88], [662, DEMUX.y - 2]],
  rewEnv: [[532, 130], [532, 98], [674, 98], [674, DEMUX.y - 2]],
  toMini: [[694, 330], [706, 330], [706, BUS_Y], [LANE_X - 13, BUS_Y]],
  toObsChip: [[694, 330], [706, 330], [706, CHIP_Y + 14], [CHIP_X, CHIP_Y + 14]],
  toRewChip: [[694, 520], [716, 520], [716, CHIP_Y + 50], [CHIP_X, CHIP_Y + 50]],
  cardToLLM: [[880, 504], [880, 550]],
  llmToCredit: cubic([1015, 592], [1035, 592], [1025, 549], [1048, 549]),
  llmToTask: cubic([1015, 592], [1035, 592], [1025, 633], [1048, 633]),
  joint: [[MUX.x + MUX.w, 383], [1556, 383], [1556, 40], [430, 40], [430, 128]],
}
const HOPS = {}
AGENTS.forEach((n) => {
  const y = PI.y[n]
  PATHS['obs' + n] = [[LANE_X, BUS_Y + 11], [LANE_X, y + PORT.obs], [PI.x + PI.w + 3, y + PORT.obs]]
  PATHS['credit' + n] = [[1158, 549], [CREDIT_X, 549], [CREDIT_X, y + PORT.credit], [CHIPX, y + PORT.credit]]
  PATHS['task' + n] = [[1158, 633], [TASK_X, 633], [TASK_X, y + PORT.task], [CHIPX, y + PORT.task]]
  PATHS['mux' + n] = [[PI.x + PI.w, y + PORT.act], [MUX.x - 2, y + PORT.act]]
  // the obs lane runs past Alice's and Bob's action arrows; the task lane past Bob's and Chad's credit
  HOPS['mux' + n] = n === 'Chad' ? [] : [[LANE_X, y + PORT.act]]
  HOPS['credit' + n] = n === 'Alice' ? [] : [[TASK_X, y + PORT.credit]]
})

// ---------------------------------------------------------------- the story, as data
const STEP_K = { Alice: -1, Bob: 0, Chad: 2 }
const STEP_WIN = { Alice: 5, Bob: 5, Chad: -2 }
const TARGET = { Alice: 'A', Bob: 'A', Chad: 'B' }
const GRID_VALUES = { Alice: [1, 0, -1, 1, 2], Bob: [0, 1, 0, 1, 3], Chad: [1, 2, 2, 0, -1] }
const GRID_COLS = ['k−2', 'k−1', 'k', 'k+1', 'k+2']

const DROP_AT = { Alice: 0.8, Bob: 2.4, Chad: 4.0 }
const FALL = 0.55
const LAND = Object.fromEntries(AGENTS.map((n) => [n, DROP_AT[n] + FALL]))
const WALKS = {
  // the trips home at 11.8-12.6 retrace the way out, around trees A [5,2] and C [6,5]
  Alice: [[0, [2, 2]], [8.2, [2, 2]], [8.4, [2, 3]], [9.1, [7, 3]], [9.6, [7, 5]], ...route([[7, 5], [7, 3], [2, 3], [2, 2]], 11.8, 12.6),
    [14.0, [2, 2]], [14.5, [1, 2]],
    [50.9, [1, 2]], [51.6, [2, 2]], [52.6, [2, 2]], [52.8, [2, 3]], [53.55, [6, 3]], [53.8, [6, 2]]],
  Bob: [[0, [4, 2]], [6.0, [4, 2]], [6.7, [4, 5]], [7.0, [5, 5]], ...route([[5, 5], [4, 5], [4, 2]], 11.8, 12.6)],
  Chad: [[0, [3, 6]], [14.0, [3, 6]], [14.5, [2, 6]], [50.9, [2, 6]], [51.6, [3, 6]], [52.8, [3, 6]], [53.1, [3, 5]], [53.8, [5, 5]]],
}
for (const n in WALKS) checkAxis(WALKS[n], n)
// "load" attempts: arms up; shake when the attempt fails
const ARMS = { Alice: [[9.8, 10.6], [54.6, 55.9]], Bob: [[7.2, 8.0], [9.8, 10.6], [14.1, 14.9], [54.6, 55.9]], Chad: [] }
const SHAKE = { Bob: [[7.4, 8.0], [14.4, 14.9]] }
const SAD = { Bob: [[7.6, 9.6], [14.8, 16.5]] }
const BUBBLES = [
  { tree: 'C', a: 7.5, b: 9.7, lhs: '1 < 2', ok: false },
  { tree: 'C', a: 10.3, b: 11.8, lhs: '1 + 2 ≥ 2', ok: true },
  { tree: 'A', a: 14.7, b: 18.5, lhs: '1 < 3', ok: false },
  { tree: 'A', a: 55.7, b: 58.6, lhs: '1 + 2 ≥ 3', ok: true },
]
const HARVEST = { C: { at: 10.4, regrow: [11.9, 12.6] }, A: { at: 55.7, regrow: null } }

const CAPTIONS = [
  [0.9, 5.6, 'Three agents are dropped into a world they have never seen.'],
  [13.0, 15.7, 'Training step k: every agent takes one action, and the team shares one reward.'],
  [16.0, 19.3, 'Each agent’s policy π gets only its own slice of the observation…'],
  [19.5, 22.5, '…and picks an action; the multiplexer joins them into one joint action.'],
  [22.7, 24.6, 'During training, the observation and the team reward also go to an LLM critic.'],
  [26.6, 32.9, 'The LLM critic reads a base prompt, plus this step’s observations and reward…'],
  [33.4, 37.8, '…and two parsers turn its reply into a credit and a target tree for each agent.'],
  [38.2, 40.4, 'Task targets guide early training; dropout phases them out before deployment.'],
  [40.6, 46.2, 'Credits are collected over many steps and batched before each gradient update.'],
  [46.9, 50.6, 'Each policy is updated with Double DQN on its own individualized credit.'],
  [51.8, 55.5, 'Many iterations later: Alice and Bob head for tree A together. Chad tags along…'],
  [55.7, 58.3, '1 + 2 ≥ 3: harvested! The team reward is shared, so even Chad gets it.'],
  [58.6, 62.3, 'But the LLM critic’s credit is individual: Chad is caught freeloading.'],
  [62.4, 63.4, 'The full framework: the agents act, the LLM critic gives each one its own credit and task hint, and Double DQN trains each policy on it.'],
  [63.4, STORY_END, 'Decentralized execution: each agent acts with its own policy, from its own observations. No LLM needed.'],
]

// camera: world centre + zoom. Zoom is relative to the full 1600-wide frame; render() scales it
// to STAGE, so a shot keeps the same horizontal framing.
const V = {
  meet: { x: 310, y: 410, z: 1.85 },
  board: { x: 310, y: 410, z: 1.85 },
  overview: { x: 800, y: 445, z: 1 },
  critic: { x: 955, y: 455, z: 1.7 },
  parsers: { x: 1140, y: 440, z: 1.8 },
  hints: { x: 960, y: 650, z: 2.1 },
  grid: { x: 1300, y: 640, z: 2.6 },
  dqn: { x: 1130, y: 470, z: 1.65 },
  board7: { x: 310, y: 410, z: 1.85 },
  small: { x: 795, y: 655, z: 0.92 },
}
const CAM_KEYS = [
  [0, V.meet], [12.6, V.meet], [13.4, V.board], [15.8, V.board], [17.0, V.overview],
  [26.0, V.overview], [27.2, V.critic], [33.0, V.critic], [34.0, V.parsers], [37.8, V.parsers], [38.6, V.hints],
  [39.9, V.hints], [41.0, V.grid], [46.6, V.grid], [47.4, V.dqn], [50.6, V.dqn], [51.8, V.board7],
  [56.8, V.board7], [57.6, V.overview], [58.2, V.overview], [58.9, V.parsers], [62.2, V.parsers], [63.0, V.overview],
  [63.8, V.overview], [64.6, V.small],
]
function camAt(t) {
  if (t <= CAM_KEYS[0][0]) return { ...CAM_KEYS[0][1] }
  for (let i = 1; i < CAM_KEYS.length; i++) {
    if (t < CAM_KEYS[i][0]) {
      const [t0, a] = CAM_KEYS[i - 1], [t1, b] = CAM_KEYS[i]
      const u = ease(seg(t, t0, t1))
      // zoom in log space so pull-backs feel even
      const z = Math.exp(lerp(Math.log(a.z), Math.log(b.z), u))
      return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), z }
    }
  }
  return { ...CAM_KEYS[CAM_KEYS.length - 1][1] }
}

// packets that travel along PATHS: [path, t0, t1, kind, label?]
const PACKETS = [
  // chapter 2: observation -> each policy -> actions -> joint action back to the board
  ['obsEnv', 16.6, 17.4, 'obs'],
  ['toMini', 17.5, 18.4, 'obs'],
  ...AGENTS.map((n, i) => ['obs' + n, 18.45 + i * 0.12, 19.05 + i * 0.12, 'obs', null, n]),
  ...AGENTS.map((n, i) => ['mux' + n, 19.85 + i * 0.1, 20.25 + i * 0.1, 'act', null, n]),
  ['joint', 20.5, 21.9, 'act'],
  // chapter 3: the same observation plus the team reward go to the critic
  ['obsEnv', 22.8, 23.5, 'obs'], ['rewEnv', 22.85, 23.55, 'rew', 'r = 0'],
  ['toObsChip', 23.6, 24.2, 'obs'], ['toRewChip', 23.65, 24.25, 'rew'],
  ...[0, 1, 2, 3, 4].map((i) => ['cardToLLM', 30.0 + i * 0.18, 30.5 + i * 0.18, 'prompt']),
  ['llmToCredit', 32.0, 32.7, 'credit'], ['llmToTask', 32.1, 32.8, 'task'],
  // the fast replay in chapter 7
  ['obsEnv', 56.9, 57.3, 'obs'], ['rewEnv', 56.95, 57.35, 'rew', 'r = 1'],
  ['toObsChip', 57.3, 57.6, 'obs'], ['toRewChip', 57.35, 57.65, 'rew'],
  ...[0, 1, 2].map((i) => ['cardToLLM', 57.65 + i * 0.1, 57.95 + i * 0.1, 'prompt']),
  ['llmToCredit', 58.25, 58.65, 'credit'], ['llmToTask', 58.3, 58.7, 'task'],
]
const PACKET_COLOR = { obs: COLORS.obs, rew: COLORS.reward, act: COLORS.mux, prompt: '#8c7f92', credit: COLORS.feedback, task: COLORS.taca }

// ---------------------------------------------------------------- board scene
function agentState(name, t) {
  const drop = DROP_AT[name]
  if (t < drop) return null
  const w = walk(WALKS[name], t)
  const fall = seg(t, drop, drop + FALL)
  let lift = 7 * (1 - easeIn(fall)) + w.hop
  const tau = t - LAND[name]
  const sq = tau > 0 && tau < 0.7 ? 0.28 * Math.exp(-tau * 7) * Math.cos(tau * 20) : 0
  let arms = 0
  for (const [a, b] of ARMS[name]) arms = Math.max(arms, Math.min(seg(t, a, a + 0.2), 1 - seg(t, b - 0.2, b)))
  if (arms > 0) lift += 0.06 * Math.abs(Math.sin((t - 0) * 9)) * arms
  let shake = 0
  for (const [a, b] of SHAKE[name] ?? []) shake = Math.max(shake, bump(t, a, b))
  let sad = false
  for (const [a, b] of SAD[name] ?? []) if (t >= a && t < b) sad = true
  return { name, col: w.c[0], row: w.c[1], lift, sq, arms, shake, sad, tag: back(seg(t, LAND[name] + 0.05, LAND[name] + 0.4)), falling: fall < 1 }
}

function treeState(id, t) {
  const tr = TREES[id], h = HARVEST[id]
  let apples = tr.level, done = 0
  if (h && t >= h.at) {
    apples = 0; done = 1
    if (h.regrow && t >= h.regrow[0]) { apples = tr.level * ease(seg(t, h.regrow[0], h.regrow[1])); done = 1 - seg(t, h.regrow[0], h.regrow[1]) }
  }
  return { id, ...tr, apples, done, pulse: t > 4.9 && t < 5.8 ? ((t - 4.9) % 0.45) / 0.45 : 0 }
}

function bubble(parent, x, y, lhs, ok, alpha, ui) {
  const g = el('g', { transform: `translate(${f1(x)} ${f1(y)}) scale(${f1(ui * (0.85 + 0.15 * back(Math.min(1, alpha * 1.3))) * 1000) / 1000})`, opacity: alpha }, parent)
  const w = lhs.length * 9 + 50
  el('path', { d: `M ${-w / 2} -32 h ${w} a 6 6 0 0 1 6 6 v 24 a 6 6 0 0 1 -6 6 h ${-w / 2 + 8} l -8 9 l -8 -9 h ${-w / 2 + 8} a 6 6 0 0 1 -6 -6 v -24 a 6 6 0 0 1 6 -6 z`, fill: '#ffffff', stroke: ok ? COLORS.reward : '#b3412f', 'stroke-width': 2 }, g)
  text(g, -w / 2 + 12, -13, lhs, { size: 17, weight: 700, fill: '#33302b', baseline: 'central' })
  ;(ok ? checkMark : crossMark)(g, w / 2 - 15, -13, 10, ok ? COLORS.reward : '#c0392b')
}

function rewardChip(parent, x, y, label, alpha, ui) {
  const g = el('g', { transform: `translate(${f1(x)} ${f1(y)}) scale(${f1(ui * 1000) / 1000})`, opacity: alpha }, parent)
  const w = label.length * 8.5 + 18
  pill(g, -w / 2, -13, w, 26, lighten(COLORS.reward, 0.82), { rx: 13, stroke: COLORS.reward, sw: 1.6 })
  text(g, 0, 1, label, { size: 15, weight: 700, fill: COLORS.reward, anchor: 'middle', baseline: 'central' })
}

function drawEnv(g, t, z, s) {
  const ui = 0.78 * Math.min(1, Math.pow(z, -0.6))
  el('rect', { x: ENV.x, y: ENV.y, width: ENV.w, height: ENV.h, rx: 20, fill: 'none', stroke: T.panelStroke, 'stroke-width': 1.6 }, g)
  smallCaps(g, ENV.x + 22, ENV.y + 32, 'Environment')
  text(g, ENV.x + ENV.w - 22, ENV.y + 32, 'level-based foraging · our mockup', { size: 14, italic: true, fill: '#8a8070', anchor: 'end' })
  glowRect(g, ENV.x, ENV.y, ENV.w, ENV.h, 20, s.glow.env)
  drawBoard(g, cam)

  const agents = AGENTS.map((n) => agentState(n, t)).filter(Boolean)
  const trees = Object.keys(TREES).map((id) => treeState(id, t))
  const xz = (c) => cellXZ(c[0], c[1])

  // LLM-TACA targets: dashed lines on the ground from each agent to its tree
  const taca = s.tacaLines
  if (taca.alpha > 0) {
    const lg = el('g', { opacity: taca.alpha }, g)
    for (const a of agents) {
      const tr = TREES[TARGET[a.name]]
      const from = xz([a.col, a.row]), to = xz(tr.cell)
      el('path', { d: groundPath(cam, from, to, taca.upto), fill: 'none', stroke: COLORS.taca, 'stroke-width': 2.6, 'stroke-dasharray': '7 5', 'stroke-linecap': 'round' }, lg)
    }
    for (const id of ['A', 'B']) {
      const [X, Z] = xz(TREES[id].cell), p = cam(X, 0, Z)
      el('ellipse', { cx: f1(p.x), cy: f1(p.y), rx: f1(0.48 * p.s), ry: f1(0.48 * p.s * Math.sin(cam.pitch)), fill: 'none', stroke: COLORS.taca, 'stroke-width': 2.2, 'stroke-dasharray': '6 5', opacity: taca.upto }, lg)
    }
  }

  const items = [
    ...trees.map((tr) => ({ kind: 'tree', ...tr, X: xz(tr.cell)[0], Z: xz(tr.cell)[1], lift: 0 })),
    ...agents.map((a) => ({ kind: 'agent', ...a, X: xz([a.col, a.row])[0], Z: xz([a.col, a.row])[1] })),
  ].map((it) => ({ ...it, ground: cam(it.X, 0, it.Z), foot: cam(it.X, it.lift, it.Z) }))
    .sort((a, b) => b.ground.d - a.ground.d)

  const overlays = []
  for (const it of items) {
    const sh = it.ground
    const high = it.lift > 0.3
    const shK = it.kind === 'agent' ? clamp01(1 - it.lift / 9) : 1
    const shR = (it.kind === 'tree' ? 0.42 : 0.34) * sh.s * (0.45 + 0.55 * shK)
    el('ellipse', { cx: f1(sh.x), cy: f1(sh.y), rx: f1(shR), ry: f1(shR * Math.sin(cam.pitch)), fill: T.shadow, opacity: T.shadowOpacity * (0.35 + 0.65 * shK), filter: 'url(#shadowBlur)' }, g)
    const k = (it.foot.s / 100) * (it.kind === 'tree' ? 1.3 : 1.12)
    if (it.kind === 'tree') {
      const tg = el('g', { transform: `translate(${f1(it.foot.x)} ${f1(it.foot.y)}) scale(${f1(k * 1000) / 1000})` }, g)
      drawTree(tg, it.level, it.apples)
      // harvested apples fly up and fade
      const h = HARVEST[it.id]
      if (h && t >= h.at && t < h.at + 0.9) {
        const u = seg(t, h.at, h.at + 0.9)
        for (let i = 0; i < it.level; i++) {
          const [ax, ay] = APPLE_SPOTS[i]
          const ag = el('g', { opacity: 1 - u }, tg)
          drawApple(ag, ax + (i - 1) * 30 * u, ay - 90 * easeOut(u) + 40 * u * u, 6.5 * (1 + 0.4 * u))
        }
      }
      overlays.push(() => {
        const tg2 = el('g', { transform: `translate(${f1(it.foot.x)} ${f1(it.ground.y + 0.3 * it.ground.s)}) scale(${f1(ui * 1000) / 1000})` }, g)
        treeTag(tg2, 0, 0, it.id, it.level, { pulse: it.pulse, done: it.done })
      })
    } else {
      if (high) {
        for (const dx of [-0.22, 0, 0.22]) el('line', { x1: f1(it.foot.x + dx * it.foot.s), y1: f1(it.foot.y - 1.3 * it.foot.s), x2: f1(it.foot.x + dx * it.foot.s), y2: f1(it.foot.y - 1.8 * it.foot.s), stroke: '#9aa', 'stroke-width': 2.2, 'stroke-linecap': 'round', opacity: 0.7 }, g)
      }
      const dx = Math.sin(t * 55) * 0.05 * it.foot.s * it.shake
      const ag = el('g', { transform: `translate(${f1(it.foot.x + dx)} ${f1(it.foot.y)}) scale(${f1(k * (1 + 0.6 * it.sq) * 1000) / 1000} ${f1(k * (1 - it.sq) * 1000) / 1000})` }, g)
      drawAgent(ag, it.name, { arms: it.arms, sad: it.sad })
      if (it.arms > 0.2 && !it.shake) {
        // little sparkles while loading
        for (let i = 0; i < 3; i++) {
          const a = t * 4 + i * 2.1, r = 52 + 8 * Math.sin(t * 7 + i)
          const sx = Math.cos(a) * r, sy = -70 + Math.sin(a) * r * 0.6
          el('path', { d: `M ${f1(sx)} ${f1(sy - 6)} L ${f1(sx)} ${f1(sy + 6)} M ${f1(sx - 6)} ${f1(sy)} L ${f1(sx + 6)} ${f1(sy)}`, stroke: '#e0a526', 'stroke-width': 2.4, 'stroke-linecap': 'round', opacity: it.arms }, ag)
        }
      }
      if (!it.falling && it.tag > 0) {
        overlays.push(() => {
          const sc = ui * it.tag
          const tg2 = el('g', { transform: `translate(${f1(it.foot.x)} ${f1(it.ground.y + 0.3 * it.ground.s)}) scale(${f1(sc * 1000) / 1000})` }, g)
          nameTag(tg2, 0, 0, it.name, { pulse: s.levelPulse })
        })
      }
    }
  }
  overlays.forEach((f) => f())

  // bubbles above trees
  for (const b of BUBBLES) {
    const a = win(t, b.a, b.b, 0.25, 0.3)
    if (a <= 0) continue
    const [X, Z] = xz(TREES[b.tree].cell), p = cam(X, 0, Z)
    bubble(g, p.x, p.y - 1.72 * p.s, b.lhs, b.ok, a, ui)
  }
  // reward floats
  const rC = win(t, 10.5, 11.8, 0.2, 0.3)
  if (rC > 0) { const [X, Z] = xz(TREES.C.cell), p = cam(X, 0, Z); rewardChip(g, p.x + 0.9 * p.s, p.y - 1.1 * p.s - 30 * seg(t, 10.5, 11.8), '+1', rC, ui) }
  const rAll = win(t, 56.3, 58.6, 0.25, 0.35)
  if (rAll > 0) {
    for (const a of agents) {
      const [X, Z] = xz([a.col, a.row]), p = cam(X, 0, Z)
      rewardChip(g, p.x, p.y - 1.28 * p.s - 14 * seg(t, 56.3, 58.6), '+1', rAll, ui)
    }
  }
  // Chad dozing next to the tree
  const zz = win(t, 54.4, 57.8, 0.3, 0.3)
  const chad = agents.find((a) => a.name === 'Chad')
  if (zz > 0 && chad) {
    const [X, Z] = xz([chad.col, chad.row]), p = cam(X, 0, Z)
    for (let i = 0; i < 3; i++) {
      const u = ((t * 0.9 + i / 3) % 1)
      text(g, p.x + (0.35 + 0.25 * u) * p.s, p.y - (1.15 + 0.5 * u) * p.s, 'z', { size: (13 + 7 * u) * ui, italic: true, weight: 700, fill: COLORS.chad, opacity: zz * Math.sin(Math.PI * u), halo: T.bg, haloW: 3 })
    }
  }
  // the shared team reward for step k / the later step
  const tr0 = win(t, 15.0, 23.4), tr1 = win(t, 56.4, 58.8)
  if (tr0 > 0) rewardChip(g, ENV.x + ENV.w - 92, ENV.y + 62, 'team reward  0', tr0, ui)
  if (tr1 > 0) rewardChip(g, ENV.x + ENV.w - 92, ENV.y + 62, 'team reward  +1', tr1, ui)
  if (s.legend > 0) text(g, ENV.x + 22, ENV.y + 56, 'dashed orange = target tree from the Task Parser', { size: 14, italic: true, fill: '#7a7a7a', opacity: s.legend, halo: T.bg })
}

// soft gold ring used to point at a block
function glowRect(g, x, y, w, h, rx, a) {
  if (a <= 0) return
  el('rect', { x: x - 5, y: y - 5, width: w + 10, height: h + 10, rx: rx + 5, fill: 'none', stroke: '#e0a526', 'stroke-width': 4, opacity: 0.85 * a }, g)
}

// ---------------------------------------------------------------- system diagram
function systemState(t, wall = t) {
  const s = {}
  s.alpha = t >= 16.5 ? 1 : 0 // individual parts fade in as data reaches them
  s.glow = {
    env: bump(t, 21.8, 22.7),
    train: 0,
    critic: 0,
    pi: bump(t, 47.4, 48.8),
    mux: bump(t, 20.1, 20.8),
    dqn: bump(t, 45.5, 46.6) + bump(t, 47.0, 48.4),
  }
  s.bullets = t < 27.1 ? -1 : Math.min(3, Math.floor((t - 27.1) / 0.6))
  s.bulletsAlpha = 1 - seg(t, 50, 51) // bullet highlighting ends after the critic chapter
  s.obsIn = Math.max(seg(t, 24.2, 24.5) * (1 - seg(t, 50, 51)), bump(t, 57.55, 58.0))
  s.rewIn = Math.max(seg(t, 24.25, 24.55) * (1 - seg(t, 50, 51)), bump(t, 57.6, 58.05))
  s.rewVal = t > 56 ? '1' : '0'
  s.cardGlow = bump(t, 29.4, 30.4) + bump(t, 57.5, 58.0)
  s.think = (t > 30.9 && t < 32.1) || (t > 57.95 && t < 58.3)
  s.llmGlow = bump(t, 30.8, 32.2) + bump(t, 57.9, 58.35)
  s.parserGlow = { credit: bump(t, 32.6, 33.6) + bump(t, 58.55, 59.0), task: bump(t, 32.7, 33.7) + bump(t, 58.6, 59.05) }
  s.credit = {}
  s.task = {}
  AGENTS.forEach((n, i) => {
    // step k credits, then the later step's credits
    const t0 = 34.2 + 0.4 * i, t1 = 58.95 + 0.25 * i
    if (t >= t1) s.credit[n] = { v: STEP_WIN[n], u: seg(t, t1, t1 + 0.4), flash: n === 'Chad' ? bump(t, 59.8, 61.2) : 0 }
    else if (t >= t0) s.credit[n] = { v: STEP_K[n], u: seg(t, t0, t0 + 0.5), fade: 1 - seg(t, 56.8, 57.2) }
    const k0 = 35.6 + 0.4 * i
    if (t >= k0) s.task[n] = { target: TARGET[n], u: seg(t, k0, k0 + 0.5) }
  })
  s.piPulse = Object.fromEntries(AGENTS.map((n, i) => [n, bump(t, 19.1 + 0.12 * i, 19.8 + 0.12 * i) + bump(t, 47.6 + 0.35 * i, 48.4 + 0.35 * i) + bump(t, 59.0 + 0.25 * i, 59.6 + 0.25 * i)]))
  s.piShake = bump(t, 59.9, 61.0)
  s.drop = { alpha: seg(t, 38.2, 38.6), prog: ease(seg(t, 38.5, 39.9)) }
  s.grid = { alpha: appear(t, 41.2, 0.5), cols: [seg(t, 41.0, 41.3), seg(t, 41.1, 41.4), seg(t, 41.3, 41.9), seg(t, 42.3, 42.6), seg(t, 42.8, 43.1)], fly: seg(t, 41.3, 41.9) }
  s.deck = { alpha: seg(t, 43.5, 43.9), t }
  s.dqn = { alpha: seg(t, 43.5, 43.6) }
  s.dim = ease(seg(t, 63.0, 63.8))
  s.tacaLines = { alpha: seg(t, 38.0, 38.3) * (1 - seg(t, 63.0, 63.6)), upto: ease(seg(t, 38.0, 39.2)) }
  s.legend = seg(t, 38.6, 39.0) * (1 - seg(t, 63.0, 63.6))
  s.levelPulse = t > 1.6 && t < 4.4 ? ((t - 1.6) % 0.7) / 0.7 : 0
  s.loop = wall * 1.6 // ambient: keeps turning through holds
  return s
}

const arrowAttrs = (color, marker, o = {}) => ({ fill: 'none', stroke: color, 'stroke-width': o.w ?? 2.2, 'marker-end': `url(#${marker})`, 'stroke-dasharray': o.dash, 'stroke-linejoin': 'round' })

// The diagram builds itself as data moves: every edge draws in behind the first packet that
// travels it, and every block fades in just before its first data arrives. Positions never
// change, so the empty space is already reserved for what comes later.
const FIRST = {}
for (const [path, t0, t1] of PACKETS) if (!FIRST[path]) FIRST[path] = [t0, t1]
const appear = (t, at, d = 0.4) => ease(seg(t, at - d, at))
function prefix(pts, u) {
  if (u >= 1) return pts
  const lens = []
  let L = 0
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); lens.push(l); L += l }
  const out = [pts[0]]
  let d = u * L
  for (let i = 0; i < lens.length; i++) {
    if (d <= lens[i]) { const k = lens[i] ? d / lens[i] : 0; out.push([lerp(pts[i][0], pts[i + 1][0], k), lerp(pts[i][1], pts[i + 1][1], k)]); break }
    out.push(pts[i + 1]); d -= lens[i]
  }
  return out
}
// an edge that draws itself over [a, b]; the arrowhead appears once it reaches its target
function edge(g, pts, [a, b], t, color, marker, o = {}) {
  const u = (o.e ?? ease)(seg(t, a, b))
  if (u <= 0) return
  const attrs = arrowAttrs(color, marker, o)
  if (u < 1) delete attrs['marker-end']
  el('path', { d: hopPath(prefix(pts, u), o.hops), ...attrs, opacity: o.opacity }, g)
}
// polyline with a small semicircular hop wherever a horizontal segment passes a hop point
function hopPath(pts, hops = [], r = 5) {
  let d = `M ${f1(pts[0][0])} ${f1(pts[0][1])}`
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]
    if (Math.abs(y1 - y0) < 0.5) {
      const dir = Math.sign(x1 - x0)
      const on = hops.filter(([hx, hy]) => Math.abs(hy - y0) < 0.5 && (hx - x0) * dir > r && (x1 - hx) * dir > r)
        .sort((p, q) => (p[0] - q[0]) * dir)
      for (const [hx] of on) d += ` L ${f1(hx - r * dir)} ${f1(y0)} A ${r} ${r} 0 0 ${dir > 0 ? 1 : 0} ${f1(hx + r * dir)} ${f1(y0)}`
    }
    d += ` L ${f1(x1)} ${f1(y1)}`
  }
  return d
}
const junction = (g, x, y, color) => el('circle', { cx: x, cy: y, r: 3.6, fill: color }, g)
const sub = (g, a, o = {}) => (a > 0 ? el('g', { opacity: f1(a * (o.k ?? 1) * 1000) / 1000 }, g) : null)

function drawSystem(g, t, s) {
  const dimA = 1 - 0.78 * s.dim // critic/training parts fade at deployment
  // ---- arrows between the board and training
  edge(g, PATHS.obsEnv, FIRST.obsEnv, t, COLORS.obs, 'arrowGold')
  edge(g, PATHS.rewEnv, FIRST.rewEnv, t, COLORS.reward, 'arrowGreen')
  const ol = sub(g, appear(t, FIRST.obsEnv[0] + 0.5))
  if (ol) text(ol, 528, 76, 'Observations', { size: 15, italic: true, weight: 700, fill: COLORS.obs })
  const rl = sub(g, appear(t, FIRST.rewEnv[0] + 0.5))
  if (rl) text(rl, 623, 76, '& Global Reward', { size: 15, italic: true, weight: 700, fill: COLORS.reward })
  edge(g, PATHS.joint, FIRST.joint, t, COLORS.mux, 'arrowBlue', { w: 2.4 })
  const jl = sub(g, appear(t, FIRST.joint[0] + 0.8))
  if (jl) text(jl, 940, 31, 'Joint Action', { size: 15, italic: true, weight: 700, fill: COLORS.mux, anchor: 'middle' })

  // ---- training panel (outlined as the first data reaches it)
  const tg = sub(g, appear(t, FIRST.obsEnv[1], 0.6))
  if (tg) {
    el('rect', { x: TRAIN.x, y: TRAIN.y, width: TRAIN.w, height: TRAIN.h, rx: 22, fill: 'none', stroke: T.panelStroke, 'stroke-width': 1.6 }, tg)
    smallCaps(tg, 640, 150, 'Centralized policy training')
    loopIcon(tg, 972, 145, s.loop, s.glow.dqn)
  }

  // ---- demultiplexer, then the observation bus to the policies
  const dm = sub(g, appear(t, FIRST.obsEnv[1]))
  if (dm) drawDemux(dm, t)
  edge(g, PATHS.toMini, FIRST.toMini, t, COLORS.obs, 'arrowGold')
  const sp = sub(g, appear(t, FIRST.toMini[1]))
  if (sp) {
    text(sp, LANE_X - 24, BUS_Y - 8, 'Individualized Observations', { size: 14, italic: true, fill: COLORS.obs, anchor: 'end' })
    pill(sp, LANE_X - 11, BUS_Y - 11, 22, 22, lighten(COLORS.obs, 0.8), { rx: 6, stroke: COLORS.obs, sw: 1.6 })
    AGENTS.forEach((n, i) => el('circle', { cx: LANE_X - 6 + 6 * i, cy: BUS_Y, r: 2.4, fill: AGENT_COLOR[n] }, sp))
  }
  AGENTS.forEach((n, i) => {
    edge(g, PATHS['obs' + n], FIRST['obs' + n], t, COLORS.obs, 'arrowGold', { w: 1.8 })
    // where a later tap leaves the shared lane
    if (i < 2 && t > FIRST['obs' + AGENTS[i + 1]][0] + 0.1) junction(g, LANE_X, PI.y[n] + PORT.obs, COLORS.obs)
  })

  // ---- critic panel
  const cg = sub(g, appear(t, FIRST.toObsChip[1], 0.6), { k: dimA }) ?? el('g', { opacity: 0 }, g)
  const cg0 = cg
  pill(cg, CRITIC.x, CRITIC.y, CRITIC.w, CRITIC.h, COLORS.criticBg, { rx: 22 })
  text(cg, CRITIC.x + 25, CRITIC.y + 40, 'Centralized LLM Critic', { size: 23, weight: 700, fill: '#2b2b2b' })
  edge(g, PATHS.toObsChip, FIRST.toObsChip, t, COLORS.obs, 'arrowGold', { opacity: dimA })
  edge(g, PATHS.toRewChip, FIRST.toRewChip, t, COLORS.reward, 'arrowGreen', { opacity: dimA })
  if (t > FIRST.toObsChip[0] + 0.1) junction(g, 706, 330, COLORS.obs)

  // base prompt card
  pill(cg, CARD.x, CARD.y, CARD.w, CARD.h, '#ffffff', { rx: 12, stroke: '#9a9a9a', dash: '5 4', sw: 1.2 })
  glowRect(cg, CARD.x, CARD.y, CARD.w, CARD.h, 12, s.cardGlow)
  text(cg, CARD.x + 16, CARD.y + 30, 'Base Prompt', { size: 20, weight: 700, fill: '#1f4e6e' })
  ;['Environment Info', 'Input Description', 'Definitions', 'Task Query'].forEach((label, i) => {
    const y = CARD.y + 60 + i * 24
    const on = i <= s.bullets ? s.bulletsAlpha : 0
    if (on > 0) pill(cg, BULLET_X, y - 15, BULLET_W, 21, lighten('#1f4e6e', 0.85), { rx: 6, opacity: on })
    el('circle', { cx: BULLET_X + 11, cy: y - 5, r: 2.8, fill: '#1f4e6e' }, cg)
    text(cg, BULLET_X + 21, y, label, { size: 16, fill: '#2f4f66', weight: on > 0.5 ? 700 : 400 })
  })
  const oc = { x: CHIP_X, y: CHIP_Y }
  pill(cg, oc.x, oc.y, CHIP_W, 28, mix(lighten(COLORS.obs, 0.85), lighten(COLORS.obs, 0.55), s.obsIn), { rx: 8, stroke: s.obsIn > 0 ? COLORS.obs : 'none', sw: 1.5 * s.obsIn })
  text(cg, oc.x + 12, oc.y + 15, 'Observations', { size: 15, weight: 700, fill: darken(COLORS.obs, 0.3), baseline: 'central' })
  if (s.obsIn > 0) for (let i = 0; i < 3; i++) el('circle', { cx: oc.x + 112 + i * 11, cy: oc.y + 14, r: 3.4, fill: AGENT_COLOR[AGENTS[i]], opacity: s.obsIn }, cg)
  pill(cg, oc.x, oc.y + 36, CHIP_W, 28, mix(lighten(COLORS.reward, 0.85), lighten(COLORS.reward, 0.6), s.rewIn), { rx: 8, stroke: s.rewIn > 0 ? COLORS.reward : 'none', sw: 1.5 * s.rewIn })
  text(cg, oc.x + 12, oc.y + 51, 'Global Reward', { size: 15, weight: 700, fill: COLORS.reward, baseline: 'central' })
  if (s.rewIn > 0) text(cg, oc.x + 134, oc.y + 51, s.rewVal, { size: 16, weight: 700, fill: COLORS.reward, anchor: 'middle', baseline: 'central', opacity: s.rewIn })

  // LLM
  edge(cg, PATHS.cardToLLM, FIRST.cardToLLM, t, '#3a3a3a', 'arrowDark')
  const lg0 = sub(cg, appear(t, FIRST.cardToLLM[1]))
  if (lg0) {
    pill(lg0, LLM.x, LLM.y, LLM.w, LLM.h, lighten(COLORS.llmMid, 0.8), { rx: 28 })
    glowRect(lg0, LLM.x, LLM.y, LLM.w, LLM.h, 28, s.llmGlow)
    const dots = s.think ? [0, 1, 2].map((i) => 4 * Math.max(0, Math.sin(t * 12 - i * 0.9))) : [0, 0, 0]
    chatIcon(lg0, LLM.x + 48, LLM.y + LLM.h / 2 - 3, COLORS.llm, dots)
    text(lg0, LLM.x + 88, LLM.y + 36, 'LLM', { size: 26, weight: 700, fill: COLORS.llm })
    text(lg0, LLM.x + 88, LLM.y + 60, 'Gemma-7B', { size: 16, fill: lighten(COLORS.llm, 0.25) })
  }

  // parsers
  edge(cg, PATHS.llmToCredit, FIRST.llmToCredit, t, '#3a3a3a', 'arrowDark', { w: 2 })
  edge(cg, PATHS.llmToTask, FIRST.llmToTask, t, '#3a3a3a', 'arrowDark', { w: 2 })
  for (const [key, label, fill, ink] of [['credit', 'Credit', lighten(COLORS.feedback, 0.78), COLORS.feedbackDark], ['task', 'Task', lighten(COLORS.taca, 0.78), darken(COLORS.taca, 0.4)]]) {
    const p = PARSER[key]
    const pg = sub(cg0, appear(t, FIRST[key === 'credit' ? 'llmToCredit' : 'llmToTask'][1]))
    if (!pg) continue
    pill(pg, p.x, p.y, p.w, p.h, fill, { rx: 16 })
    glowRect(pg, p.x, p.y, p.w, p.h, 16, s.parserGlow[key])
    text(pg, p.x + p.w / 2, p.y + 24, label, { size: 17, weight: 700, fill: ink, anchor: 'middle' })
    text(pg, p.x + p.w / 2, p.y + 44, 'Parser', { size: 17, weight: 700, fill: ink, anchor: 'middle' })
  }

  // ---- policies: backdrop (appears with DQN), blocks, actions, multiplexer
  const bx = sub(g, appear(t, 45.8))
  if (bx) pill(bx, PI_BOX.x, PI_BOX.y, PI_BOX.w, PI_BOX.h, lighten(COLORS.pi, 0.8), { rx: 26, stroke: lighten(COLORS.mux, 0.45), sw: 1.4, dash: '6 4' })
  if (t > FIRST.obsChad[1]) glowRect(g, PI_BOX.x, PI_BOX.y, PI_BOX.w, PI_BOX.h, 26, s.glow.pi)
  AGENTS.forEach((n) => {
    const y = PI.y[n], col = AGENT_COLOR[n]
    const pa = appear(t, FIRST['obs' + n][1])
    if (pa <= 0) return
    const shake = n === 'Chad' ? Math.sin(t * 50) * 4 * s.piShake : 0
    const pg = el('g', { transform: `translate(${f1(shake)} 0)`, opacity: f1(pa * 1000) / 1000 }, g)
    const pulse = Math.min(1, s.piPulse[n])
    if (pulse > 0) pill(pg, PI.x - 5 * pulse, y - 5 * pulse, PI.w + 10 * pulse, PI.h + 10 * pulse, 'none', { rx: 22, stroke: COLORS.mux, sw: 3, opacity: 1 - 0.6 * pulse })
    if (n === 'Chad' && s.piShake > 0) pill(pg, PI.x - 4, y - 4, PI.w + 8, PI.h + 8, 'none', { rx: 22, stroke: '#c0392b', sw: 3, opacity: s.piShake })
    pill(pg, PI.x, y, PI.w, PI.h, mix(lighten(COLORS.pi, 0.2), lighten(COLORS.pi, 0.45), pulse), { rx: 20 })
    el('path', { d: `M ${PI.x + 20} ${y} h 30 v ${PI.h} h -30 a 20 20 0 0 1 -20 -20 v ${-(PI.h - 40)} a 20 20 0 0 1 20 -20 z`, fill: lighten(col, 0.55) }, pg)
    avatar(pg, PI.x + 25, y + PI.h - 14, n, 0.5)
    piLabel(pg, PI.x + 66, y + 62, n)
    edge(g, PATHS['mux' + n], FIRST['mux' + n], t, COLORS.mux, 'arrowBlue', { hops: HOPS['mux' + n] })
  })
  const xg = sub(g, appear(t, FIRST.muxAlice[1]))
  if (xg) drawMux(xg, s)

  // ---- lanes from the parsers to each π, with the chips riding them
  const fg = el('g', { opacity: dimA }, g)
  AGENTS.forEach((n, i) => {
    const y = PI.y[n]
    const c0 = 34.2 + 0.4 * i, k0 = 35.6 + 0.4 * i // when each chip first travels
    edge(fg, PATHS['credit' + n], [c0, c0 + 0.5], t, COLORS.feedback, 'arrowFb', { e: easeOut, hops: HOPS['credit' + n] })
    edge(fg, PATHS['task' + n], [k0, k0 + 0.5], t, COLORS.taca, 'arrowTaca', { dash: '6 4', e: easeOut })
    if (i < 2 && t > c0 + 0.5) junction(fg, CREDIT_X, PI.y[AGENTS[i + 1]] + PORT.credit, COLORS.feedback)
    if (i < 2 && t > k0 + 0.5) junction(fg, TASK_X, PI.y[AGENTS[i + 1]] + PORT.task, COLORS.taca)
    edge(fg, [[CHIPX + CHIPW, y + PORT.credit], [PI.x - 3, y + PORT.credit]], [c0 + 0.5, c0 + 0.7], t, COLORS.feedback, 'arrowFb', { w: 2 })
    edge(fg, [[CHIPX + CHIPW, y + PORT.task], [PI.x - 3, y + PORT.task]], [k0 + 0.5, k0 + 0.7], t, COLORS.taca, 'arrowTaca', { w: 2, dash: '4 3' })
    const c = s.credit[n]
    if (c) {
      const [x, yy] = along(PATHS['credit' + n], easeOut(c.u))
      const k = 0.55 + 0.45 * c.u, w = CHIPW * k, h = 26 * k
      const cgp = el('g', { opacity: (c.fade ?? 1) * Math.min(1, c.u * 3) }, fg)
      const xx = c.u >= 1 ? CHIPX : x - w / 2
      if (c.flash > 0) pill(cgp, xx - 6, yy - h / 2 - 6, w + 12, h + 12, '#e04a3a', { rx: 12, opacity: 0.35 * c.flash })
      chip(cgp, xx, yy - h / 2, w, h, c.v, { size: 17 * k })
    }
    const tk = s.task[n]
    if (tk) {
      const [x, yy] = along(PATHS['task' + n], easeOut(tk.u))
      const k = 0.55 + 0.45 * tk.u, w = CHIPW * k, h = 26 * k
      const tgp = el('g', { opacity: Math.min(1, tk.u * 3) }, fg)
      taskChip(tgp, tk.u >= 1 ? CHIPX : x - w / 2, yy - h / 2, w, h, tk.target)
    }
  })

  // ---- task-hint dropout (LLM-TACA)
  if (s.drop.alpha > 0) {
    const dg = el('g', { opacity: s.drop.alpha * dimA }, g)
    pill(dg, DROP.x, DROP.y, DROP.w, DROP.h, '#ffffff', { rx: 16, stroke: COLORS.taca, sw: 1.4, dash: '6 4' })
    text(dg, DROP.x + 22, DROP.y + 28, 'Task hints', { size: 16, weight: 700, fill: darken(COLORS.taca, 0.4) })
    text(dg, DROP.x + 108, DROP.y + 28, 't', { font: 'lm', italic: true, size: 19, fill: darken(COLORS.taca, 0.4) })
    text(dg, DROP.x + 115, DROP.y + 33, 'k', { font: 'lm', italic: true, size: 13, fill: darken(COLORS.taca, 0.4) })
    text(dg, DROP.x + 22, DROP.y + 50, 'dropout over training', { size: 14, italic: true, fill: '#776' })
    const ax = { x: DROP.x + 190, y: DROP.y + 18, w: 118, h: 70 }
    el('path', { d: `M ${ax.x} ${ax.y} L ${ax.x} ${ax.y + ax.h} L ${ax.x + ax.w} ${ax.y + ax.h}`, fill: 'none', stroke: '#8a8070', 'stroke-width': 1.4 }, dg)
    const pts = []
    const n = 30
    for (let i = 0; i <= n * s.drop.prog; i++) {
      const u = i / n
      pts.push([ax.x + u * ax.w, ax.y + ax.h - ax.h * (u < 0.15 ? 0 : u > 0.85 ? 1 : (u - 0.15) / 0.7)])
    }
    if (pts.length > 1) {
      el('path', { d: pathD(pts) + ` L ${f1(pts[pts.length - 1][0])} ${ax.y + ax.h} L ${ax.x} ${ax.y + ax.h} Z`, fill: lighten(COLORS.taca, 0.75), stroke: 'none' }, dg)
      el('path', { d: pathD(pts), fill: 'none', stroke: COLORS.taca, 'stroke-width': 2.4 }, dg)
    }
    text(dg, ax.x + ax.w / 2, ax.y + ax.h + 15, 'training →', { size: 12, italic: true, fill: '#8a8070', anchor: 'middle' })
    text(dg, ax.x - 6, ax.y + 9, '100%', { size: 12, fill: '#8a8070', anchor: 'end' })
    text(dg, DROP.x + DROP.w - 18, DROP.y + 52, 'removed', { size: 15, italic: true, weight: 700, fill: darken(COLORS.taca, 0.35), anchor: 'end', opacity: seg(t, 39.3, 39.6) })
    text(dg, DROP.x + DROP.w - 18, DROP.y + 70, 'before deployment', { size: 15, italic: true, weight: 700, fill: darken(COLORS.taca, 0.35), anchor: 'end', opacity: seg(t, 39.3, 39.6) })
  }

  // ---- credit grid, batch deck, DQN
  if (s.grid.alpha > 0) drawGrid(el('g', { opacity: s.grid.alpha * dimA }, g), t, s)
  if (s.dqn.alpha > 0) drawUpdate(el('g', { opacity: s.dqn.alpha * dimA }, g), t, s)

  if (s.dim > 0) {
    const lg = el('g', { opacity: s.dim }, g)
    pill(lg, CRITIC.x + 75, CRITIC.y + CRITIC.h / 2 - 30, 320, 60, '#ffffff', { rx: 30, stroke: COLORS.llmMid, sw: 2 })
    text(lg, CRITIC.x + CRITIC.w / 2, CRITIC.y + CRITIC.h / 2 - 6, 'LLM critic: training only', { size: 21, weight: 700, fill: COLORS.llm, anchor: 'middle' })
    text(lg, CRITIC.x + CRITIC.w / 2, CRITIC.y + CRITIC.h / 2 + 17, 'not needed at deployment', { size: 15, italic: true, fill: '#6b5560', anchor: 'middle' })
  }
}

// Demultiplexer: one input on top, a labelled output port per stream.
function drawDemux(g) {
  const D = DEMUX, cx = D.x + D.w / 2
  pill(g, D.x, D.y, D.w, D.h, '#ece8df', { rx: 16, stroke: '#a39d90', sw: 1.4 })
  // fork glyph: one stream in, two out
  el('path', { d: `M ${cx} ${D.y + 14} V ${D.y + 26} M ${cx} ${D.y + 26} L ${cx - 9} ${D.y + 38} M ${cx} ${D.y + 26} L ${cx + 9} ${D.y + 38}`, fill: 'none', stroke: '#7d776b', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, g)
  el('circle', { cx: cx - 9, cy: D.y + 40, r: 3, fill: COLORS.obs }, g)
  el('circle', { cx: cx + 9, cy: D.y + 40, r: 3, fill: COLORS.reward }, g)
  const lab = el('g', { transform: `translate(${cx} 425) rotate(-90)` }, g)
  text(lab, 0, 0, 'Demultiplexer', { size: 16, fill: '#555', anchor: 'middle', baseline: 'central' })
  for (const [y, color, label] of [[330, COLORS.obs, 'obs'], [520, COLORS.reward, 'reward']]) {
    text(g, D.x + D.w - 10, y + 4, label, { size: 12, italic: true, weight: 700, fill: darken(color, 0.15), anchor: 'end' })
    el('circle', { cx: D.x + D.w, cy: y, r: 5, fill: color, stroke: '#ffffff', 'stroke-width': 1.6 }, g)
  }
}

// Multiplexer: one coloured input port per agent's action, one joint-action output.
function drawMux(g, s) {
  const M = MUX, cx = M.x + M.w / 2
  pill(g, M.x, M.y, M.w, M.h, COLORS.mux, { rx: 14, stroke: COLORS.muxDark, sw: 1.2 })
  glowRect(g, M.x - 2, M.y, M.w + 4, M.h, 14, s.glow.mux)
  AGENTS.forEach((n) => el('circle', { cx: M.x, cy: PI.y[n] + PORT.act, r: 5, fill: AGENT_COLOR[n], stroke: '#ffffff', 'stroke-width': 1.6 }, g))
  el('circle', { cx: M.x + M.w, cy: 383, r: 5, fill: '#ffffff', stroke: COLORS.muxDark, 'stroke-width': 1.6 }, g)
  // merge glyph: three streams into one
  el('path', { d: `M ${cx - 9} ${M.y + 14} L ${cx} ${M.y + 26} M ${cx} ${M.y + 14} L ${cx} ${M.y + 26} M ${cx + 9} ${M.y + 14} L ${cx} ${M.y + 26} M ${cx} ${M.y + 26} V ${M.y + 38}`, fill: 'none', stroke: '#ffffff', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, g)
  const lab = el('g', { transform: `translate(${cx} 450) rotate(-90)` }, g)
  text(lab, 0, 0, 'Multiplexer', { size: 16, fill: '#ffffff', anchor: 'middle', baseline: 'central' })
}

function loopIcon(g, x, y, ang, glow) {
  const lg = el('g', { transform: `translate(${x} ${y}) rotate(${f1((ang * 57.3) % 360)})` }, g)
  el('path', { d: 'M 9 -5 A 10 10 0 1 0 10 3', fill: 'none', stroke: mix(T.labelInk, '#e0a526', clamp01(glow)), 'stroke-width': 2.4, 'stroke-linecap': 'round' }, lg)
  el('path', { d: 'M 5 -8 L 10 -4 L 13 -10', fill: 'none', stroke: mix(T.labelInk, '#e0a526', clamp01(glow)), 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, lg)
}

function gridCell(j, i) { return { x: GRID.x + 56 + j * 36, y: GRID.y + 52 + i * 36 } }
function drawGrid(g, t, s) {
  pill(g, GRID.x, GRID.y, GRID.w, GRID.h, '#ffffff', { rx: 14, stroke: T.panelStroke, sw: 1.4 })
  smallCaps(g, GRID.x + 14, GRID.y + 20, 'Credit per step', { size: 11.5 })
  GRID_COLS.forEach((c, j) => {
    const p = gridCell(j, 0)
    text(g, p.x + 16, GRID.y + 40, c, { size: 13, italic: true, fill: '#776', anchor: 'middle', opacity: Math.max(0.3, s.grid.cols[j]) })
  })
  AGENTS.forEach((n, i) => {
    const p = gridCell(0, i)
    avatar(g, GRID.x + 28, p.y + 26, n, 0.22)
    GRID_VALUES[n].forEach((v, j) => {
      const a = s.grid.cols[j]
      const c = gridCell(j, i)
      if (a <= 0) { pill(g, c.x, c.y + 3, 32, 24, 'none', { rx: 7, stroke: '#ddd6c8', sw: 1, dash: '3 3' }); return }
      if (j === 2 && s.grid.fly < 1) {
        // this step's credits fly in from the chip column
        const from = [CHIPX, PI.y[n] + PORT.credit - 13], u = easeOut(s.grid.fly)
        chip(g, lerp(from[0], c.x, u), lerp(from[1], c.y + 3, u), lerp(CHIPW, 32, u), lerp(26, 24, u), v, { size: 14 })
        return
      }
      const gg = el('g', { opacity: a }, g)
      chip(gg, c.x, c.y + 3, 32, 24, v, { size: 14 })
    })
  })
  // outline the current step k
  const c0 = gridCell(2, 0)
  el('rect', { x: c0.x - 4, y: c0.y - 2, width: 40, height: 3 * 36 - 2, rx: 9, fill: 'none', stroke: COLORS.feedbackDark, 'stroke-width': 1.8, opacity: s.grid.cols[2] }, g)
}

const DECK_N = 14
function drawUpdate(g, t, s) {
  // DQN block with its arrows into each π
  // DQN appears as the batch is handed to it, then updates the policies as one group
  const pp = sub(g, appear(t, 45.8))
  if (pp) {
    pill(pp, DQN.x, DQN.y, DQN.w, DQN.h, lighten(COLORS.pi, 0.2), { rx: 14, stroke: COLORS.mux, sw: 1.6 })
    glowRect(pp, DQN.x, DQN.y, DQN.w, DQN.h, 14, s.glow.dqn)
    text(pp, DQN.x + DQN.w / 2, DQN.y + 24, 'Double DQN', { size: 18, weight: 700, fill: COLORS.muxDark, anchor: 'middle' })
  }
  edge(g, [[DQN.x + DQN.w / 2, DQN.y], [DQN.x + DQN.w / 2, PI_BOX.y + PI_BOX.h + 3]], [47.0, 47.4], t, COLORS.mux, 'arrowBlue', { w: 2.2 })
  // the batch: step cards fly from the grid into a deck
  const n = Math.round(DECK_N)
  for (let i = 0; i < n; i++) {
    const t0 = 43.6 + i * 0.13
    const u = seg(s.deck.t, t0, t0 + 0.45)
    if (u <= 0) continue
    const src = i < 5 ? gridCell(i, 0) : { x: GRID.x + 20, y: GRID.y + 60 }
    const dst = { x: DECK.x + i * 1.6, y: DECK.y - i * 3.2 }
    const e = ease(u)
    const x = lerp(src.x, dst.x, e), y = lerp(src.y, dst.y, e) - 30 * Math.sin(Math.PI * e)
    const cg = el('g', { transform: `translate(${f1(x)} ${f1(y)}) rotate(${f1(lerp(-8, (i % 3) - 1, e))})`, opacity: Math.min(1, u * 4) }, g)
    el('rect', { x: 0, y: 0, width: 48, height: 64, rx: 6, fill: '#ffffff', stroke: '#b8ad98', 'stroke-width': 1.2 }, cg)
    AGENTS.forEach((nm, r) => {
      const v = GRID_VALUES[nm][i % 5]
      pill(cg, 9, 8 + r * 18, 30, 13, CHIP[chipKind(v)].fill, { rx: 4 })
    })
  }
  const cnt = Math.min(n, Math.max(0, Math.floor((s.deck.t - 43.6) / 0.13)))
  if (cnt > 0) {
    text(g, DECK.x + 30, DECK.y + 86, 'batch of steps', { size: 13, italic: true, fill: '#776', anchor: 'middle' })
    edge(g, [[DECK.x + 24, DECK.y - 46], [DECK.x + 24, DQN.y + DQN.h / 2], [DQN.x + DQN.w + 3, DQN.y + DQN.h / 2]], [45.3, 45.8], s.deck.t, COLORS.mux, 'arrowBlue', { w: 2 })
  }
}

// packets moving along the diagram's edges
function drawPackets(g, t) {
  for (const [path, t0, t1, kind, label, agent] of PACKETS) {
    if (t < t0 || t > t1 + 0.12) continue
    const u = ease(seg(t, t0, t1))
    const pts = PATHS[path]
    const col = PACKET_COLOR[kind]
    for (let k = 3; k >= 1; k--) {
      const [x, y] = along(pts, Math.max(0, u - k * 0.035))
      el('circle', { cx: f1(x), cy: f1(y), r: 6 - k, fill: col, opacity: 0.18 * (4 - k) }, g)
    }
    const [x, y] = along(pts, u)
    const a = 1 - seg(t, t1, t1 + 0.12)
    el('circle', { cx: f1(x), cy: f1(y), r: 7.5, fill: col, stroke: '#ffffff', 'stroke-width': 2, opacity: a }, g)
    if (agent) el('circle', { cx: f1(x), cy: f1(y), r: 3, fill: AGENT_COLOR[agent], opacity: a }, g)
    if (label) text(g, x + 12, y - 9, label, { size: 15, weight: 700, fill: col, halo: T.bg, opacity: a })
  }
}

// ---------------------------------------------------------------- the narration column
// Screen layout: the world plays on STAGE (clipped to it), and the chapter title, every caption
// and the chapter-0 cast and rule sit in one fixed column on the right, so there is one place to read.
const STAGE = { x: 0, w: 1220 }
const COL = { x: 1220, w: 380 }
const CX = COL.x + 30, CW = COL.w - 56 // the column's text box
const CAP = { size: 24, lh: 33, y: 142 }
// how many characters fit in w px at a font size (≈10.4 px per char at 23 px italic)
const charsFor = (size, w = CW) => Math.floor(w / ((10.4 * size) / 23))

function drawColumn(g, t, time) {
  el('rect', { x: COL.x, y: 0, width: COL.w, height: 900, fill: mix(T.bg, '#efe6d2', 0.5) }, g)
  el('path', { d: `M ${COL.x + 1.5} 18 Q ${COL.x + 3} 450 ${COL.x + 1} 882`, fill: 'none', stroke: T.panelStroke, 'stroke-width': 2, 'stroke-linecap': 'round' }, g)
  const rg = el('g', { filter: 'url(#rough)' }, g)

  // chapter marker: fades out just before the next chapter, in just after it starts
  const ch = chapterAt(time), c = CHAPTERS[ch], next = CHAPTERS[ch + 1]?.t ?? DURATION + 1
  const a = Math.min(seg(time, c.t + 0.1, c.t + 0.5), 1 - seg(time, next - 0.4, next), 1 - seg(time, DURATION - 1.4, DURATION - 0.8))
  if (a > 0) {
    const cg = el('g', { opacity: a }, g)
    el('circle', { cx: CX + 14, cy: 57, r: 14, fill: '#ffffff', stroke: T.labelInk, 'stroke-width': 1.6 }, cg)
    text(cg, CX + 14, 57.5, String(ch), { size: 15, weight: 700, fill: T.labelInk, anchor: 'middle', baseline: 'central' })
    smallCaps(cg, CX + 40, 62.5, c.title, { size: 15 })
    el('line', { x1: CX, y1: 92, x2: CX + 52, y2: 92, stroke: T.panelStroke, 'stroke-width': 2, 'stroke-linecap': 'round' }, cg)
  }

  // the caption, wrapped to the column
  for (const [a0, b0, str] of CAPTIONS) {
    const al = win(t, a0, b0, 0.3, 0.3)
    if (al <= 0) continue
    const cg = el('g', { opacity: al }, g)
    wrapLines(str, charsFor(CAP.size)).forEach((l, i) => text(cg, CX, CAP.y + i * CAP.lh, l, { size: CAP.size, italic: true, fill: '#3f3a33' }))
  }
  drawCast(rg, t)
}

// a numbered aside: coloured disc, then wrapped italic text
function aside(g, y, num, color, str, a) {
  const ng = el('g', { opacity: a }, g)
  el('circle', { cx: CX + 10.5, cy: y - 6.5, r: 10.5, fill: color }, ng)
  text(ng, CX + 10.5, y - 6, num, { size: 14, weight: 700, fill: '#fff', anchor: 'middle', baseline: 'central' })
  wrapLines(str, charsFor(19, CW - 30)).forEach((l, i) => text(ng, CX + 30, y + i * 26, l, { size: 19, italic: true, fill: '#4a4339' }))
}

function drawCast(g, t) {
  // chapter 0: the cast list, then the rule card
  const castA = win(t, 0.9, 6.0, 0.4, 0.4)
  if (castA > 0) {
    const cg = el('g', { opacity: castA }, g)
    const ex = seg(t, 1.6, 2.0)
    if (ex > 0) aside(cg, 262, '2', COLORS.alice, 'The number on each tag is the agent’s level.', ex)
    AGENTS.forEach((n, i) => {
      const a = seg(t, LAND[n], LAND[n] + 0.35)
      if (a <= 0) return
      const y = 338 + i * 134 // top of the row
      const eg = el('g', { opacity: a, transform: `translate(${f1(24 * (1 - easeOut(a)))} 0)` }, cg)
      const ax = CX + 36, foot = y + 104
      el('ellipse', { cx: ax, cy: foot, rx: 30, ry: 6.5, fill: T.shadow, opacity: T.shadowOpacity, filter: 'url(#shadowBlur)' }, eg)
      avatar(eg, ax, foot, n, 0.7)
      const tx = CX + 100, ly = y + 66
      text(eg, tx, y + 36, n, { size: 30, weight: 700, fill: darken(AGENT_COLOR[n], 0.25) })
      const lv = el('g', {}, eg)
      el('circle', { cx: tx + 11, cy: ly, r: 11, fill: AGENT_COLOR[n] }, lv)
      if (n === 'Alice' && ex > 0 && t < 4.4) el('circle', { cx: tx + 11, cy: ly, r: 11 + 10 * ((t - 1.6) % 0.7) / 0.7, fill: 'none', stroke: AGENT_COLOR[n], 'stroke-width': 2.5, opacity: 1 - ((t - 1.6) % 0.7) / 0.7 }, lv)
      text(lv, tx + 11, ly + 0.5, String(AGENT_LEVEL[n]), { size: 14, weight: 700, fill: '#fff', anchor: 'middle', baseline: 'central' })
      text(eg, tx + 30, ly + 6, `level ${AGENT_LEVEL[n]}`, { size: 19, italic: true, fill: '#5a5247' })
      text(eg, tx, y + 98, AGENT_BLURB[n], { size: 19, italic: true, fill: '#5a5247' })
    })
    const tl = seg(t, 4.9, 5.2)
    if (tl > 0) aside(cg, 762, '3', '#c43d3d', 'Trees have levels too.', tl)
  }
  const ruleA = win(t, 6.0, 12.7, 0.4, 0.4)
  if (ruleA > 0) {
    const rg = el('g', { opacity: ruleA }, g)
    smallCaps(rg, CX, 146, 'The rule', { size: 16 })
    const lines = wrapLines('Agents standing next to a tree can harvest it when their levels add up to at least the tree’s level.', charsFor(22))
    lines.forEach((l, i) => text(rg, CX, 192 + i * 32, l, { size: 22, fill: '#3a352e' }))
    let y = 192 + lines.length * 32 + 28
    text(rg, CX, y, 'Σ agent levels  ≥  tree level', { size: 23, italic: true, weight: 700, fill: '#3c6b2f' })
    y += 78
    const examples = [
      [seg(t, 7.5, 7.9), crossMark, '#c0392b', 'Bob alone at tree C', '1 < 2', '#a8321f'],
      [seg(t, 10.3, 10.7), checkMark, COLORS.reward, 'Bob + Alice at tree C', '1 + 2 ≥ 2', COLORS.reward],
    ]
    for (const [a, mark, color, label, sum, ink] of examples) {
      if (a > 0) {
        const eg = el('g', { opacity: a }, rg)
        mark(eg, CX + 13, y - 7, 13, color)
        text(eg, CX + 38, y, label, { size: 20, fill: '#4a4339' })
        text(eg, CX + 38, y + 32, sum, { size: 22, weight: 700, fill: ink })
      }
      y += 84
    }
  }
}

// ---------------------------------------------------------------- chapter 8: benchmark strip
// three cards across STAGE; the "decentralized execution" line is this chapter's caption
const STRIP_Y = 600, STRIP_M = 34, STRIP_GAP = 20
const STRIP_W = (STAGE.w - 2 * STRIP_M - 2 * STRIP_GAP) / 3
export const STRIP_CARDS = [0, 1, 2].map((i) => 64.3 + i * 0.25) // when each card fades in
function drawStrip(g, t) {
  const inU = easeOut(seg(t, 64.0, 64.9))
  if (inU <= 0) return
  const sg = el('g', { transform: `translate(0 ${f1(340 * (1 - inU))})` }, g)
  el('line', { x1: STRIP_M, y1: STRIP_Y - 8, x2: STAGE.w - STRIP_M, y2: STRIP_Y - 8, stroke: T.panelStroke, 'stroke-width': 1.6 }, sg)
  const cards = [['Level-Based Foraging', miniLBF], ['Robotic Warehouse', miniRware], ['Spaceworld', miniSpace]]
  cards.forEach(([title, fn], i) => {
    const x = STRIP_M + i * (STRIP_W + STRIP_GAP), y = STRIP_Y + 12, w = STRIP_W, h = 264
    const cg = el('g', { opacity: seg(t, STRIP_CARDS[i], STRIP_CARDS[i] + 0.5) }, sg)
    pill(cg, x, y, w, h, '#ffffff', { rx: 18, stroke: T.panelStroke, sw: 1.4 })
    text(cg, x + 20, y + 30, title, { size: 20, weight: 700, fill: '#3a352e' })
    text(cg, x + w - 20, y + 29, 'decentralized', { size: 14, italic: true, fill: '#8a8070', anchor: 'end' })
    const ph = (((t - 64) / 3.2) % 1 + 1) % 1
    const box = { x: x + 20, y: y + 44, w: w - 40, h: 170 }
    const clip = `clip${i}`
    const cp = el('clipPath', { id: clip }, cg)
    el('rect', { x: box.x, y: box.y, width: box.w, height: box.h, rx: 10 }, cp)
    const scene = el('g', { 'clip-path': `url(#${clip})` }, cg)
    fn(scene, box, ph, t)
    // only the policies are active
    AGENTS.forEach((n, j) => {
      const px = x + 20 + j * 104, py = y + h - 40
      pill(cg, px, py, 96, 28, lighten(COLORS.pi, 0.25), { rx: 10 })
      el('path', { d: `M ${px + 10} ${py} h 14 v 28 h -14 a 10 10 0 0 1 -10 -10 v -8 a 10 10 0 0 1 10 -10 z`, fill: lighten(AGENT_COLOR[n], 0.4) }, cg)
      piLabel(cg, px + 32, py + 21, n, { scale: 0.52 })
    })
  })
}

function miniGrid(g, box, cols, rows, fill = ['#f4f1e6', '#e4e9d6']) {
  const cs = Math.min(box.w / cols, box.h / rows)
  const ox = box.x + (box.w - cs * cols) / 2, oy = box.y + (box.h - cs * rows) / 2
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) el('rect', { x: f1(ox + c * cs), y: f1(oy + r * cs), width: f1(cs), height: f1(cs), fill: fill[(r + c) % 2], stroke: '#cfc8b6', 'stroke-width': 0.6 }, g)
  return (c, r) => [ox + (c + 0.5) * cs, oy + (r + 0.5) * cs, cs]
}

// The mini scenes move on the phase clock (0..1 per loop), along rows and columns like the board.
// LBF (9x4): Alice along the top row, Bob along row 3 then up column 5, Chad up column 8 then left.
const LBF_WALKS = {
  Alice: route([[1, 0], [6, 0]], 0.05, 0.5),
  Bob: route([[2, 3], [5, 3], [5, 1]], 0.05, 0.5),
  Chad: route([[8, 3], [8, 1], [7, 1]], 0.05, 0.5),
}
// Warehouse (10x5): fetch a shelf, carry it to the goal row, go home. Routes keep to the open
// aisles, and a robot carrying a shelf never passes under another shelf.
const RWARE_SHELVES = [[1, 0], [2, 0], [1, 1], [2, 1], [7, 0], [8, 0], [7, 1], [8, 1]]
const RWARE_ROBOTS = [
  { n: 'Alice', shelf: 3, fetch: [[3, 2], [3, 1], [2, 1]], carry: [[2, 1], [3, 1], [3, 4]], home: [[3, 4], [3, 2]] },
  { n: 'Bob', shelf: 6, fetch: [[6, 2], [6, 1], [7, 1]], carry: [[7, 1], [6, 1], [6, 4]], home: [[6, 4], [6, 2]] },
  { n: 'Chad', shelf: 1, fetch: [[5, 2], [5, 0], [2, 0]], carry: [[2, 0], [4, 0], [4, 4]], home: [[4, 4], [4, 2], [5, 2]] },
].map((r) => ({ ...r, keys: [...route(r.fetch, 0, 0.3), ...route(r.carry, 0.38, 0.72), ...route(r.home, 0.8, 0.98)] }))
for (const n in LBF_WALKS) checkAxis(LBF_WALKS[n], `strip LBF ${n}`)
for (const r of RWARE_ROBOTS) checkAxis(r.keys, `strip warehouse ${r.n}`)

function miniLBF(g, box, ph) {
  const at = miniGrid(g, box, 9, 4)
  const [tx, ty, cs] = at(6, 1)
  const apples = ph < 0.62 ? 3 : 0
  const tg = el('g', { transform: `translate(${f1(tx)} ${f1(ty + cs * 0.45)}) scale(${f1(cs / 150 * 1000) / 1000})` }, g)
  drawTree(tg, 3, apples)
  for (const n of ['Alice', 'Chad', 'Bob']) {
    const w = walk(LBF_WALKS[n], ph)
    const [x, y] = at(w.c[0], w.c[1])
    avatar(g, x, y + cs * 0.42 - w.hop * cs * 1.8, n, cs / 150, { arms: bump(ph, 0.5, 0.66) })
  }
  if (ph > 0.62 && ph < 0.92) {
    const a = win(ph, 0.62, 0.92, 0.05, 0.08)
    rewardChip(g, tx, ty - cs * 0.8 - 20 * seg(ph, 0.62, 0.92), '+1', a, 1)
  }
  if (ph > 0.92) el('rect', { x: box.x, y: box.y, width: box.w, height: box.h, fill: '#ffffff', opacity: seg(ph, 0.92, 1) }, g)
}

function miniRware(g, box, ph) {
  const at = miniGrid(g, box, 10, 5, ['#f3f1ec', '#ecebe4'])
  // goal cells along the bottom row
  for (const c of [3, 4, 5, 6]) { const [x, y, cs] = at(c, 4); el('rect', { x: f1(x - cs / 2), y: f1(y - cs / 2), width: f1(cs), height: f1(cs), fill: '#cfd8e3' }, g) }
  const [gx, gy] = at(4.5, 4)
  text(g, gx, gy + 5, 'GOAL', { size: 12, weight: 700, spacing: 2, fill: '#61758a', anchor: 'middle' })
  const robots = RWARE_ROBOTS
  const carried = new Map()
  const rpos = robots.map((r) => {
    const p = walk(r.keys, ph).c
    if (ph > 0.3 && ph < 0.8) carried.set(r.shelf, p)
    return p
  })
  RWARE_SHELVES.forEach((s, i) => {
    if (carried.has(i)) return
    const [x, y, cs] = at(s[0], s[1])
    el('rect', { x: f1(x - cs * 0.4), y: f1(y - cs * 0.4), width: f1(cs * 0.8), height: f1(cs * 0.8), rx: 3, fill: wash2('#c79a63'), stroke: '#2b2a27', 'stroke-width': 1.4 }, g)
  })
  robots.forEach((r, i) => {
    const [x, y, cs] = at(rpos[i][0], rpos[i][1])
    el('rect', { x: f1(x - cs * 0.34), y: f1(y - cs * 0.34), width: f1(cs * 0.68), height: f1(cs * 0.68), rx: 7, fill: lighten(AGENT_COLOR[r.n], 0.15), stroke: '#2b2a27', 'stroke-width': 1.6 }, g)
    el('circle', { cx: f1(x), cy: f1(y), r: f1(cs * 0.12), fill: '#2b2d42' }, g)
    if (carried.has(r.shelf)) {
      const lift = seg(ph, 0.3, 0.38) * (1 - seg(ph, 0.72, 0.8))
      el('rect', { x: f1(x - cs * 0.42), y: f1(y - cs * 0.42 - 5 * lift), width: f1(cs * 0.84), height: f1(cs * 0.84), rx: 3, fill: wash2('#c79a63'), stroke: '#2b2a27', 'stroke-width': 1.4, opacity: 0.92 }, g)
    }
  })
}
const wash2 = (c) => mix(c, '#f6efe2', 0.28)

function miniSpace(g, box, ph, t) {
  el('rect', { x: box.x, y: box.y, width: box.w, height: box.h, fill: '#eef0f6' }, g)
  for (let i = 0; i < 40; i++) {
    const x = box.x + ((i * 97.3) % box.w), y = box.y + ((i * 53.7) % box.h)
    el('circle', { cx: f1(x), cy: f1(y), r: i % 5 ? 1.1 : 1.8, fill: '#9aa3bd', opacity: 0.5 + 0.4 * Math.sin(t * 2 + i) }, g)
  }
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2
  // the station being assembled
  el('rect', { x: cx - 16, y: cy - 16, width: 32, height: 32, rx: 4, fill: '#d6d9e3', stroke: '#2b2a27', 'stroke-width': 1.6 }, g)
  const slots = [[-34, 0], [34, 0], [0, -34]]
  const starts = [[-230, 60], [230, 50], [40, -120]]
  AGENTS.forEach((n, i) => {
    const u = ease(seg(ph, 0.05 + i * 0.08, 0.55 + i * 0.08))
    const docked = ph > 0.63 + i * 0.08 && ph < 0.95
    const [sx, sy] = starts[i], [tx, ty] = slots[i]
    const px = cx + lerp(sx, tx * 2.3, u), py = cy + lerp(sy, ty * 2.3, u)
    // the part the satellite carries
    const partX = docked ? cx + tx : px - tx * 0.6, partY = docked ? cy + ty : py - ty * 0.6
    if (ph < 0.95) el('rect', { x: f1(partX - 14), y: f1(partY - 14), width: 28, height: 28, rx: 4, fill: lighten(AGENT_COLOR[n], 0.55), stroke: '#2b2a27', 'stroke-width': 1.4 }, g)
    const sg = el('g', { transform: `translate(${f1(px)} ${f1(py)})` }, g)
    el('rect', { x: -30, y: -6, width: 18, height: 12, fill: '#5b7bb5', stroke: '#2b2a27', 'stroke-width': 1.2 }, sg)
    el('rect', { x: 12, y: -6, width: 18, height: 12, fill: '#5b7bb5', stroke: '#2b2a27', 'stroke-width': 1.2 }, sg)
    el('circle', { cx: 0, cy: 0, r: 11, fill: AGENT_COLOR[n], stroke: '#2b2a27', 'stroke-width': 1.6 }, sg)
    el('circle', { cx: 2, cy: -1, r: 3.5, fill: '#2b2d42' }, sg)
  })
  if (ph > 0.86 && ph < 0.95) el('circle', { cx, cy, r: 70 * seg(ph, 0.86, 0.95), fill: 'none', stroke: '#e0a526', 'stroke-width': 3, opacity: 1 - seg(ph, 0.86, 0.95) }, g)
  if (ph > 0.93) el('rect', { x: box.x, y: box.y, width: box.w, height: box.h, fill: '#eef0f6', opacity: seg(ph, 0.93, 1) * (1 - seg(ph, 0.99, 1)) }, g)
}

// ---------------------------------------------------------------- sound cues
// The soundtrack is derived from the same timeline data as the pictures, so the two stay in
// sync. Cues are written on the story clock and placed on the display clock; one that falls in
// the skipped window is dropped. Each cue: { t (display s), kind, pan, d (display s), ... }.
export function soundCues() {
  const cues = []
  const add = (s, kind, o = {}) => {
    const t = toDisplay(s)
    if (t !== null && t >= 0 && t < DURATION) cues.push({ t, kind, pan: 0, ...o })
  }
  const D = (d) => d / SPEED
  const panAt = (col) => Math.max(-0.6, Math.min(0.6, (col - 3.5) / 6)) // the board's columns, left to right
  for (const n of AGENTS) {
    const col = WALKS[n][0][1][0]
    add(DROP_AT[n], 'whoosh', { d: D(FALL), pan: panAt(col) })
    add(LAND[n], 'thud', { pan: panAt(col) })
    // a footstep each time the walk lands on a cell (where its hop returns to the ground)
    const keys = WALKS[n]
    for (let i = 1; i < keys.length; i++) {
      const [t0, a] = keys[i - 1], [t1, b] = keys[i], d = Math.round(manhattan(a, b))
      for (let k = 1; k <= d; k++) {
        let lo = 0, hi = 1
        for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2; if (walkEase(mid) < k / d) lo = mid; else hi = mid }
        add(lerp(t0, t1, lo), 'step', { pan: panAt(lerp(a[0], b[0], k / d)) })
      }
    }
    for (const [a] of ARMS[n]) add(a, 'effort', { pan: panAt(walk(WALKS[n], a).c[0]) })
    for (const [a] of SHAKE[n] ?? []) add(a, 'bonk', { pan: panAt(walk(WALKS[n], a).c[0]) })
  }
  for (const b of BUBBLES) add(b.a, b.ok ? 'yes' : 'no', { pan: panAt(TREES[b.tree].cell[0]) })
  for (const id in HARVEST) {
    add(HARVEST[id].at, 'pop', { n: TREES[id].level, pan: panAt(TREES[id].cell[0]) })
    add(HARVEST[id].at + 0.15, 'chime', { pan: panAt(TREES[id].cell[0]) })
  }
  add(10.5, 'coin', { pan: panAt(TREES.C.cell[0]) }) // the +1 over tree C
  add(56.3, 'coin') // +1 for everyone
  for (const [, t0, , kind] of PACKETS) add(t0, kind === 'prompt' ? 'type' : 'blip', { k: kind, pan: 0.15 })
  add(30.9, 'think', { d: D(1.1) }) // the LLM's reply
  add(57.95, 'think', { d: D(0.35) })
  AGENTS.forEach((n, i) => {
    add(34.2 + 0.4 * i, 'click', { pan: 0.3 }) // each parser output leaves
    add(35.6 + 0.4 * i, 'click', { pan: 0.3 })
    add(58.95 + 0.25 * i, 'click', { pan: 0.3 })
  })
  add(59.8, 'uhoh', { pan: 0.3 }) // Chad's credit flashes
  // the credit grid fills column by column; the batch deck stacks card by card
  ;[41.0, 41.1, 41.9, 42.3, 42.8].forEach((a, j) => [0, 1, 2].forEach((r) => add(a + 0.05 * r, 'tick', { pan: 0.1 + 0.05 * (j - 2) })))
  for (let i = 0; i < DECK_N; i++) add(43.6 + i * 0.13 + 0.45, 'card', { pan: 0.35 })
  add(45.5, 'sweep', { d: D(1.1), pan: 0.25 }) // DQN glows
  add(47.0, 'sweep', { d: D(1.4), pan: 0.25 })
  STRIP_CARDS.forEach((a, i) => add(a, 'pop1', { pan: (i - 1) * 0.4 }))
  // a soft bell as each chapter after the first begins
  CHAPTERS.forEach((c, i) => { if (i > 0) cues.push({ t: c.t, kind: 'bell', chapter: i, pan: 0 }) })
  return cues.sort((p, q) => p.t - q.t)
}

// ---------------------------------------------------------------- frame assembly
let svgRoot = null, frame = null, turb = null, disp = null

export function mount(svg) {
  svgRoot = svg
  svg.setAttribute('viewBox', '0 0 1600 900')
  const defs = el('defs', {}, svg)
  const marker = (id, color) => {
    const m = el('marker', { id, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' }, defs)
    el('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: color }, m)
  }
  marker('arrowDark', '#2b2b2b'); marker('arrowFb', COLORS.feedback); marker('arrowTaca', COLORS.taca)
  marker('arrowGold', COLORS.obs); marker('arrowGreen', COLORS.reward); marker('arrowBlue', COLORS.mux)
  const blur = el('filter', { id: 'shadowBlur', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs)
  el('feGaussianBlur', { stdDeviation: 1.5 }, blur)
  // hand-drawn wobble. The world copy is rescaled every frame so it looks the same at any zoom.
  const fw = el('filter', { id: 'roughW', x: '-2%', y: '-2%', width: '104%', height: '104%' }, defs)
  turb = el('feTurbulence', { type: 'fractalNoise', baseFrequency: 0.02, numOctaves: 2, seed: 7, result: 'n' }, fw)
  disp = el('feDisplacementMap', { in: 'SourceGraphic', in2: 'n', scale: 1.6 }, fw)
  const fs = el('filter', { id: 'rough', x: '-5%', y: '-5%', width: '110%', height: '110%' }, defs)
  el('feTurbulence', { type: 'fractalNoise', baseFrequency: 0.02, numOctaves: 2, seed: 7, result: 'n' }, fs)
  el('feDisplacementMap', { in: 'SourceGraphic', in2: 'n', scale: 1.6 }, fs)
  // the world view stops at the narration column
  el('rect', { x: STAGE.x, y: 0, width: STAGE.w, height: 900 }, el('clipPath', { id: 'stageClip' }, defs))
}

export function render(time) {
  time = Math.max(0, Math.min(DURATION, time))
  const t = story(time)
  if (frame) frame.remove()
  frame = el('g', {}, svgRoot)
  el('rect', { width: 1600, height: 900, fill: T.bg }, frame)

  // the camera's zoom is relative to the full frame; scale it so the shot keeps its width on STAGE
  const c = camAt(t), z = (c.z * STAGE.w) / 1600
  turb.setAttribute('baseFrequency', f1(0.02 / z * 1000) / 1000)
  disp.setAttribute('scale', f1(1.6 / z * 100) / 100)
  const stage = el('g', { 'clip-path': 'url(#stageClip)' }, frame)
  const world = el('g', { transform: `translate(${STAGE.x + STAGE.w / 2} 450) scale(${z.toFixed(4)}) translate(${f1(-c.x)} ${f1(-c.y)})` }, stage)
  const rough = el('g', { filter: 'url(#roughW)' }, world)
  const s = systemState(t, time * SPEED)
  if (s.alpha > 0) drawSystem(el('g', { opacity: s.alpha }, rough), t, s)
  drawEnv(rough, t, z, s)
  if (s.alpha > 0) drawPackets(world, t)

  const screen = el('g', {}, frame)
  drawStrip(screen, t)
  drawColumn(screen, t, time)

  // fade from / to paper at the loop seam
  const fade = Math.max(1 - seg(t, 0, 0.6), seg(t, STORY_END - 1.2, STORY_END))
  if (fade > 0) el('rect', { width: 1600, height: 900, fill: T.bg, opacity: fade }, frame)
}
