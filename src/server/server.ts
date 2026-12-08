import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit, redis} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  type CommentReq,
  type CommentRsp,
  type DayStats,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  type InitRsp,
  type PlayerState,
  type ResultReq,
  type ResultRsp,
  type StatsRsp,
  type ThreadResult,
} from '../shared/api.ts'
import {
  bestStreakOf,
  DAYS,
  EGG_PTS,
  squareFor,
  streakOf,
  todayIndex,
  upFor,
} from '../shared/schedule.ts'

type AnyRsp =
  | InitRsp
  | ResultRsp
  | StatsRsp
  | CommentRsp
  | UiResponse
  | TriggerResponse
  | ErrorRsp

const POST_TITLE =
  "Chorus: guess Reddit's most upvoted answers. Three new threads every day"
const POST_FALLBACK =
  "Chorus is a daily game. Each day brings three questions that were asked on Reddit, and you have 25 seconds to name one of the most upvoted answers to each. Open this post in the Reddit app or on new Reddit to play."
const PIN_TEXT =
  "Finished today's Chorus? Post your result as a reply here. Squares and scores only, please: no answers, so nobody gets spoiled."

/** Redis keys. Data is per subreddit install. */
const key = {
  user: (userId: string): string => `chorus:v1:user:${userId}`,
  day: (d: number): string => `chorus:v1:day:${d}`,
  board: (d: number): string => `chorus:v1:lb:${d}`,
  pin: (postId: string): string => `chorus:v1:pin:${postId}`,
  firstPost: 'chorus:v1:first-post',
}

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    console.error(`server error; ${err instanceof Error ? err.stack : err}`)
    writeJson<ErrorRsp>(500, {error: 'server error', status: 500}, rspMsg)
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const url = new URL(reqMsg.url ?? '/', 'http://localhost')
  const endpoint = url.pathname.slice(1) as Endpoint
  const method = EndpointMethod[endpoint]

  let rsp: AnyRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.Init:
        rsp = await routeInit()
        break
      case Endpoint.Result:
        rsp = await routeResult(await readJson<ResultReq>(reqMsg))
        break
      case Endpoint.Stats:
        rsp = await routeStats(Number(url.searchParams.get('day')))
        break
      case Endpoint.Comment:
        rsp = await routeComment(await readJson<CommentReq>(reqMsg))
        break
      case Endpoint.OnMenuNewPost:
        rsp = await routeMenuNewPost()
        break
      case Endpoint.OnMenuReset:
        rsp = await routeMenuReset()
        break
      case Endpoint.OnAppInstall:
        rsp = await routeAppInstall()
        break
      default:
        endpoint satisfies never
        rsp = {error: 'not found', status: 404}
        break
    }
  }

  writeJson<PartialJsonValue>('status' in rsp ? rsp.status : 200, rsp, rspMsg)
}

/* ---------- player state ---------- */

function emptyState(): PlayerState {
  return {results: {}, done: {}, commented: {}}
}

async function loadState(userId: string): Promise<PlayerState> {
  const raw = await redis.get(key.user(userId))
  if (!raw) return emptyState()
  try {
    return {...emptyState(), ...(JSON.parse(raw) as Partial<PlayerState>)}
  } catch {
    return emptyState()
  }
}

/** Player data is dropped 30 days after the player last finished a thread. */
const KEEP_SECONDS = 60 * 60 * 24 * 30

async function saveState(userId: string, state: PlayerState): Promise<void> {
  await redis.set(key.user(userId), JSON.stringify(state))
  await redis.expire(key.user(userId), KEEP_SECONDS)
}

async function currentUsername(): Promise<string | null> {
  if (!context.userId) return null
  if (context.username) return context.username
  try {
    return (await reddit.getCurrentUsername()) ?? null
  } catch {
    return null
  }
}

function dayOf(threadId: string): number {
  return DAYS.findIndex(ids => ids.includes(threadId))
}

function dayTotals(
  state: PlayerState,
  d: number,
): {up: number; bonus: number; hints: number; complete: boolean} {
  let up = 0
  let bonus = 0
  let hints = 0
  let complete = true
  for (const id of DAYS[d] ?? []) {
    const r = state.results[id]
    if (!r) {
      complete = false
      continue
    }
    up += r.up
    bonus += r.bonus
    if (r.hint) hints++
  }
  return {up, bonus, hints, complete}
}

/* ---------- day stats ---------- */

async function dayStats(d: number, username: string | null): Promise<DayStats> {
  const [counts, top, card, rank] = await Promise.all([
    redis.hGetAll(key.day(d)),
    redis.zRange(key.board(d), 0, 4, {by: 'rank', reverse: true}),
    redis.zCard(key.board(d)),
    username ? redis.zRank(key.board(d), username) : undefined,
  ])
  const players = Number(counts?.players ?? 0)
  const total = Number(counts?.total ?? 0)
  return {
    players,
    average: players ? Math.round(total / players) : 0,
    top: top.map(m => ({name: m.member, score: m.score})),
    rank: rank === undefined ? null : card - rank,
  }
}

/* ---------- routes ---------- */

async function routeInit(): Promise<InitRsp> {
  const today = todayIndex()
  const userId = context.userId
  const [state, username] = await Promise.all([
    userId ? loadState(userId) : emptyState(),
    currentUsername(),
  ])
  return {
    loggedIn: Boolean(userId),
    username,
    today,
    now: Date.now(),
    state,
    streak: streakOf(state.done, today),
    best: bestStreakOf(state.done),
    stats: await dayStats(today, username),
  }
}

/** Keep only what the game stores, and work the score out again from the rank. */
function cleanResult(r: ThreadResult): ThreadResult {
  const num = (v: unknown, lo: number, hi: number): number =>
    Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo))
  const ci = Math.trunc(num(r.ci, -1, 500))
  const egg = typeof r.egg === 'string' && r.egg ? r.egg.slice(0, 80) : null
  return {
    ci,
    guess: String(r.guess ?? '').slice(0, 60),
    up: upFor(ci),
    misses: Math.trunc(num(r.misses, 0, 999)),
    egg,
    bonus: egg ? EGG_PTS : 0,
    hint: Boolean(r.hint),
    left: num(r.left, 0, 25),
    used: num(r.used, 0, 25),
    at: new Date().toISOString(),
  }
}

async function routeResult(req: ResultReq): Promise<ResultRsp | ErrorRsp> {
  const today = todayIndex()
  const d = dayOf(String(req?.id))
  if (d < 0 || d > today || !req.r)
    return {error: 'unknown or locked thread', status: 400}

  const userId = context.userId
  if (!userId) {
    // Logged-out players keep their results in the browser.
    return {
      ok: true,
      saved: false,
      state: emptyState(),
      streak: 0,
      best: 0,
      stats: null,
    }
  }

  const username = await currentUsername()
  const state = await loadState(userId)
  let saved = false
  if (!state.results[req.id]) {
    state.results[req.id] = cleanResult(req.r)
    saved = true
    const totals = dayTotals(state, d)
    if (totals.complete && !state.done[d]) {
      state.done[d] = new Date().toISOString().slice(0, 10)
      await Promise.all([
        redis.hIncrBy(key.day(d), 'players', 1),
        redis.hIncrBy(key.day(d), 'total', totals.up),
        username
          ? redis.zAdd(key.board(d), {
              member: username,
              score: totals.up + totals.bonus,
            })
          : undefined,
      ])
      await Promise.all([
        redis.expire(key.day(d), KEEP_SECONDS),
        redis.expire(key.board(d), KEEP_SECONDS),
      ])
    }
    await saveState(userId, state)
  }

  return {
    ok: true,
    saved,
    state,
    streak: streakOf(state.done, today),
    best: bestStreakOf(state.done),
    stats: state.done[d] ? await dayStats(d, username) : null,
  }
}

async function routeStats(d: number): Promise<StatsRsp | ErrorRsp> {
  if (!Number.isInteger(d) || d < 0 || d > todayIndex())
    return {error: 'unknown or locked day', status: 400}
  return {day: d, stats: await dayStats(d, await currentUsername())}
}

/** The result as a comment: squares and score, never the answers. */
function resultText(state: PlayerState, d: number): string {
  const totals = dayTotals(state, d)
  const squares = (DAYS[d] ?? [])
    .map(id => squareFor(state.results[id]?.ci))
    .join('')
  const extra = [
    totals.bonus ? `🥚 +${totals.bonus} bonus` : '',
    totals.hints ? `💡 ${totals.hints} ${totals.hints === 1 ? 'hint' : 'hints'}` : '',
  ].filter(Boolean)
  return [
    `Chorus #${d + 1} ${squares}`,
    `${totals.up}/${(DAYS[d] ?? []).length * 100} upvotes`,
    ...extra,
  ].join(' · ')
}

async function ensurePin(postId: `t3_${string}`): Promise<`t1_${string}`> {
  const have = await redis.get(key.pin(postId))
  if (have) return have as `t1_${string}`
  const pin = await reddit.submitComment({
    id: postId,
    text: PIN_TEXT,
    runAs: 'APP',
  })
  await redis.set(key.pin(postId), pin.id)
  try {
    await pin.distinguish(true)
  } catch (err) {
    console.error(`could not sticky the results comment; ${err}`)
  }
  return pin.id
}

async function routeComment(req: CommentReq): Promise<CommentRsp | ErrorRsp> {
  const userId = context.userId
  const postId = context.postId
  if (!userId) return {error: 'Log in to Reddit to comment.', status: 401}
  if (!postId) return {error: 'No post to comment on.', status: 400}

  const d = Number(req?.day)
  const state = await loadState(userId)
  if (!Number.isInteger(d) || !state.done[d])
    return {error: 'Finish the day before posting your result.', status: 400}
  const already = state.commented[d]
  if (already) return {ok: true, url: already}

  const username = await currentUsername()
  const message = String(req.message ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300)
  const result = resultText(state, d)
  // With the player's own words it is a comment on the post; a bare score
  // goes under the pinned results comment so it stays out of the discussion.
  const text = message ? `${message}\n\n${result}` : result
  const parent = message ? postId : await ensurePin(postId)

  const comment = await reddit.submitComment({id: parent, text, runAs: 'USER'})
  // Until the app is approved, Reddit posts on behalf of players from the app
  // account. Say whose result it is when that happens.
  if (username && comment.authorName !== username) {
    try {
      await comment.edit({text: `u/${username}: ${text}`})
    } catch (err) {
      console.error(`could not credit the comment; ${err}`)
    }
  }

  const url = comment.url || `https://www.reddit.com${comment.permalink}`
  state.commented[d] = url
  await saveState(userId, state)
  return {ok: true, url}
}

async function createPost(): Promise<{id: string; url: string}> {
  const post = await reddit.submitCustomPost({
    title: POST_TITLE,
    entry: 'default',
    textFallback: {text: POST_FALLBACK},
  })
  try {
    await ensurePin(post.id)
  } catch (err) {
    console.error(`could not add the results comment; ${err}`)
  }
  return {id: post.id, url: post.url}
}

async function routeMenuNewPost(): Promise<UiResponse> {
  const post = await createPost()
  return {
    showToast: {text: 'Chorus post created.', appearance: 'success'},
    navigateTo: post.url,
  }
}

/**
 * Moderators only: clear your own results so you can play the days again
 * (for testing and demos). Takes your scores out of the day's numbers too.
 */
async function routeMenuReset(): Promise<UiResponse> {
  const userId = context.userId
  if (!userId) return {showToast: {text: 'Log in to Reddit first.'}}
  const username = await currentUsername()
  const state = await loadState(userId)
  for (const d of Object.keys(state.done).map(Number)) {
    const totals = dayTotals(state, d)
    await Promise.all([
      redis.hIncrBy(key.day(d), 'players', -1),
      redis.hIncrBy(key.day(d), 'total', -totals.up),
      username ? redis.zRem(key.board(d), [username]) : undefined,
    ])
  }
  await saveState(userId, {...emptyState(), epoch: Date.now()})
  return {
    showToast: {
      text: 'Your Chorus results are cleared. Reload the post to play again.',
      appearance: 'success',
    },
  }
}

async function routeAppInstall(): Promise<TriggerResponse> {
  // One post on first install, so the subreddit has the game straight away.
  if (await redis.get(key.firstPost)) return {}
  const post = await createPost()
  await redis.set(key.firstPost, post.id)
  return {}
}

/* ---------- http helpers ---------- */

async function readJson<T>(reqMsg: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  reqMsg.on('data', chunk => chunks.push(chunk))
  await once(reqMsg, 'end')
  return JSON.parse(`${Buffer.concat(chunks)}`)
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  const len = Buffer.byteLength(body)
  rsp.writeHead(status, {
    'Content-Length': len,
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}
