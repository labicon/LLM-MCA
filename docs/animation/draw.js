// Drawing primitives for the LLM-MCA animation: colours, the perspective board camera,
// text, the three agents, trees, tags and the small diagram parts.
// Everything here is stateless; anim.js calls these from render(t) to build each frame.

const NS = 'http://www.w3.org/2000/svg'

// Block colours sampled from the paper's Fig. 1, plus the agent / TACA accents.
export const COLORS = {
  envInk: '#38761d', trainBg: '#fce5cd', criticBg: '#efefef', demux: '#d9d9d9',
  obs: '#bf9000', obsDark: '#7f6000', reward: '#38761d', pi: '#90bede', mux: '#347aad', muxDark: '#214e6e',
  llm: '#3f1d2d', llmMid: '#622d47', feedback: '#a64d79', feedbackDark: '#741b47',
  alice: '#e76f51', bob: '#5a67d8', chad: '#2a9d8f', taca: '#ef8a17',
}

// The look: ink-and-wash sprites, light outlines, no panel fills.
export const T = {
  bg: '#fbf7ef', labelInk: '#7a6f5f', panelStroke: '#d3c9b6',
  cellLight: '#f4f1e6', cellDark: '#e4e9d6', cellStroke: '#b5ae9c', cellStrokeW: 0.6,
  slabFront: '#d3d8c3', slabSide: '#c4cab2', slabDepth: 0.16, boardStroke: '#5a5852', boardStrokeW: 1.3,
  spriteStroke: '#2b2a27', spriteStrokeW: 2, shadow: '#3b3427', shadowOpacity: 0.2,
  camHeight: 11, camDist: 13, yaw: 0.22,
}

export const AGENTS = ['Alice', 'Bob', 'Chad']
export const AGENT_LEVEL = { Alice: 2, Bob: 1, Chad: 1 }
export const AGENT_COLOR = { Alice: COLORS.alice, Bob: COLORS.bob, Chad: COLORS.chad }
export const AGENT_BLURB = { Alice: 'the capable one', Bob: 'eager, a bit lost', Chad: 'the freeloader' }

// ---------- tiny helpers ----------
export function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag)
  for (const k in attrs) { const v = attrs[k]; if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v) }
  if (parent) parent.appendChild(n)
  return n
}
function hex2rgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255] }
function rgb2hex([r, g, b]) { return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('') }
export function mix(a, b, t) { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => v + (B[i] - v) * t)) }
export const lighten = (c, t) => mix(c, '#ffffff', t)
export const darken = (c, t) => mix(c, '#000000', t)
export const wash = (c) => mix(c, '#f6efe2', 0.28) // the watercolour fill used on sprites
export const f1 = (v) => Math.round(v * 10) / 10

// ---------- camera: true perspective onto the board plane ----------
// Board space: X right, Y up, Z away from the viewer; one cell = 1 unit, board centred at 0.
export function makeCamera({ cx, cy, f, height, dist, yaw = 0 }) {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const pitch = Math.atan2(height, dist)
  const cp = Math.cos(pitch), sp = Math.sin(pitch)
  const proj = (X, Y, Z) => {
    const x1 = X * c - Z * s
    const z1 = X * s + Z * c
    const dy = Y - height
    const dz = z1 + dist
    const zc = -dy * sp + dz * cp
    const yc = dy * cp + dz * sp
    return { x: cx + (f * x1) / zc, y: cy - (f * yc) / zc, s: f / zc, d: zc }
  }
  proj.pitch = pitch
  return proj
}
// Fit the camera so the board (plus headroom for sprites) fills a target box.
export function fitCamera(params, box, slab = 0.3, headroom = 1.5) {
  const unit = makeCamera({ ...params, cx: 0, cy: 0, f: 1 })
  const pts = []
  for (const X of [-4, 4]) for (const Z of [-4, 4]) pts.push(unit(X, -slab, Z), unit(X, headroom, Z))
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const f = Math.min(box.w / (x1 - x0), box.h / (y1 - y0))
  const cx = box.x - f * x0 + (box.w - f * (x1 - x0)) / 2
  const cy = box.y - f * y0 + (box.h - f * (y1 - y0)) / 2
  return makeCamera({ ...params, cx, cy, f })
}
// Cell (col,row) -> board X,Z. Row 0 is the far edge. Fractional cells are fine (walking).
export const cellXZ = (col, row) => [col - 3.5, 3.5 - row]

// ---------- text ----------
const FONTS = {
  text: "Pagella, 'Palatino Linotype', Palatino, serif",
  math: "LMMath, 'Latin Modern Math', serif",
  lm: "LMRoman, 'Latin Modern Roman', serif",
}
export function text(parent, x, y, str, o = {}) {
  const t = el('text', {
    x: f1(x), y: f1(y), 'font-family': FONTS[o.font ?? 'text'],
    'font-size': o.size ?? 18, 'font-weight': o.weight ?? 400, 'font-style': o.italic ? 'italic' : undefined,
    fill: o.fill ?? '#2d2d2d', 'text-anchor': o.anchor ?? 'start', 'dominant-baseline': o.baseline,
    'letter-spacing': o.spacing, opacity: o.opacity,
    ...(o.halo ? { stroke: o.halo, 'stroke-width': o.haloW ?? 4.5, 'stroke-linejoin': 'round', 'paint-order': 'stroke' } : {}),
  }, parent)
  t.textContent = str
  return t
}
export function smallCaps(parent, x, y, str, o = {}) {
  return text(parent, x, y, str.toUpperCase(), { size: 14, spacing: 1.6, fill: T.labelInk, weight: 700, ...o })
}
// Greedy word wrap to at most maxChars per line (callers estimate maxChars from the font size).
export function wrapLines(str, maxChars) {
  const lines = []
  let cur = ''
  for (const w of str.split(/\s+/)) {
    if (cur && cur.length + 1 + w.length > maxChars) { lines.push(cur); cur = w } else cur = cur ? `${cur} ${w}` : w
  }
  if (cur) lines.push(cur)
  return lines
}
// π with the agent's name as an italic superscript (\pi^{\textit{Alice}})
export function piLabel(parent, x, y, name, o = {}) {
  const ink = o.fill ?? '#1d3b52', k = o.scale ?? 1
  text(parent, x, y, '\u{1D70B}', { font: 'math', size: 38 * k, fill: ink })
  if (name) text(parent, x + 22 * k, y - 19 * k, name, { font: 'lm', italic: true, size: 19 * k, fill: ink })
}

export function checkMark(parent, x, y, r, color) {
  el('circle', { cx: x, cy: y, r, fill: color }, parent)
  el('path', { d: `M ${x - r * 0.45} ${y + r * 0.02} L ${x - r * 0.1} ${y + r * 0.38} L ${x + r * 0.5} ${y - r * 0.36}`, fill: 'none', stroke: '#fff', 'stroke-width': r * 0.28, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, parent)
}
export function crossMark(parent, x, y, r, color) {
  el('circle', { cx: x, cy: y, r, fill: color }, parent)
  const a = r * 0.38
  el('path', { d: `M ${x - a} ${y - a} L ${x + a} ${y + a} M ${x + a} ${y - a} L ${x - a} ${y + a}`, stroke: '#fff', 'stroke-width': r * 0.28, 'stroke-linecap': 'round' }, parent)
}

// ---------- sprites (local coords: origin at the feet, 100 units = one cell) ----------
const sa = { stroke: T.spriteStroke, 'stroke-width': T.spriteStrokeW, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }

function drawAlice(g, pose) {
  const c = COLORS.alice
  el('rect', { x: -22, y: -10, width: 14, height: 10, rx: 4, fill: darken(c, 0.45), ...sa }, g)
  el('rect', { x: 8, y: -10, width: 14, height: 10, rx: 4, fill: darken(c, 0.45), ...sa }, g)
  const lift = pose.arms ? -26 * pose.arms : 0 // arms raised while harvesting
  el('rect', { x: -36, y: -56 + lift, width: 12, height: 30, rx: 6, fill: wash(darken(c, 0.12)), ...sa }, g)
  el('rect', { x: 24, y: -56 + lift, width: 12, height: 30, rx: 6, fill: wash(darken(c, 0.12)), ...sa }, g)
  el('rect', { x: -26, y: -64, width: 52, height: 56, rx: 11, fill: wash(c), ...sa }, g)
  el('rect', { x: -13, y: -50, width: 26, height: 16, rx: 5, fill: lighten(c, 0.55), ...sa }, g)
  el('circle', { cx: 0, cy: -42, r: 3.5, fill: c }, g)
  el('line', { x1: 0, y1: -104, x2: 0, y2: -118, stroke: darken(c, 0.4), 'stroke-width': 3 }, g)
  el('circle', { cx: 0, cy: -121, r: 5.5, fill: wash(COLORS.taca), ...sa }, g)
  el('rect', { x: -25, y: -104, width: 50, height: 38, rx: 13, fill: wash(lighten(c, 0.2)), ...sa }, g)
  el('rect', { x: -18, y: -97, width: 36, height: 22, rx: 10, fill: '#2b2d42' }, g)
  el('circle', { cx: -8, cy: -86, r: 4, fill: '#bff3ff' }, g)
  el('circle', { cx: 8, cy: -86, r: 4, fill: '#bff3ff' }, g)
}

function drawBob(g, pose) {
  const c = COLORS.bob
  el('rect', { x: -15, y: -24, width: 9, height: 20, rx: 4, fill: darken(c, 0.3), ...sa }, g)
  el('rect', { x: 6, y: -24, width: 9, height: 20, rx: 4, fill: darken(c, 0.3), ...sa }, g)
  el('ellipse', { cx: -12, cy: -3.5, rx: 9, ry: 4.5, fill: darken(c, 0.45), ...sa }, g)
  el('ellipse', { cx: 12, cy: -3.5, rx: 9, ry: 4.5, fill: darken(c, 0.45), ...sa }, g)
  g = el('g', { transform: 'translate(0 -12)' }, g)
  el('line', { x1: -10, y1: -66, x2: -18, y2: -84, stroke: darken(c, 0.4), 'stroke-width': 3 }, g)
  el('line', { x1: 10, y1: -66, x2: 18, y2: -84, stroke: darken(c, 0.4), 'stroke-width': 3 }, g)
  el('circle', { cx: -18, cy: -86, r: 4.5, fill: wash(lighten(c, 0.35)), ...sa }, g)
  el('circle', { cx: 18, cy: -86, r: 4.5, fill: wash(lighten(c, 0.35)), ...sa }, g)
  const lift = pose.arms ? -18 * pose.arms : 0
  el('ellipse', { cx: -33, cy: -38 + lift, rx: 7, ry: 11, fill: wash(darken(c, 0.12)), ...sa }, g)
  el('ellipse', { cx: 33, cy: -38 + lift, rx: 7, ry: 11, fill: wash(darken(c, 0.12)), ...sa }, g)
  el('circle', { cx: 0, cy: -40, r: 31, fill: wash(c), ...sa }, g)
  el('circle', { cx: 0, cy: -46, r: 14, fill: '#ffffff', ...sa }, g)
  el('circle', { cx: 2, cy: -45, r: 6.5, fill: '#1f2240' }, g)
  el('circle', { cx: 4.5, cy: -48, r: 2, fill: '#ffffff' }, g)
  el('path', { d: pose.sad ? 'M -9 -21 Q 0 -27 9 -21' : 'M -9 -24 Q 0 -19 9 -24', fill: 'none', stroke: darken(c, 0.45), 'stroke-width': 2.5, 'stroke-linecap': 'round' }, g)
}

function drawChad(g) {
  const c = COLORS.chad
  el('rect', { x: -24, y: -10, width: 16, height: 10, rx: 4, fill: darken(c, 0.45), ...sa }, g)
  el('rect', { x: 8, y: -10, width: 16, height: 10, rx: 4, fill: darken(c, 0.45), ...sa }, g)
  const body = el('g', { transform: 'rotate(-5 0 -8)' }, g)
  el('rect', { x: -30, y: -54, width: 60, height: 46, rx: 17, fill: wash(c), ...sa }, body)
  el('path', { d: 'M -27 -48 C -40 -44 -42 -28 -34 -20 L -22 -18 C -28 -26 -28 -36 -20 -42 Z', fill: wash(darken(c, 0.16)), ...sa }, body)
  el('path', { d: 'M 27 -48 C 40 -44 42 -28 34 -20 L 22 -18 C 28 -26 28 -36 20 -42 Z', fill: wash(darken(c, 0.16)), ...sa }, body)
  el('path', { d: 'M -25 -19 h 8', stroke: darken(c, 0.45), 'stroke-width': 2.4, 'stroke-linecap': 'round' }, body)
  el('path', { d: 'M 17 -19 h 8', stroke: darken(c, 0.45), 'stroke-width': 2.4, 'stroke-linecap': 'round' }, body)
  el('rect', { x: -14, y: -30, width: 28, height: 8, rx: 4, fill: darken(c, 0.2) }, body)
  const head = el('g', { transform: 'rotate(9 0 -56)' }, body)
  el('rect', { x: -26, y: -90, width: 52, height: 36, rx: 14, fill: wash(lighten(c, 0.18)), ...sa }, head)
  el('rect', { x: -19, y: -83, width: 38, height: 21, rx: 10, fill: '#2b2d42' }, head)
  el('ellipse', { cx: -8, cy: -71, rx: 5, ry: 3, fill: '#bff3ff' }, head)
  el('ellipse', { cx: 8, cy: -71, rx: 5, ry: 3, fill: '#bff3ff' }, head)
  el('rect', { x: -15, y: -79, width: 30, height: 7, fill: '#2b2d42' }, head)
  el('path', { d: 'M -24 -86 Q -22 -104 0 -105 Q 22 -104 24 -86 Z', fill: wash(darken(c, 0.25)), ...sa }, head)
  el('path', { d: 'M -22 -88 Q -38 -88 -44 -82 Q -34 -80 -20 -84 Z', fill: darken(c, 0.4), ...sa }, head)
  el('circle', { cx: 0, cy: -105, r: 3, fill: darken(c, 0.45) }, head)
}

const AGENT_DRAW = { Alice: drawAlice, Bob: drawBob, Chad: drawChad }
export function drawAgent(g, name, pose = {}) { AGENT_DRAW[name](g, pose) }

// apples: how many are still hanging (fractional = the last one is growing back)
export function drawTree(g, level, apples = level) {
  const trunk = '#8b5e3c', leaf = '#5f9e4f', leafDark = '#447f3a'
  const st = { ...sa }
  el('path', { d: 'M -7 0 L -5 -45 L 5 -45 L 7 0 Z', fill: wash(trunk), ...st }, g)
  el('circle', { cx: -22, cy: -58, r: 24, fill: wash(leafDark), ...st }, g)
  el('circle', { cx: 22, cy: -58, r: 24, fill: wash(leafDark), ...st }, g)
  el('circle', { cx: 0, cy: -78, r: 32, fill: wash(leaf), ...st }, g)
  for (let i = 0; i < level; i++) {
    const k = Math.max(0, Math.min(1, apples - i))
    if (k <= 0.01) continue
    const [x, y] = APPLE_SPOTS[i]
    const ag = el('g', { transform: `translate(${x} ${y}) scale(${f1(k * 100) / 100})` }, g)
    el('circle', { cx: 0, cy: 0, r: 6.5, fill: wash('#d63c3c'), ...st }, ag)
    el('path', { d: 'M 0 -6 q 2 -4 5 -4', fill: 'none', stroke: '#3c6b2f', 'stroke-width': 1.6 }, ag)
  }
}
export const APPLE_SPOTS = [[-16, -68], [14, -84], [4, -58], [-4, -96], [24, -62]]
export function drawApple(g, x, y, r = 6.5) {
  el('circle', { cx: x, cy: y, r, fill: wash('#d63c3c'), ...sa }, g)
  el('path', { d: `M ${x} ${y - r} q 2 -4 5 -4`, fill: 'none', stroke: '#3c6b2f', 'stroke-width': 1.6 }, g)
}

// ---------- tags ----------
export function nameTag(parent, x, y, name, { pulse = 0, level = AGENT_LEVEL[name] } = {}) {
  const color = AGENT_COLOR[name]
  const w = name.length * 9.5 + 46
  el('rect', { x: x - w / 2, y: y - 13, width: w, height: 26, rx: 13, fill: '#ffffff', stroke: color, 'stroke-width': 2 }, parent)
  text(parent, x - 12, y + 0.5, name, { size: 16, weight: 700, fill: darken(color, 0.3), anchor: 'middle', baseline: 'central' })
  if (pulse > 0) el('circle', { cx: x + w / 2 - 15, cy: y, r: 9.5 + 9 * pulse, fill: 'none', stroke: color, 'stroke-width': 2.5, opacity: 1 - pulse }, parent)
  el('circle', { cx: x + w / 2 - 15, cy: y, r: 9.5, fill: color }, parent)
  text(parent, x + w / 2 - 15, y + 0.5, String(level), { size: 13, weight: 700, fill: '#fff', anchor: 'middle', baseline: 'central' })
}
export function treeTag(parent, x, y, id, level, { pulse = 0, done = 0 } = {}) {
  const w = 52, ink = mix('#3c6b2f', '#9a9a9a', done), apple = mix('#c43d3d', '#b9b9b9', done)
  el('rect', { x: x - w / 2, y: y - 13, width: w, height: 26, rx: 13, fill: '#ffffff', stroke: ink, 'stroke-width': 1.8 }, parent)
  text(parent, x - 9, y + 0.5, id, { size: 16, weight: 700, fill: ink, anchor: 'middle', baseline: 'central' })
  if (pulse > 0) el('circle', { cx: x + w / 2 - 14, cy: y, r: 9.5 + 9 * pulse, fill: 'none', stroke: apple, 'stroke-width': 2.5, opacity: 1 - pulse }, parent)
  el('circle', { cx: x + w / 2 - 14, cy: y, r: 9.5, fill: apple }, parent)
  text(parent, x + w / 2 - 14, y + 0.5, String(level), { size: 13, weight: 700, fill: '#fff', anchor: 'middle', baseline: 'central' })
}

// ---------- the board ----------
export function drawBoard(root, cam) {
  const N = 8, h = T.slabDepth
  const corner = (X, Z, Y = 0) => cam(X, Y, Z)
  const quad = (pts) => pts.map((p) => `${f1(p.x)},${f1(p.y)}`).join(' ')
  const sides = [
    [[-4, -4], [4, -4]], [[4, -4], [4, 4]], [[4, 4], [-4, 4]], [[-4, 4], [-4, -4]],
  ].map(([a, b]) => {
    const pts = [corner(a[0], a[1]), corner(b[0], b[1]), corner(b[0], b[1], -h), corner(a[0], a[1], -h)]
    return { pts, d: (pts[0].d + pts[1].d) / 2 }
  }).sort((p, q) => q.d - p.d)
  for (const [i, s] of sides.entries()) {
    el('polygon', { points: quad(s.pts), fill: i % 2 ? T.slabSide : T.slabFront, stroke: T.boardStroke, 'stroke-width': T.boardStrokeW, 'stroke-linejoin': 'round' }, root)
  }
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const X0 = c - 4, Z0 = 4 - r - 1
    const pts = [corner(X0, Z0 + 1), corner(X0 + 1, Z0 + 1), corner(X0 + 1, Z0), corner(X0, Z0)]
    el('polygon', { points: quad(pts), fill: (r + c) % 2 ? T.cellDark : T.cellLight, stroke: T.cellStroke, 'stroke-width': T.cellStrokeW }, root)
  }
  el('polygon', { points: quad([corner(-4, 4), corner(4, 4), corner(4, -4), corner(-4, -4)]), fill: 'none', stroke: T.boardStroke, 'stroke-width': T.boardStrokeW * 1.4, 'stroke-linejoin': 'round' }, root)
}

// A path on the ground between two board points; `upto` (0..1) draws only the first part.
export function groundPath(cam, from, to, upto = 1) {
  const pts = [], n = 24
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * upto
    const p = cam(from[0] + (to[0] - from[0]) * t, 0, from[1] + (to[1] - from[1]) * t)
    pts.push(`${i ? 'L' : 'M'} ${f1(p.x)} ${f1(p.y)}`)
  }
  return pts.join(' ')
}

// ---------- diagram parts ----------
export function chatIcon(parent, x, y, color, dots = [0, 0, 0]) {
  el('path', { d: `M ${x - 15} ${y - 12} h 30 a 6 6 0 0 1 6 6 v 14 a 6 6 0 0 1 -6 6 h -16 l -9 8 v -8 h -5 a 6 6 0 0 1 -6 -6 v -14 a 6 6 0 0 1 6 -6 z`, fill: 'none', stroke: color, 'stroke-width': 2.4, 'stroke-linejoin': 'round' }, parent)
  ;[-8, 0, 8].forEach((dx, i) => el('circle', { cx: x + dx, cy: y + 1 - dots[i], r: 2.3, fill: color }, parent))
}
export function pill(parent, x, y, w, h, fill, o = {}) {
  return el('rect', { x: f1(x), y: f1(y), width: f1(w), height: f1(h), rx: o.rx ?? Math.min(h / 2, 22), fill, stroke: o.stroke ?? 'none', 'stroke-width': o.sw ?? 1.4, 'stroke-dasharray': o.dash, opacity: o.opacity }, parent)
}
export function avatar(parent, x, y, name, scale = 0.42, pose = {}) {
  const g = el('g', { transform: `translate(${f1(x)} ${f1(y)}) scale(${scale})` }, parent)
  drawAgent(g, name, pose)
  return g
}

export const CHIP = {
  neutral: { fill: '#ececee', ink: '#4a4a52' },
  negative: { fill: '#f6d4d0', ink: '#a8321f' },
  good: { fill: lighten(COLORS.feedback, 0.78), ink: COLORS.feedbackDark },
  great: { fill: COLORS.feedback, ink: '#ffffff' },
}
export const chipKind = (v) => (v < 0 ? 'negative' : v === 0 ? 'neutral' : v >= 3 ? 'great' : 'good')
export const fmtCredit = (v) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0')

export function chip(parent, x, y, w, h, v, o = {}) {
  const st = CHIP[chipKind(v)]
  pill(parent, x, y, w, h, st.fill, { rx: 9, stroke: o.outline, sw: 2 })
  text(parent, x + w / 2, y + h / 2 + 1, fmtCredit(v), { size: o.size ?? 17, weight: 700, fill: st.ink, anchor: 'middle', baseline: 'central' })
}
export function taskChip(parent, x, y, w, h, target) {
  pill(parent, x, y, w, h, lighten(COLORS.taca, 0.85), { rx: 9, stroke: COLORS.taca, dash: '4 3', sw: 1.5 })
  text(parent, x + w / 2, y + h / 2 + 1, `→ ${target}`, { size: 15, weight: 700, fill: darken(COLORS.taca, 0.35), anchor: 'middle', baseline: 'central' })
}
