/** Request and response shapes shared by the web view and the server. */

/** One finished thread, as stored for a player. */
export type ThreadResult = {
  /** Index of the answer matched: 0 to 7 on the board, 8+ a deep cut, -1 out of time. */
  ci: number
  guess: string
  up: number
  misses: number
  egg: string | null
  bonus: number
  hint: boolean
  left: number
  used: number
  at: string
}

/** Everything saved for one player. */
export type PlayerState = {
  /** Thread id to result. */
  results: Record<string, ThreadResult>
  /** Day index to the UTC date (YYYY-MM-DD) the day's last thread was finished. */
  done: Record<string, string>
  /** Day index to the link of the result comment the player posted. */
  commented: Record<string, string>
  /** Set when a moderator clears their own results; tells the browser to drop its copy too. */
  epoch?: number
}

/** What everyone who finished a day scored. */
export type DayStats = {
  players: number
  /** Average day total out of 300, bonus not included. */
  average: number
  /** Best totals of the day, bonus included. */
  top: {name: string; score: number}[]
  /** The player's place in the day's ranking, 1 = first. */
  rank: number | null
}

export type InitRsp = {
  loggedIn: boolean
  username: string | null
  /** Day index that is open today, from the server's clock (UTC). */
  today: number
  now: number
  state: PlayerState
  streak: number
  best: number
  stats: DayStats
}

export type ResultReq = {id: string; r: ThreadResult}
export type ResultRsp = {
  ok: true
  saved: boolean
  state: PlayerState
  streak: number
  best: number
  stats: DayStats | null
}

export type StatsRsp = {day: number; stats: DayStats}

export type CommentReq = {day: number; message?: string}
export type CommentRsp = {ok: true; url: string}

export type ErrorRsp = {error: string; status: number}

export const Endpoint = {
  Init: 'api/init',
  Result: 'api/result',
  Stats: 'api/stats',
  Comment: 'api/comment',
  OnAppInstall: 'internal/on/app/install',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnMenuReset: 'internal/on/menu/reset-me',
} as const
export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]

export const EndpointMethod = {
  [Endpoint.Init]: 'GET',
  [Endpoint.Result]: 'POST',
  [Endpoint.Stats]: 'GET',
  [Endpoint.Comment]: 'POST',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnMenuReset]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
