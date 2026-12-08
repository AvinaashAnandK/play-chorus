/* Chorus for Reddit: the game inside the expanded post.
   Forked from the Chorus section of ../v3/app.js. Same boards, matcher, scoring and screens;
   results go to the server (Redis, per Reddit user) and the days follow a fixed UTC schedule. */
import {Endpoint} from '../shared/api.ts'
import {
  BOARD,
  DAY_MS,
  DAYS as DAY_IDS,
  DEEP_PTS,
  EGG_PTS,
  EPOCH_UTC,
  msToNextDay,
  RANK_PTS,
  squareFor,
  streakOf,
  todayIndex,
} from '../shared/schedule.ts'
import CATS from './index.json'
import {
  api,
  context,
  copyText,
  inDevvit,
  loadLocal,
  mergeServer,
  openLink,
  promptLogin,
  saveLocal,
  toast,
} from './platform.js'

const SECONDS = 25
const AUTO_NEXT = 8 // seconds before the next thread opens by itself
const LOGO = 'img/chorus.webp'
window.__timerScale = window.__timerScale || 1

const $ = (s, el = document) => el.querySelector(s)
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c])
const unmd = s => String(s || '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_~`#>]+/g, '')
const fmtUp = n => Number(n).toLocaleString('en-GB')
const reducedMotion = () => Boolean(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)

/* ---------- timers ---------- */
let timer = null
let gen = 0
let activeTimeouts = []
function clearScheduled() {
  if (timer) { clearInterval(timer); timer = null }
  activeTimeouts.forEach(id => clearTimeout(id))
  activeTimeouts = []
}
function after(ms, fn) {
  const my = gen
  const id = setTimeout(() => { if (my === gen) fn() }, ms)
  activeTimeouts.push(id)
  return id
}

/* ---------- answer matching (unchanged from v3/app.js) ---------- */
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function keyRe(k) {
  k = k.toLowerCase()
  if (k.startsWith('=')) return '^' + reEsc(k.slice(1)) + '(?:s|es)?$' // whole guess only (titles like "One")
  if (k.startsWith('*')) return reEsc(k.slice(1))
  if (k.endsWith('*')) return '(?<![a-z])' + reEsc(k.slice(0, -1))
  return '(?<![a-z])' + reEsc(k) + '(?:s|es)?(?![a-z])'
}
function lev(a, b) {
  const m = a.length, n = b.length
  const d = Array.from({length: m + 1}, (_, i) => [i])
  for (let j = 1; j <= n; j++) d[0][j] = j
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
  }
  return d[m][n]
}
function matchGuess(guess, clusters) {
  const g = guess.toLowerCase().replace(/[’‘]/g, "'").trim()
  if (g.length < 2) return -1
  let best = null
  clusters.forEach((c, ci) => c.keys.forEach(k => {
    const m = new RegExp(keyRe(k.replace(/’/g, "'"))).exec(g)
    if (m) {
      const cand = [m.index, -k.length, ci]
      if (!best || cand[0] < best[0] || (cand[0] === best[0] && cand[1] < best[1])) best = cand
    }
  }))
  if (best) return best[2]
  const words = [g, ...g.split(/\s+/).filter(w => w.length >= 5)]
  let fz = null
  clusters.forEach((c, ci) => c.keys.forEach(k => {
    if (k.startsWith('=')) return // exact-only keys get no typo tolerance
    const key = k.replace(/\*/g, '').toLowerCase()
    if (key.length < 4) return
    for (const w of words) {
      const tol = key.length >= 8 ? 2 : 1
      const dist = lev(w, key)
      if (dist <= tol && (!fz || dist < fz[0])) fz = [dist, ci]
    }
  }))
  return fz ? fz[1] : -1
}

/* ---------- boards and schedule ---------- */
const DAYS = DAY_IDS
const cat = id => CATS[id] || ''
const byId = {} // thread id -> board, filled one day at a time
const dayLoads = {}
/** Fetch a day's three boards (bundled with the app as days/N.json). */
function loadDay(d) {
  dayLoads[d] ??= fetch(`days/${d}.json`)
    .then(rsp => { if (!rsp.ok) throw new Error(`days/${d}.json: HTTP ${rsp.status}`); return rsp.json() })
    .then(list => {
      list.forEach(t => {
        t.board.forEach((a, i) => { a.up = RANK_PTS[i] })
        t.deep_cuts.forEach(a => { a.up = DEEP_PTS })
        byId[t.id] = t
      })
    })
    .catch(err => { delete dayLoads[d]; throw err })
  return dayLoads[d]
}
async function ready(d) {
  try { await loadDay(d); return true } catch (err) {
    console.error(err)
    stage.innerHTML = `<section class="v3-panel dv-loading"><p>Couldn't load these threads. Check your connection and try again.</p><button type="button" class="v3-cta" id="dv-retry">Try again</button></section>`
    $('#dv-retry').onclick = () => show()
    return false
  }
}

// One date for every player: the UTC day. The server confirms it on load.
let TODAY = todayIndex()
if (!inDevvit) { // local QA only: ?today=9 opens a later day
  const q = Number(new URLSearchParams(location.search).get('today'))
  if (Number.isInteger(q) && q >= 0 && q < DAYS.length && location.search.includes('today=')) TODAY = q
}
const dayDate = d => new Date(EPOCH_UTC + d * DAY_MS + DAY_MS / 2)
const fmtDay = (d, long) => dayDate(d).toLocaleDateString('en-GB', long
  ? {weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC'}
  : {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'})
const dayLabel = d => (d === TODAY ? 'Today' : d === TODAY - 1 ? 'Yesterday' : d === TODAY + 1 ? 'Tomorrow' : fmtDay(d, false))
const isLastDay = () => TODAY >= DAYS.length - 1 // no newer day will open
const utcToday = () => new Date().toISOString().slice(0, 10)
function fmtWait(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

/* ---------- the player ---------- */
const store = loadLocal()
const session = {loggedIn: false, username: null, ready: false, subreddit: context.subredditName || ''}
const statsByDay = {}
const res = id => store.results[id]
const dayResults = d => DAYS[d].map(res)
const dayDone = d => DAYS[d].every(id => res(id))
const dayUp = d => dayResults(d).reduce((n, r) => n + (r ? r.up : 0), 0)
const dayBonus = d => dayResults(d).reduce((n, r) => n + (r && r.bonus ? r.bonus : 0), 0)
const dayHints = d => dayResults(d).filter(r => r && r.hint).length
const nextSlot = d => DAYS[d].findIndex(id => !res(id))
const streak = () => streakOf(store.done, TODAY)

const ch = {view: 'cover', day: TODAY, slot: 0, inspect: 0}
const stage = $('#v3-stage')

function syncChrome() {
  const n = streak()
  const chip = $('#dv-streak')
  chip.hidden = n < 1
  chip.textContent = `🔥 ${n}`
  chip.title = `${n}-day streak`
  chip.setAttribute('aria-label', `${n}-day streak`)
  // the day on screen: an archive day while it is being played, otherwise today
  $('#dv-day').textContent = `#${(['play', 'reveal', 'day'].includes(ch.view) ? ch.day : TODAY) + 1}`
}

/** Save a finished thread: locally first, then to the player's Reddit account. */
async function pushResult(id) {
  const rsp = await api('POST', Endpoint.Result, {id, r: store.results[id]})
  if (!rsp || rsp.error || !rsp.state || !rsp.state.results[id]) return // logged out: the browser copy is the only one
  store.results = {...store.results, ...rsp.state.results}
  store.done = {...store.done, ...rsp.state.done}
  store.commented = {...rsp.state.commented}
  saveLocal(store)
  const d = DAYS.findIndex(ids => ids.includes(id))
  if (rsp.stats) {
    statsByDay[d] = rsp.stats
    if (ch.view === 'day' && ch.day === d) paintCommunity(d)
  }
  syncChrome()
}

/* ---------- shared bits ---------- */
function boardHtml(t, revealed, hitCi, inspectCi, animate, eggFound) {
  const slots = t.board.map((a, i) => {
    const rk = `#${i + 1}`
    if (!revealed) {
      return `<div class="v3-slot locked"><div class="v3-slot-left"><span class="v3-rk">${rk}</span><span class="v3-lbl">Hidden</span></div><div class="v3-pts">?</div></div>`
    }
    const ratio = Math.max(0.06, a.up / 100).toFixed(3)
    return `<button type="button" class="v3-slot open ${hitCi === i ? 'hit' : ''} ${inspectCi === i ? 'inspected' : ''} ${animate ? 'cascade-in' : ''}" data-ci="${i}" data-delay="${animate ? i * 40 : 0}">
        <div class="v3-slot-bar" data-scale="${ratio}"></div>
        <div class="v3-slot-left"><span class="v3-rk">${rk}</span><span class="v3-lbl">${esc(a.label)}</span></div>
        <div class="v3-pts">${a.up}</div>
      </button>`
  }).join('')
  const others = revealed && t.deep_cuts.length ? `
      <details class="v3-drawer">
        <summary><span>${t.deep_cuts.length} deep cuts: other answers in the thread, ${DEEP_PTS} each</span><span>▾</span></summary>
        <div class="v3-dc-grid">${t.deep_cuts.map((dc, j) => `<span class="v3-dc-chip ${hitCi === BOARD + j ? 'is-hit' : ''}">${hitCi === BOARD + j ? '• ' : ''}${esc(dc.label)}<em>${dc.up}</em></span>`).join('')}</div>
      </details>` : ''
  const eggs = t.eggs || []
  const eggHtml = revealed && eggs.length ? `
      <details class="v3-drawer ch-egg-drawer" ${eggFound ? 'open' : ''}>
        <summary><span>🥚 ${eggs.length === 1 ? '1 Easter egg' : eggs.length + ' Easter eggs'}: ${eggs.length === 1 ? 'a joke' : 'jokes'} Reddit upvoted, +${EGG_PTS} bonus</span><span>▾</span></summary>
        <div class="v3-dc-grid">${eggs.map(e => `<a class="v3-dc-chip ch-egg-chip ${eggFound === e.label ? 'is-hit' : ''}" href="${e.top.url}">${eggFound === e.label ? '• ' : ''}${esc(e.label)}<em>${fmtUp(e.score)} upvotes ↗</em></a>`).join('')}</div>
      </details>` : ''
  return `<section class="v3-panel subtle" aria-label="Answer board">
      <div class="v3-kicker"><span>Top 8 answers</span><span>${revealed ? 'Tap a row for the comment' : 'Upvotes'}</span></div>
      <div class="v3-board-cols" id="ch-board">${slots}</div>
      ${others}
      ${eggHtml}
    </section>`
}

/** Bar widths and stagger are set from script, so the markup carries no inline styles. */
function paintBoard(animate) {
  stage.querySelectorAll('.v3-slot[data-delay]').forEach(el => { if (Number(el.dataset.delay)) el.style.animationDelay = el.dataset.delay + 'ms' })
  const bars = stage.querySelectorAll('.v3-slot-bar[data-scale]')
  const set = () => bars.forEach(b => { b.style.transform = `scaleX(${b.dataset.scale})` })
  if (!animate) return set()
  bars.forEach(b => { b.style.transform = 'scaleX(0)' })
  requestAnimationFrame(() => requestAnimationFrame(set))
  setTimeout(set, 400) // rAF doesn't fire in a hidden frame
}

function quoteHtml(t, ci, hitCi) {
  const a = [...t.board, ...t.deep_cuts][ci] || t.board[0]
  const body = unmd(a.top.body.trim())
  return `<div class="v3-quote-head"><span>${ci < BOARD ? '#' + (ci + 1) : 'Deep cut'} · ${esc(a.label)}${ci === hitCi ? ' (your answer)' : ''}</span><span>${a.up} upvotes</span></div>
      <div class="v3-quote-body">“${esc(body.slice(0, 220))}${body.length > 220 ? '…' : ''}”</div>
      <div class="v3-quote-meta"><span>Top comment: ${fmtUp(a.top.score)} upvotes · ${a.n} ${a.n === 1 ? 'comment' : 'comments'} gave this answer</span>
      <a href="${a.top.url}">Read it ↗</a></div>`
}

const threadLink = t => `<a class="ch-thread-link" href="${t.thread_url}">
      <span class="ch-tl-q">“${esc(t.thread_title)}”</span>
      <span class="ch-tl-meta">r/${esc(t.subreddit)} · ${fmtUp(t.num_comments)} comments ↗</span></a>`

const dayPips = d => `<div class="ch-pips" aria-label="Threads played">${DAYS[d].map((id, i) => {
      const r = res(id)
      const cls = !r ? '' : r.ci === 0 ? 'gold' : r.ci >= 0 ? 'hit' : 'miss'
      return `<span class="ch-pip ${cls}" title="Thread ${i + 1}${r ? `: ${r.up} upvotes` : ''}">${r ? (r.ci >= BOARD ? 'DC' : r.ci >= 0 ? '#' + (r.ci + 1) : '–') : i + 1}</span>`
    }).join('')}</div>`

function go(view, extra = {}) {
  clearScheduled()
  gen++
  Object.assign(ch, {view}, extra)
  void show().then(() => window.scrollTo(0, 0))
}

async function playDay(d) {
  if (d > TODAY) return
  if (!(await ready(d))) return
  const s = nextSlot(d)
  if (s < 0) return go('day', {day: d})
  ch.day = d; ch.slot = s
  startThread()
}

/** Render the current view once the boards it needs have arrived. */
async function show() {
  const view = ch.view, my = gen
  const need = view === 'archive' ? -1 : view === 'day' || view === 'reveal' ? ch.day : TODAY
  if (need >= 0 && !(await ready(need))) return
  if (ch.view !== view || gen !== my) return // the player moved on while it loaded
  render()
}

function render() {
  syncChrome()
  if (ch.view === 'play') ch.view = 'cover'
  if (ch.view === 'reveal') return renderReveal(false)
  if (ch.view === 'day') return renderDay()
  if (ch.view === 'archive') return renderArchive()
  return renderCover()
}

/* ---------- Cover ---------- */
function renderCover() {
  const d = TODAY, s = nextSlot(d), started = DAYS[d].some(res)
  const primary = s < 0 ? "See today's results →" : started ? `Continue: thread ${s + 1} of ${DAYS[d].length} →` : 'Start thread 1 →'
  const n = streak()
  const firstTime = !Object.keys(store.results).length
  stage.innerHTML = `
      <section class="v3-panel ch-cover">
        <div class="v3-kicker ch-cover-kick"><span>Chorus #${d + 1}</span><span>${fmtDay(d, true)}</span></div>
        <img class="ch-logo" src="${LOGO}" alt="Chorus" width="420" height="405">
        <h1 class="ch-catch">Guess Reddit's most upvoted answer.</h1>
        <p class="ch-sub">${DAYS[d].length} threads a day. ${SECONDS} seconds each. The higher it ranks, the more upvotes you score.</p>
        ${started ? dayPips(d) : ''}
        <div class="ch-cover-btns">
          <button type="button" class="v3-cta" id="ch-play">${primary}</button>
          <div class="ch-cover-row">
            <button type="button" class="v3-cta ghost" id="ch-rules">How to play</button>
            <button type="button" class="v3-cta ghost" id="ch-archive">Archive</button>
          </div>
        </div>
        <p class="dv-cover-note">${n > 0 ? `🔥 ${n}-day streak. ` : ''}${firstTime ? 'Today: ' + DAYS[d].map(id => esc(cat(id))).join(' · ') + '.' : s < 0 && !isLastDay() ? `New threads in ${fmtWait(msToNextDay())}.` : 'Today: ' + DAYS[d].map(id => esc(cat(id))).join(' · ') + '.'}</p>
        ${s < 0 ? `<div class="ch-links"><div class="v3-kicker"><span>Today's threads</span></div>${DAYS[d].map(id => threadLink(byId[id])).join('')}</div>` : ''}
      </section>`
  $('#ch-play').onclick = () => playDay(d)
  $('#ch-rules').onclick = openRules
  $('#ch-archive').onclick = () => go('archive')
}

/* ---------- Live thread ---------- */
function startThread() {
  clearScheduled()
  gen++
  const my = gen
  ch.view = 'play'
  syncChrome()
  const d = ch.day, id = DAYS[d][ch.slot], t = byId[id]
  const all = [...t.board, ...t.deep_cuts]
  const eggs = t.eggs || []
  const known = [...all, ...eggs] // eggs are matched like answers but don't end the thread
  const live = {misses: 0, deep: 0, tried: [], left: SECONDS, egg: null, hint: false}

  stage.innerHTML = `
      <div class="v3-chorus-grid" data-active="true">
        <section class="v3-panel">
          <div class="v3-kicker"><span>Thread ${ch.slot + 1} of ${DAYS[d].length} · ${esc(t.category)}</span><span>${d === TODAY ? 'Today' : fmtDay(d)}</span></div>
          <div class="v3-clock">
            <div class="v3-clock-track"><div class="v3-clock-fill" id="ch-fill"></div></div>
            <div class="v3-clock-secs" id="ch-secs">${SECONDS}s</div>
          </div>
          <p class="ch-asked">Someone asked r/${esc(t.subreddit)}:</p>
          <div class="v3-prompt">${esc(t.prompt)}</div>
          <form class="v3-ch-form" id="ch-form" autocomplete="off">
            <label for="ch-in" class="ch-sr">Your guess</label>
            <input id="ch-in" placeholder="Name a top-8 answer…" maxlength="60" enterkeyhint="send" autocapitalize="off" autocorrect="off" spellcheck="false">
            <button type="submit" class="v3-ch-submit">Lock in</button>
          </form>
          <div class="v3-miss-rail" id="ch-rail"><span>Aim for #1. Wrong guesses are free, so keep going until one matches.</span></div>
          ${t.hint ? `<div class="ch-hint-row">
            <button type="button" class="ch-hint-btn" id="ch-hint" aria-controls="ch-hint-txt">💡 Hint</button>
            <p class="ch-hint" id="ch-hint-txt" hidden>${esc(t.hint)}</p>
          </div>` : ''}
        </section>
        ${boardHtml(t, false)}
      </div>`
  window.scrollTo(0, 0)

  const input = $('#ch-in')
  input.focus({preventScroll: true})
  const t0 = performance.now()
  const tick = () => {
    if (my !== gen) return
    const elapsed = ((performance.now() - t0) / 1000) * (window.__timerScale || 1)
    live.left = Math.max(0, SECONDS - elapsed)
    const secEl = $('#ch-secs'), fillEl = $('#ch-fill')
    if (!secEl || !fillEl) return
    const warn = live.left <= 12 && live.left > 6, low = live.left <= 6
    secEl.textContent = Math.ceil(live.left) + 's'
    secEl.classList.toggle('warn', warn); secEl.classList.toggle('low', low)
    fillEl.style.transform = `scaleX(${(live.left / SECONDS).toFixed(4)})`
    fillEl.classList.toggle('warn', warn); fillEl.classList.toggle('low', low)
    if (live.left <= 0) finishThread(t, live, null)
  }
  timer = setInterval(tick, 80)

  $('#ch-form').onsubmit = e => {
    e.preventDefault()
    const g = input.value.trim()
    if (!g) return
    const ci = matchGuess(g, known)
    if (ci >= 0 && ci < all.length) { input.blur(); return finishThread(t, live, {guess: g, ci}) }
    if (ci >= all.length) { // Easter egg: bonus, then keep guessing
      const egg = eggs[ci - all.length]
      const fresh = !live.egg
      if (fresh) live.egg = egg.label
      input.value = ''
      const rail = $('#ch-rail')
      rail.className = 'v3-miss-rail is-egg'
      rail.innerHTML = fresh
        ? `<span>🥚 Easter egg! “${esc(egg.label)}” is a joke Reddit upvoted ${fmtUp(egg.score)} times. +${EGG_PTS} bonus. Now name a real answer.</span>`
        : `<span>🥚 You've already found this thread's Easter egg. Now name a real answer.</span>`
      tick()
      return
    }
    // miss: nobody in the thread said it
    live.misses++
    live.tried.push(g)
    input.value = ''
    const rail = $('#ch-rail')
    rail.className = 'v3-miss-rail is-miss'
    rail.innerHTML = `<span>Try again · Nobody in the thread said “${esc(g)}”</span>
        <span class="v3-tried">${live.tried.map(x => `<span>${esc(x)}</span>`).join('')}</span>`
    const form = $('#ch-form')
    form.classList.remove('v3-shake'); void form.offsetWidth; form.classList.add('v3-shake')
    tick()
  }

  const hintBtn = $('#ch-hint')
  if (hintBtn) hintBtn.onclick = () => {
    live.hint = true
    $('#ch-hint-txt').hidden = false
    hintBtn.disabled = true
    hintBtn.textContent = '💡 Hint used'
    input.focus({preventScroll: true})
  }
}

function finishThread(t, live, hit) {
  clearScheduled()
  const r = {
    ci: hit ? hit.ci : -1,
    guess: hit ? hit.guess : '',
    up: hit ? [...t.board, ...t.deep_cuts][hit.ci].up : 0,
    misses: live.misses,
    deep: live.deep,
    egg: live.egg,
    bonus: live.egg ? EGG_PTS : 0,
    hint: live.hint,
    left: Math.round(live.left * 10) / 10,
    used: Math.round((SECONDS - live.left) * 10) / 10,
    at: new Date().toISOString(),
  }
  store.results[t.id] = r
  const d = DAYS.findIndex(ids => ids.includes(t.id))
  if (dayDone(d) && !store.done[d]) store.done[d] = utcToday()
  saveLocal(store)
  void pushResult(t.id)
  ch.inspect = r.ci >= 0 ? r.ci : 0
  ch.view = 'reveal'
  syncChrome()
  renderReveal(true)
}

/* ---------- Reveal + automatic switch to the next thread ---------- */
function renderReveal(animate) {
  clearScheduled()
  gen++
  const d = ch.day, id = DAYS[d][ch.slot], t = byId[id], r = res(id)
  if (!r) return startThread()
  const anim = animate && !reducedMotion()
  const last = ch.slot >= DAYS[d].length - 1 || nextSlot(d) < 0
  const nextLabel = last ? (d === TODAY ? "See today's results" : "See the day's results") : `Next thread (${ch.slot + 2} of ${DAYS[d].length})`

  const all = [...t.board, ...t.deep_cuts]
  const tier = r.ci >= BOARD ? ['tier-ok', 'Deep cut'] : r.ci === 0 ? ['tier-gold', '#1 answer'] : r.ci >= 0 && r.ci < 5 ? ['tier-violet', `#${r.ci + 1} answer`] : r.ci >= 0 ? ['tier-ok', `#${r.ci + 1} answer`] : ['tier-miss', 'Out of time']
  const title = r.ci >= 0 ? esc(all[r.ci].label) : `The top answer was ${esc(t.board[0].label)}`
  const sub = r.ci >= 0
    ? `You said “${esc(r.guess)}”${r.misses ? ` after ${r.misses} ${r.misses === 1 ? 'miss' : 'misses'}` : ' first time'}.${r.ci > 0 ? ` #1 was ${esc(t.board[0].label)}.` : ''}`
    : 'No match before the clock ran out, so this thread scores 0.'
  const extras = [r.egg ? `🥚 Easter egg found: “${esc(r.egg)}”, +${r.bonus} bonus.` : '', r.hint ? '💡 You used the hint.' : ''].filter(Boolean).join(' ')

  stage.innerHTML = `
      <div class="v3-chorus-grid" data-active="false">
        <section class="v3-panel">
          <div class="v3-kicker"><span>Thread ${ch.slot + 1} of ${DAYS[d].length} · ${esc(t.category)}</span><span>${d === TODAY ? 'Today' : fmtDay(d)}</span></div>
          <div class="v3-prompt dv-prompt-sm">${esc(t.prompt)}</div>
          <div class="v3-verdict ${tier[0]}">
            <div class="v3-verdict-row">
              <span class="v3-stamp ${tier[0]} ${anim ? 'anim-land' : ''}">${tier[1]}</span>
              <span class="v3-verdict-pts">+${r.up} upvotes${r.bonus ? ` <span class="ch-egg-pts">🥚 +${r.bonus}</span>` : ''}</span>
            </div>
            <div class="v3-verdict-title">${title}</div>
            <p class="v3-verdict-sub">${sub}${extras ? `<br>${extras}` : ''}</p>
          </div>
          <div class="v3-quote" id="ch-quote-box">${quoteHtml(t, ch.inspect, r.ci)}</div>
          <div class="ch-auto" id="ch-auto">
            <button type="button" class="v3-cta" id="ch-next"><span>${nextLabel} →</span></button>
            <div class="ch-auto-row">
              <span class="ch-auto-txt" id="ch-auto-txt">Opens in ${AUTO_NEXT}s</span>
              <button type="button" class="ch-linkbtn" id="ch-stay">Stay on this board</button>
            </div>
            <div class="ch-auto-track"><i id="ch-auto-fill"></i></div>
          </div>
          ${threadLink(t)}
        </section>
        ${boardHtml(t, true, r.ci, ch.inspect, anim, r.egg)}
      </div>`
  paintBoard(anim)
  window.scrollTo(0, 0)

  const advance = () => {
    if (last) go('day', {day: d})
    else { ch.slot = nextSlot(d) >= 0 ? nextSlot(d) : ch.slot + 1; startThread() }
  }
  const stay = () => {
    clearScheduled()
    gen++
    const box = $('#ch-auto')
    if (box) box.classList.add('held')
    const txt = $('#ch-auto-txt')
    if (txt) txt.textContent = "Paused. Go on when you're ready."
    const stayBtn = $('#ch-stay')
    if (stayBtn) stayBtn.remove()
    $('#ch-next').onclick = advance
  }
  $('#ch-next').onclick = advance
  $('#ch-stay').onclick = stay

  // countdown bar, then switch automatically
  const fill = $('#ch-auto-fill')
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (fill) { fill.style.transition = `transform ${AUTO_NEXT}s linear`; fill.style.transform = 'scaleX(0)' }
  }))
  for (let s = 1; s < AUTO_NEXT; s++) after(s * 1000, () => { const el = $('#ch-auto-txt'); if (el) el.textContent = `Opens in ${AUTO_NEXT - s}s` })
  // Only move on while the player is looking: a hidden or unfocused post waits instead of burning the next thread's clock.
  after(AUTO_NEXT * 1000, () => (document.hidden || !document.hasFocus() ? stay() : advance()))

  stage.querySelectorAll('[data-ci]').forEach(el => el.onclick = () => {
    stay() // reading a comment pauses the auto switch
    ch.inspect = Number(el.dataset.ci)
    stage.querySelectorAll('[data-ci]').forEach(x => x.classList.toggle('inspected', Number(x.dataset.ci) === ch.inspect))
    $('#ch-quote-box').innerHTML = quoteHtml(t, ch.inspect, r.ci)
  })
  // opening a drawer or a link, or scrolling down to the board, also means the player is reading
  stage.querySelectorAll('details, a').forEach(el => el.addEventListener('click', () => { if ($('#ch-stay')) stay() }))
  const my = gen
  const onScroll = () => {
    if (my !== gen) return window.removeEventListener('scroll', onScroll)
    if (window.scrollY > 40 && $('#ch-stay')) { window.removeEventListener('scroll', onScroll); stay() }
  }
  window.addEventListener('scroll', onScroll, {passive: true})
}

/* ---------- Day results ---------- */
function shareText(d) {
  const total = dayUp(d), max = DAYS[d].length * 100, bonus = dayBonus(d), hints = dayHints(d)
  const squares = DAYS[d].map(id => squareFor(res(id) ? res(id).ci : undefined)).join('')
  const extra = [bonus ? `🥚 +${bonus} bonus` : '', hints ? `💡 ${hints} ${hints === 1 ? 'hint' : 'hints'}` : ''].filter(Boolean).join(' · ')
  return {text: `Chorus #${d + 1} ${squares}\n${total}/${max} upvotes${extra ? '\n' + extra : ''}`, extra, total, max}
}

function renderDay() {
  const d = ch.day
  const {text: share, extra, total, max} = shareText(d)
  const s = nextSlot(d)
  const done = s < 0
  const n = streak()
  stage.innerHTML = `
      <section class="v3-panel ch-day">
        <div class="v3-kicker"><span>Chorus #${d + 1} · ${dayLabel(d)}</span><span>${fmtDay(d, true)}</span></div>
        <div class="ch-day-hero">
          <img class="ch-logo sm" src="${LOGO}" alt="">
          <div>
            <div class="ch-big">${total}<span>/${max} upvotes</span></div>
            ${extra ? `<div class="ch-day-extra">${extra}</div>` : ''}
            ${dayPips(d)}
          </div>
        </div>
        ${done && d === TODAY ? `<p class="dv-next" id="dv-next"></p>` : ''}
        <ol class="ch-rows">
          ${DAYS[d].map((id, i) => {
            const t = byId[id], r = res(id)
            return `<li class="ch-row">
              <div class="ch-row-main">
                <span class="v3-kicker">Thread ${i + 1} · ${esc(t.category)}</span>
                <b>${esc(t.prompt)}</b>
                <span class="ch-row-you">${!r ? 'Not played yet' : r.ci >= 0 ? `You: ${esc(r.guess)} → ${r.ci < BOARD ? '#' + (r.ci + 1) : 'Deep cut:'} ${esc([...t.board, ...t.deep_cuts][r.ci].label)}` : `Out of time · #1 was ${esc(t.board[0].label)}`}${r && r.egg ? ` · 🥚 ${esc(r.egg)}` : ''}${r && r.hint ? ' · 💡 hint' : ''}</span>
                ${r ? `<a class="ch-row-link" href="${t.thread_url}">Open the thread on r/${esc(t.subreddit)} ↗</a>` : ''}
              </div>
              <span class="ch-row-up">${r ? '+' + r.up : '–'}${r && r.bonus ? `<small class="ch-egg-pts">🥚 +${r.bonus}</small>` : ''}</span>
            </li>`
          }).join('')}
        </ol>
        ${done ? `<div class="v3-share-box">
          <pre class="v3-share-pre">${esc(share)}</pre>
          <button type="button" class="v3-cta primary-action auto" id="ch-copy">Share</button>
        </div>
        <div class="dv-comment" id="dv-comment"></div>
        <div class="dv-community" id="dv-community" aria-live="polite"></div>` : ''}
        <div class="v3-btn-row dv-day-btns">
          ${s >= 0 ? `<button type="button" class="v3-cta" id="ch-cont">Play thread ${s + 1} →</button>` : `<button type="button" class="v3-cta" id="ch-arch">${TODAY > 0 ? 'Play the archive →' : 'See the archive →'}</button>`}
          <button type="button" class="v3-cta ghost auto" id="ch-home">Chorus home</button>
        </div>
      </section>`

  if ($('#ch-copy')) $('#ch-copy').onclick = e => {
    const ok = copyText(share)
    e.currentTarget.textContent = ok ? 'Copied' : 'Share'
    if (ok) toast('Result copied. Paste it anywhere.')
  }
  if ($('#ch-cont')) $('#ch-cont').onclick = () => playDay(d)
  if ($('#ch-arch')) $('#ch-arch').onclick = () => go('archive')
  $('#ch-home').onclick = () => go('cover')

  const next = $('#dv-next')
  if (next) {
    const paint = () => {
      next.textContent = isLastDay()
        ? `That was the last day of this run. ${n > 0 ? `You finished on a ${n}-day streak.` : 'Every day is in the archive.'}`
        : `${n > 0 ? `🔥 ${n}-day streak. ` : ''}Chorus #${TODAY + 2} opens in ${fmtWait(msToNextDay())} (midnight UTC).`
    }
    paint()
    const my = gen
    const iv = setInterval(() => { if (my !== gen || !document.body.contains(next)) return clearInterval(iv); paint() }, 30_000)
  }
  if (done) {
    paintComment(d)
    paintCommunity(d)
    if (!statsByDay[d]) {
      api('GET', `${Endpoint.Stats}?day=${d}`).then(rsp => {
        if (!rsp || rsp.error) return
        statsByDay[d] = rsp.stats
        if (ch.view === 'day' && ch.day === d) paintCommunity(d)
      })
    }
  }
}

/** How everyone else did: players, average and the day's best totals. */
function paintCommunity(d) {
  const box = $('#dv-community')
  if (!box) return
  const st = statsByDay[d]
  const loginNote = session.ready && !session.loggedIn
    ? `<p class="dv-note">You're playing logged out, so this result stays in this browser. <button type="button" class="ch-linkbtn" id="dv-login">Log in to Reddit</button> to keep your streak and join the day's ranking.</p>`
    : ''
  if (!st || !st.players) {
    box.innerHTML = loginNote
  } else {
    const me = session.username
    box.innerHTML = `
      <div class="v3-kicker"><span>r/${esc(session.subreddit || 'this community')} · Chorus #${d + 1}</span><span>${st.players} ${st.players === 1 ? 'player' : 'players'} finished</span></div>
      <p class="dv-avg">${st.players === 1 && st.rank === 1 ? "You're the first to finish this one here." : `Average score: <b>${st.average}</b>/300.`}${st.rank && st.players > 1 ? ` You're <b>#${st.rank}</b> of ${st.players}.` : ''}</p>
      ${st.top.length > 1 || (st.top.length === 1 && st.top[0].name !== me) ? `<ol class="dv-top">${st.top.map((p, i) => `<li class="${p.name === me ? 'me' : ''}"><span class="rk">${i + 1}</span><span class="nm">u/${esc(p.name)}</span><span class="sc">${p.score}</span></li>`).join('')}</ol>` : ''}
      ${loginNote}`
  }
  if ($('#dv-login')) $('#dv-login').onclick = promptLogin
}

/** "Comment my result": always the player's own choice, on its own button. */
function paintComment(d) {
  const box = $('#dv-comment')
  if (!box) return
  if (!session.loggedIn) { box.innerHTML = ''; return }
  const url = store.commented[d]
  if (url) {
    box.innerHTML = `<p class="dv-note">Your result is in the comments. <a href="${esc(url)}">View your comment ↗</a></p>`
    return
  }
  box.innerHTML = `<button type="button" class="v3-cta ghost" id="dv-comment-open">💬 Comment my result</button>`
  $('#dv-comment-open').onclick = () => {
    const line = shareText(d).text.replace(/\n/g, ' · ')
    box.innerHTML = `
      <form class="dv-comment-form" id="dv-comment-form">
        <label class="v3-kicker" for="dv-msg">Comment on this post as u/${esc(session.username || 'you')}</label>
        <textarea id="dv-msg" maxlength="300" rows="2" placeholder="Add a few words (optional). No answers, please."></textarea>
        <pre class="v3-share-pre">${esc(line)}</pre>
        <div class="v3-btn-row">
          <button type="submit" class="v3-cta" id="dv-post">Post comment</button>
          <button type="button" class="v3-cta ghost auto" id="dv-cancel">Cancel</button>
        </div>
        <p class="dv-note" id="dv-comment-note">Squares and score only, so nobody is spoiled. With your own words it's a comment on the post; without, it goes under the pinned results comment.</p>
      </form>`
    $('#dv-msg').focus({preventScroll: true})
    $('#dv-cancel').onclick = () => paintComment(d)
    $('#dv-comment-form').onsubmit = async e => {
      e.preventDefault()
      const btn = $('#dv-post')
      btn.disabled = true
      btn.textContent = 'Posting…'
      const rsp = await api('POST', Endpoint.Comment, {day: d, message: $('#dv-msg').value})
      if (rsp && rsp.ok) {
        store.commented[d] = rsp.url
        saveLocal(store)
        toast('Comment posted.')
        if (ch.view === 'day' && ch.day === d) paintComment(d)
        return
      }
      btn.disabled = false
      btn.textContent = 'Post comment'
      const note = $('#dv-comment-note')
      if (note) { note.classList.add('is-error'); note.textContent = (rsp && rsp.error && rsp.error !== 'server error' ? rsp.error + ' ' : "Reddit didn't take the comment. ") + 'You can try again, or use Share to copy your result.' }
    }
  }
}

/* ---------- Archive ---------- */
function renderArchive() {
  const order = DAYS.map((_, i) => i).filter(i => i <= TODAY).reverse()
  const tomorrow = TODAY + 1 < DAYS.length && !isLastDay() ? TODAY + 1 : -1
  const dateCell = d => `<span class="ch-arch-date"><b>${dayDate(d).getUTCDate()}</b><small>${dayDate(d).toLocaleDateString('en-GB', {month: 'short', timeZone: 'UTC'})}</small></span>`
  stage.innerHTML = `
      <section class="v3-panel ch-archive">
        <div class="v3-kicker"><span>Chorus archive</span><span>${order.length} ${order.length === 1 ? 'day' : 'days'} · ${order.length * 3} threads</span></div>
        <h2 class="ch-arch-h">Every day so far</h2>
        <div class="ch-arch-list">
          ${tomorrow >= 0 ? `<div class="ch-arch-day locked" aria-disabled="true">
              ${dateCell(tomorrow)}
              <span class="ch-arch-main">
                <span class="v3-kicker">Chorus #${tomorrow + 1} · Tomorrow</span>
                <span class="ch-arch-cats">${DAYS[tomorrow].map(id => esc(cat(id))).join(' · ')}</span>
              </span>
              <span class="ch-arch-state">🔒 Opens in ${fmtWait(msToNextDay())}</span>
            </div>` : ''}
          ${order.map(d => {
            const done = dayDone(d), started = DAYS[d].some(res)
            return `<button type="button" class="ch-arch-day ${d === TODAY ? 'today' : ''}" data-day="${d}">
              ${dateCell(d)}
              <span class="ch-arch-main">
                <span class="v3-kicker">Chorus #${d + 1} · ${dayLabel(d)}</span>
                <span class="ch-arch-cats">${DAYS[d].map(id => esc(cat(id))).join(' · ')}</span>
                ${started ? dayPips(d) : ''}
              </span>
              <span class="ch-arch-state ${done ? 'done' : ''}">${done ? `${dayUp(d)} upvotes${dayBonus(d) ? ` · 🥚 +${dayBonus(d)}` : ''}` : started ? 'Continue →' : 'Play →'}</span>
            </button>`
          }).join('')}
        </div>
        <p class="dv-note">A new day opens at midnight UTC. Only days played on their own date count towards your streak.</p>
        <div class="v3-btn-row"><button type="button" class="v3-cta ghost auto" id="ch-home">← Chorus home</button></div>
      </section>`
  stage.querySelectorAll('[data-day]').forEach(b => b.onclick = () => playDay(Number(b.dataset.day)))
  $('#ch-home').onclick = () => go('cover')
}

/* ---------- How to play ---------- */
function howHtml() {
  // The sample board never spoils a thread: answers show only if the player has finished it.
  const playedId = DAYS.slice(0, TODAY + 1).flat().reverse().find(id => res(id) && byId[id])
  const t = byId[playedId || DAYS[TODAY][0]]
  if (!t) return ''

  const open = Boolean(playedId)
  const rows = t.board.slice(0, 5)
  const steps = [
    ['Read the question', `It was asked on Reddit, and thousands answered. You get ${SECONDS} seconds.`],
    ['Name a top-8 answer', "Wrong guesses don't cost anything. Keep guessing until you get one right. Spelling doesn't have to be perfect."],
    ['Score upvotes', `#1 scores 100, then 90, 80, 60, 50, 40, 30 and 20 down to #8. Any other answer from the thread is a deep cut worth ${DEEP_PTS}. Run out of time and you score 0.`],
  ]
  return `<section class="hw in-modal" aria-label="How Chorus works">
      <div class="hw-text">
        <p class="v3-kicker">Chorus · how it works</p>
        <p class="hw-intro hw-strong">Someone asked Reddit a question. The board is the most upvoted answers from that thread.</p>
        <ol class="hw-steps chorus">${steps.map(([b, s]) => `<li><div><b>${b}</b><span>${s}</span></div></li>`).join('')}</ol>
        <ul class="hw-notes">
          <li>${DAYS[TODAY].length} new threads every day at midnight UTC. Missed a day? It's in the Archive.</li>
          <li>💡 Stuck? Each thread has one free hint that points to the #1 answer. Using it shows on your share card.</li>
          <li>🥚 Some threads hide an Easter egg: a joke answer Reddit upvoted 500+ times. Find it for +${EGG_PTS} bonus upvotes. The thread carries on, so keep guessing.</li>
          <li>🔥 Finish all three threads on the day to build a streak.</li>
        </ul>
      </div>
      <figure class="hw-sample hw-anim in">
        <div class="hw-top"><span class="v3-kicker">${esc(t.category)}</span>
          <a class="v3-kicker" href="${t.thread_url}">r/${esc(t.subreddit)} · ${fmtUp(t.num_comments)} comments ↗</a></div>
        <div class="hw-body">
          <p class="hw-q">${esc(t.prompt)}</p>
          <ol class="hw-board">${rows.map((a, i) => `<li data-w="${a.up}"><i class="fill"></i><span class="rk">0${i + 1}</span><span class="ans">${open ? esc(a.label) : 'Hidden'}</span><span class="pts">${a.up}</span></li>`).join('')}</ol>
        </div>
      </figure>
    </section>`
}

function openRules() {
  const dlg = $('#rules-dlg')
  $('#rules-body').innerHTML = howHtml()
  dlg.querySelectorAll('.hw-board li[data-w]').forEach(li => li.style.setProperty('--w', li.dataset.w))
  dlg.showModal()
}

/* ---------- wiring ---------- */
$('#rules-btn').onclick = openRules
$('#rules-close').onclick = () => $('#rules-dlg').close()
$('#rules-dlg').onclick = e => { if (e.target === $('#rules-dlg')) $('#rules-dlg').close() }
$('#home-btn').onclick = () => go('cover')

// Thread and comment links open through Reddit, not inside the game's frame.
document.addEventListener('click', e => {
  const a = e.target instanceof Element ? e.target.closest('a[href]') : null
  if (!a) return
  const href = a.getAttribute('href')
  if (!/^https?:\/\//.test(href)) return
  e.preventDefault()
  openLink(href)
})

// First paint from the browser's copy, then the player's saved results from the server.
if (dayDone(TODAY)) ch.view = 'day'
void show()
void loadDay(TODAY).catch(() => {})

api('GET', Endpoint.Init).then(async rsp => {
  session.ready = true
  if (!rsp || rsp.error) { if (ch.view === 'day') paintCommunity(ch.day); return }
  session.loggedIn = rsp.loggedIn
  session.username = rsp.username
  const idle = ch.view === 'cover' || ch.view === 'day' || ch.view === 'archive'
  const dayMoved = rsp.today !== TODAY
  if (inDevvit || !location.search.includes('today=')) TODAY = rsp.today
  statsByDay[TODAY] = rsp.stats
  const unsent = mergeServer(store, rsp)
  if (idle) {
    const emptied = ch.view === 'day' && !DAYS[ch.day].some(res) // results were cleared on the server
    if (dayMoved || emptied || ch.view === 'cover') { ch.day = TODAY; ch.view = dayDone(TODAY) ? 'day' : 'cover' }
    await show()
  } else syncChrome()
  for (const id of unsent) await pushResult(id) // results played logged out, now saved to the account
})
