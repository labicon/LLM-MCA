// Page wiring: playback loop, controls, URL params and the window.anim API used by the exporter.
import { mount, render, DURATION, CHAPTERS, POSTER_T } from './anim.js'

const params = new URLSearchParams(location.search)
const embed = params.has('embed'), record = params.has('record')
if (embed) document.body.classList.add('embed')
if (record) document.body.classList.add('record')
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

const svg = document.getElementById('stage')
const scrub = document.getElementById('scrub')
const timeEl = document.getElementById('time')
const playBtn = document.getElementById('play')
const speedBtn = document.getElementById('speed')
const soundBtn = document.getElementById('sound')
const chapterNav = document.getElementById('chapters')
const ticks = document.getElementById('ticks')

mount(svg)
scrub.max = DURATION

let t = Number(params.get('t')) || 0
let playing = !record && !reduced && !params.has('t')
let speed = 1
let last = null

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const chapterButtons = CHAPTERS.map((c, i) => {
  const b = document.createElement('button')
  b.type = 'button'
  b.innerHTML = `<b>${i}</b>${c.title}`
  b.addEventListener('click', () => { seek(c.t + 0.01) })
  chapterNav.appendChild(b)
  const tick = document.createElement('span')
  tick.style.left = `${(c.t / DURATION) * 100}%`
  ticks.appendChild(tick)
  return b
})

function draw() {
  render(t)
  scrub.value = t
  timeEl.textContent = fmt(t)
  let cur = 0
  CHAPTERS.forEach((c, i) => { if (t >= c.t) cur = i })
  chapterButtons.forEach((b, i) => b.setAttribute('aria-current', String(i === cur)))
}
function setPlaying(p) {
  playing = p
  document.body.classList.toggle('paused', !p)
  playBtn.setAttribute('aria-label', p ? 'Pause' : 'Play')
  last = null
  syncAudio()
}
function seek(s) { t = Math.max(0, Math.min(DURATION, s)); draw(); syncAudio() }

// ---- sound: muted on every load. The rAF clock owns t; audio follows it and never the reverse.
// The first unmute (a user gesture) creates the AudioContext and renders the soundtrack once.
let soundOn = false, actx = null, out = null, track = null, rendering = null
let src = null, srcAt = 0, srcT = 0, srcLead = 0
const latency = () => (actx.outputLatency || actx.baseLatency || 0)
function stopAudio() {
  if (!src) return
  src.stop()
  src.disconnect()
  src = null
}
// (re)start the track at t; called on every seek, play/pause, speed change and loop wrap
function syncAudio() {
  stopAudio()
  if (!soundOn || !playing || !track || document.hidden) return
  // start a little ahead, so what is heard after the output latency matches the frame on screen
  srcLead = latency() * speed
  const at = t + srcLead
  if (at >= track.duration) return
  src = actx.createBufferSource()
  src.buffer = track
  src.playbackRate.value = speed // at 2x or 0.5x the pitch shifts like tape
  src.connect(out)
  srcT = at
  srcAt = actx.currentTime
  src.start(0, at)
}
// where the audio is now, on the same clock as t (the latency is read once per start: it jitters)
const audioPos = () => srcT + (actx.currentTime - srcAt) * speed - srcLead
async function setSound(on) {
  soundOn = on
  soundBtn.setAttribute('aria-pressed', String(on))
  soundBtn.title = on ? 'Sound on (m)' : 'Sound off (m)'
  document.body.classList.toggle('sound-on', on)
  if (!on) { stopAudio(); return }
  if (!actx) {
    actx = new AudioContext()
    out = actx.createGain()
    out.connect(actx.destination)
  }
  if (actx.state === 'suspended') actx.resume()
  if (!track) {
    soundBtn.setAttribute('aria-busy', 'true')
    rendering ??= import('./sound.js').then((m) => m.renderSoundtrack(actx.sampleRate))
    track = await rendering
    soundBtn.removeAttribute('aria-busy')
  }
  syncAudio()
}
document.addEventListener('visibilitychange', syncAudio)

function frame(now) {
  if (playing) {
    if (last !== null) {
      // a long gap (a background tab) resumes where it left off instead of jumping ahead
      t += (Math.min(now - last, 250) / 1000) * speed
      if (t >= DURATION) { t %= DURATION; syncAudio() }
      draw()
      // re-sync if the audio has drifted from the picture by more than 50 ms
      if (src && Math.abs(audioPos() - t) > 0.05) syncAudio()
    }
    last = now
  }
  requestAnimationFrame(frame)
}

playBtn.addEventListener('click', () => setPlaying(!playing))
speedBtn.addEventListener('click', () => {
  speed = speed === 1 ? 2 : speed === 2 ? 0.5 : 1
  speedBtn.textContent = `${speed}×`
  syncAudio()
})
soundBtn.addEventListener('click', () => setSound(!soundOn))
scrub.addEventListener('input', () => { seek(Number(scrub.value)) })
scrub.addEventListener('pointerdown', () => { scrub.dataset.wasPlaying = String(playing); setPlaying(false) })
scrub.addEventListener('pointerup', () => { if (scrub.dataset.wasPlaying === 'true') setPlaying(true) })
window.addEventListener('keydown', (e) => {
  // inside the site's overlay, Escape never reaches the parent page: ask it to close
  if (e.key === 'Escape' && embed && window.parent !== window) {
    window.parent.postMessage({ type: 'overlay:close' }, location.origin)
    return
  }
  if (e.target instanceof HTMLInputElement && e.key !== ' ') return
  // a focused button or link activates itself on Space
  if (e.key === ' ' && e.target instanceof Element && e.target.closest('button, a')) return
  if (e.key === ' ' || e.key === 'k') { e.preventDefault(); setPlaying(!playing) }
  else if (e.key === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) setSound(!soundOn)
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    let cur = 0
    CHAPTERS.forEach((c, i) => { if (t >= c.t + 0.5) cur = i })
    const next = e.key === 'ArrowRight' ? Math.min(CHAPTERS.length - 1, cur + 1) : (t - CHAPTERS[cur].t > 1.5 ? cur : Math.max(0, cur - 1))
    seek(CHAPTERS[next].t + 0.01)
  }
})

// Reduced motion: start paused on the overview instead of autoplaying.
if (reduced && !params.has('t') && !record) t = POSTER_T

window.anim = {
  duration: DURATION,
  posterT: POSTER_T,
  chapters: CHAPTERS,
  seek: (s) => { setPlaying(false); seek(s) },
  play: () => setPlaying(true),
  pause: () => setPlaying(false),
  // the exporter's audio track: the same render the page plays, as base64 16-bit WAV
  soundtrackWav: async () => {
    const { renderSoundtrack, encodeWav } = await import('./sound.js')
    const bytes = new Uint8Array(encodeWav(await renderSoundtrack(44100)))
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(bin)
  },
}

Promise.all([
  document.fonts.load('400 20px Pagella'), document.fonts.load('700 20px Pagella'), document.fonts.load('italic 400 20px Pagella'),
  document.fonts.load('italic 700 20px Pagella'), document.fonts.load('20px LMMath', '\u{1D70B}'), document.fonts.load('italic 20px LMRoman'),
]).then(() => {
  setPlaying(playing)
  draw()
  document.body.dataset.ready = '1'
  requestAnimationFrame(frame)
})
