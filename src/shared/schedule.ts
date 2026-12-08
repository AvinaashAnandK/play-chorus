/** Chorus's daily schedule. One date for every player: the UTC calendar day. */
import days from './days.json'

/** Thread ids per day, oldest first. Chorus #1 is DAYS[0]. */
export const DAYS: readonly (readonly string[])[] = days

/** Chorus #1 opens on 7 December 2026, 00:00 UTC. A new day opens every 24 hours. */
export const EPOCH_UTC: number = Date.UTC(2026, 11, 7)
export const DAY_MS = 86_400_000

/** Score by board rank (#1 to #8); any other answer from the thread is a deep cut. */
export const RANK_PTS: readonly number[] = [100, 90, 80, 60, 50, 40, 30, 20]
export const DEEP_PTS = 10
export const EGG_PTS = 20
export const BOARD = 8

/** Index of the day that is "today" at `now`, held at the first and last day. */
export function todayIndex(now: number = Date.now()): number {
  const d = Math.floor((now - EPOCH_UTC) / DAY_MS)
  return Math.max(0, Math.min(DAYS.length - 1, d))
}

/** True once the schedule has run out and no newer day will open. */
export function isLastDay(now: number = Date.now()): boolean {
  return Math.floor((now - EPOCH_UTC) / DAY_MS) >= DAYS.length - 1
}

/** UTC date of day `d` as YYYY-MM-DD. */
export function dayIso(d: number): string {
  return new Date(EPOCH_UTC + d * DAY_MS).toISOString().slice(0, 10)
}

/** Milliseconds until the next day opens. */
export function msToNextDay(now: number = Date.now()): number {
  return DAY_MS - ((((now - EPOCH_UTC) % DAY_MS) + DAY_MS) % DAY_MS)
}

/**
 * Streak: days in a row finished on their own date, ending today, or ending
 * yesterday when today isn't finished yet. `done` maps day index to the UTC
 * date (YYYY-MM-DD) the player finished that day's last thread.
 */
export function streakOf(
  done: Readonly<Record<string, string>>,
  today: number,
): number {
  const onTime = (d: number): boolean => done[d] === dayIso(d)
  let d = onTime(today) ? today : today - 1
  let n = 0
  while (d >= 0 && onTime(d)) {
    n++
    d--
  }
  return n
}

/** Longest run of days finished on their own date. */
export function bestStreakOf(done: Readonly<Record<string, string>>): number {
  let best = 0
  let run = 0
  for (let d = 0; d < DAYS.length; d++) {
    run = done[d] === dayIso(d) ? run + 1 : 0
    if (run > best) best = run
  }
  return best
}

/** Upvotes scored for landing on answer index `ci` (-1 = out of time). */
export function upFor(ci: number): number {
  if (ci < 0) return 0
  return ci < BOARD ? (RANK_PTS[ci] ?? 0) : DEEP_PTS
}

/** One square per thread, as on the share card. */
export function squareFor(ci: number | undefined): string {
  if (ci === undefined) return '⬜'
  if (ci === 0) return '🟨'
  if (ci > 0 && ci < 5) return '🟪'
  if (ci >= 5 && ci < BOARD) return '🟩'
  if (ci >= BOARD) return '🟦'
  return '⬛'
}
