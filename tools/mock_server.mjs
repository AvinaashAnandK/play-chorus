// Local QA only: serves public/ and fakes the server endpoints in memory, so the web view
// can be played in a normal browser without Reddit. The real endpoints are in src/server/.
//   npm run build && node tools/mock_server.mjs [port]      MOCK_USER=name (default "tester"; empty = logged out)
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../public')
const days = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../src/shared/days.json'), 'utf8'))
const port = Number(process.argv[2] || 8791)
const user = process.env.MOCK_USER ?? 'tester'
const EPOCH = Date.UTC(2026, 11, 7)
const today = () => Number(process.env.MOCK_TODAY ?? Math.max(0, Math.min(days.length - 1, Math.floor((Date.now() - EPOCH) / 864e5))))
const iso = d => new Date(EPOCH + d * 864e5).toISOString().slice(0, 10)
const state = {results: {}, done: {}, commented: {}}
const dayStats = {}
const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json'}

const streak = () => { let d = state.done[today()] === iso(today()) ? today() : today() - 1, n = 0; while (d >= 0 && state.done[d] === iso(d)) { n++; d-- } return n }
const stats = d => dayStats[d] ?? {players: 0, average: 0, top: [], rank: null}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const json = (code, body) => { res.writeHead(code, {'Content-Type': 'application/json'}); res.end(JSON.stringify(body)) }
  const body = async () => { let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}') }
  if (url.pathname === '/api/init') return json(200, {loggedIn: Boolean(user), username: user || null, today: today(), now: Date.now(), state: user ? state : {results: {}, done: {}, commented: {}}, streak: streak(), best: streak(), stats: stats(today())})
  if (url.pathname === '/api/result') {
    const {id, r} = await body()
    const d = days.findIndex(ids => ids.includes(id))
    if (d < 0 || d > today()) return json(400, {error: 'unknown or locked thread', status: 400})
    if (!user) return json(200, {ok: true, saved: false, state: {results: {}, done: {}, commented: {}}, streak: 0, best: 0, stats: null})
    state.results[id] ??= r
    if (days[d].every(i => state.results[i]) && !state.done[d]) {
      state.done[d] = new Date().toISOString().slice(0, 10)
      const up = days[d].reduce((n, i) => n + state.results[i].up, 0), bonus = days[d].reduce((n, i) => n + state.results[i].bonus, 0)
      dayStats[d] = {players: 3, average: Math.round((up + 190 + 240) / 3), top: [{name: 'someone_else', score: 240}, {name: user, score: up + bonus}, {name: 'third_player', score: 190}].sort((a, b) => b.score - a.score), rank: up + bonus > 240 ? 1 : up + bonus > 190 ? 2 : 3}
    }
    return json(200, {ok: true, saved: true, state, streak: streak(), best: streak(), stats: state.done[d] ? stats(d) : null})
  }
  if (url.pathname === '/api/reset') { state.results = {}; state.done = {}; state.commented = {}; for (const k in dayStats) delete dayStats[k]; return json(200, {ok: true}) }
  if (url.pathname === '/api/stats') return json(200, {day: Number(url.searchParams.get('day')), stats: stats(Number(url.searchParams.get('day')))})
  if (url.pathname === '/api/comment') {
    const {day} = await body()
    if (!user) return json(401, {error: 'Log in to Reddit to comment.', status: 401})
    state.commented[day] = 'https://www.reddit.com/r/PlayChorus/comments/mock/'
    return json(200, {ok: true, url: state.commented[day]})
  }
  const file = path.join(root, url.pathname === '/' ? 'splash.html' : url.pathname)
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found') }
  res.writeHead(200, {'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store'})
  fs.createReadStream(file).pipe(res)
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/ (user: ${user || 'logged out'})`))
