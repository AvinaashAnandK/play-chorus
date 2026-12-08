/* Chorus for Reddit: the post as it sits in the feed. Shows today's number, what the
   player has done so far and one button that opens the game. No board data is loaded here. */
import {Endpoint} from '../shared/api.ts'
import {
  BOARD,
  DAY_MS,
  DAYS,
  EPOCH_UTC,
  isLastDay,
  msToNextDay,
  streakOf,
  todayIndex,
} from '../shared/schedule.ts'
import {api, inDevvit, loadLocal, mergeServer, openGame} from './platform.js'

const $ = id => document.getElementById(id)
const store = loadLocal()
let today = todayIndex()
if (!inDevvit && location.search.includes('today=')) {
  const q = Number(new URLSearchParams(location.search).get('today'))
  if (Number.isInteger(q) && q >= 0 && q < DAYS.length) today = q
}
let stats = null

function fmtWait(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

function paint() {
  const ids = DAYS[today]
  const results = ids.map(id => store.results[id])
  const played = results.filter(Boolean).length
  const done = played === ids.length
  const total = results.reduce((n, r) => n + (r ? r.up : 0), 0)
  const streak = streakOf(store.done, today)

  $('sp-num').textContent = `Chorus #${today + 1}`
  $('sp-date').textContent = new Date(EPOCH_UTC + today * DAY_MS + DAY_MS / 2).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
  })

  const pips = $('sp-pips')
  pips.hidden = played === 0
  pips.replaceChildren(...ids.map((id, i) => {
    const r = store.results[id]
    const el = document.createElement('span')
    el.className = 'sp-pip' + (!r ? '' : r.ci === 0 ? ' gold' : r.ci >= 0 ? ' hit' : ' miss')
    el.textContent = !r ? String(i + 1) : r.ci >= BOARD ? 'DC' : r.ci >= 0 ? '#' + (r.ci + 1) : '–'
    return el
  }))

  const cta = $('sp-play')
  cta.classList.toggle('done', done)
  cta.textContent = done ? "See today's results →" : played ? `Continue: thread ${played + 1} of ${ids.length} →` : "Play today's threads →"
  $('sp-sub').textContent = done
    ? `You scored ${total}/${ids.length * 100} upvotes today.`
    : `${ids.length} real Reddit threads a day. 25 seconds each.`

  const bits = []
  if (streak > 0) bits.push(`🔥 ${streak}-day streak`)
  if (done && !isLastDay()) bits.push(`Next threads in ${fmtWait(msToNextDay())}`)
  else if (stats && stats.players > 0) bits.push(`${stats.players} ${stats.players === 1 ? 'player' : 'players'} finished today`)
  $('sp-status').textContent = bits.join(' · ') || '\u00a0'
}

async function refresh() {
  const rsp = await api('GET', Endpoint.Init)
  if (!rsp || rsp.error) return
  if (inDevvit || !location.search.includes('today=')) today = rsp.today
  stats = rsp.stats
  mergeServer(store, rsp)
  paint()
}

$('sp-play').addEventListener('click', ev => openGame(ev))
// Coming back from the game (or to the tab): show what was just played.
window.addEventListener('focus', () => { Object.assign(store, loadLocal()); paint(); void refresh() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) { Object.assign(store, loadLocal()); paint() } })
// The game runs in a second frame on the same origin: repaint as soon as it saves a result.
window.addEventListener('storage', () => { Object.assign(store, loadLocal()); paint() })
setInterval(paint, 60_000)

paint()
void refresh()
