// Project page behaviour: the teaser video, the animation dialog and the results charts.

// ---- teaser: plays only while on screen; reduced motion keeps the poster frame
const teaser = document.getElementById('teaser')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
let teaserVisible = false
function updateTeaser() {
  if (teaserVisible && !reducedMotion.matches && !dialog.open) teaser.play().catch(() => {})
  else teaser.pause()
}
new IntersectionObserver(([entry]) => {
  teaserVisible = entry.isIntersecting
  updateTeaser()
}, { threshold: 0.2 }).observe(teaser)
reducedMotion.addEventListener('change', updateTeaser)

// ---- animation dialog: on small screens the links go to the full page instead
const dialog = document.getElementById('animation-dialog')
const frame = dialog.querySelector('.dialog-frame')
const roomy = matchMedia('(min-width: 769px) and (min-height: 480px)')
for (const link of document.querySelectorAll('.js-open-animation')) {
  link.addEventListener('click', (e) => {
    if (!roomy.matches || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    const iframe = document.createElement('iframe')
    iframe.src = 'animation/index.html?embed=1'
    iframe.title = 'Interactive LLM-MCA animation'
    frame.replaceChildren(iframe)
    dialog.showModal()
    updateTeaser()
  })
}
dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close())
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close() })
// removing the iframe also stops its sound
dialog.addEventListener('close', () => { frame.replaceChildren(); updateTeaser() })
// Escape pressed inside the iframe never reaches this page, so the player posts a message
window.addEventListener('message', (e) => {
  if (e.origin === location.origin && e.data?.type === 'overlay:close') dialog.close()
})

// ---- charts: drawn from the rows of the results table that carry data-chart
const el = (tag, className, text) => {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}
const table = document.getElementById('results-table')
const methods = [...table.tHead.rows[0].cells].slice(1).map((c) => c.textContent)
const ORDER = [1, 0, 3, 4, 2] // LLM-TACA, LLM-MCA, MAPPO, QMIX, LICA, as in the paper's figures
for (const row of table.querySelectorAll('tr[data-chart]')) {
  const max = Number(row.dataset.max)
  const pct = (v) => `${(Math.max(0, Math.min(max, v)) / max) * 100}%`
  const chart = el('figure', 'chart')
  chart.append(el('figcaption', 'chart-title', row.dataset.chart))
  for (const i of ORDER) {
    const label = row.cells[i + 1].textContent.replace('*', '')
    const [mean, ci] = label.split('±').map(Number)
    const line = el('div', `chart-row${methods[i].includes('ours') ? ' is-ours' : ''}`)
    const track = el('span', 'chart-track')
    const bar = el('span', 'chart-bar')
    bar.style.width = pct(mean)
    track.append(bar)
    if (ci > 0) {
      const whisker = el('span', 'chart-ci')
      whisker.style.left = pct(mean - ci)
      whisker.style.right = `calc(100% - ${pct(mean + ci)})`
      track.append(whisker)
    }
    line.append(el('span', 'chart-method', methods[i].replace(' (ours)', '')), track, el('span', 'chart-value', label.replace('±', ' ± ')))
    chart.append(line)
  }
  document.getElementById('charts').append(chart)
}
