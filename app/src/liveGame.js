/*
 * Live scoring engine for Water Ball.
 *
 * Pure, storage-free state machine. Feed it a stream of point / deduct events
 * (from the ESP32 buttons over Bluetooth or the on-screen buttons) and it
 * produces a game in the exact same shape as a manually entered one
 * (see store.js `addGame`), so Event/Stats pages need no changes.
 *
 * Rules (from Game Rules.md):
 *  - A match is first to 11, win by 2.
 *  - Reaching 11 while the opponent is on 10 (delta 1) doesn't win it: the
 *    match goes to an overtime mini-match, first to 3, win by 2. The base score
 *    is frozen at 11-10 and the overtime is recorded separately, matching the
 *    { scoreA, scoreB, overtime } shape used elsewhere.
 *  - A game is best of 5 legs (match wins): first to 3 legs wins.
 *  - At 2-2 the decider is a special "final leg" (first to 3, win by 2) stored
 *    in game.finalLeg rather than as a regular match.
 *
 * Phases:
 *  'match'     points are being played in match N
 *  'matchOver' a leg just ended; scoring is frozen and the final score stays
 *              up so the players see it. confirmNext() starts the next leg.
 *  'finalLeg'  the 2-2 decider is being played
 *  'done'      the game has a winner
 *
 * The engine state is plain JSON (no classes/functions) so it can be persisted
 * to localStorage as-is and survive reloads mid-game.
 */

export const POINTS_TO_WIN = 11
export const OT_POINTS_TO_WIN = 3
export const LEGS_TO_WIN = 3

const winsBy2 = (x, y, target) => x >= target && x - y >= 2

export function createLiveGame() {
  return {
    legsA: 0,
    legsB: 0,
    matches: [], // finalized matches: { scoreA, scoreB, overtime: {scoreA,scoreB}|null }
    finalLeg: null, // { scoreA, scoreB } once the 2-2 decider is over
    phase: 'match', // 'match' | 'matchOver' | 'finalLeg' | 'done'
    winner: null, // 'A' | 'B' | null (game winner)
    lastLegWinner: null, // who took the leg that just ended (shown in matchOver)
    // live counters for the current match (or the final leg). During
    // 'matchOver' these still hold the finished match's score:
    a: 0,
    b: 0,
    ot: false, // currently inside the overtime mini-match
    otA: 0,
    otB: 0
  }
}

/* current points to show on screen / send to the boards */
export function activeScore(g) {
  if (g.ot && g.phase !== 'finalLeg') return [g.otA, g.otB]
  return [g.a, g.b]
}

export function currentMatchNumber(g) {
  if (g.phase === 'finalLeg') return null
  if (g.phase === 'matchOver' || g.phase === 'done') return g.matches.length
  return g.matches.length + 1
}

export function isDone(g) {
  return g.phase === 'done'
}

/* status byte sent to the boards alongside the score (see ble.js) */
export const STATUS_PLAYING = 0
export const STATUS_OVERTIME = 1
export const STATUS_MATCH_OVER = 2
export const STATUS_GAME_OVER = 3
export const STATUS_FINAL_LEG = 4

export function bleStatus(g) {
  if (g.phase === 'done') return STATUS_GAME_OVER
  if (g.phase === 'matchOver') return STATUS_MATCH_OVER
  if (g.phase === 'finalLeg') return STATUS_FINAL_LEG
  if (g.ot) return STATUS_OVERTIME
  return STATUS_PLAYING
}

/* a leg just finished: record it, advance legs, freeze for the interstitial */
function recordMatch(g, match, winner) {
  const next = {
    ...g,
    matches: [...g.matches, match],
    legsA: g.legsA + (winner === 'A' ? 1 : 0),
    legsB: g.legsB + (winner === 'B' ? 1 : 0),
    lastLegWinner: winner
  }
  if (next.legsA >= LEGS_TO_WIN || next.legsB >= LEGS_TO_WIN) {
    next.phase = 'done'
    next.winner = next.legsA > next.legsB ? 'A' : 'B'
  } else {
    // freeze with the final score on display until confirmNext()
    next.phase = 'matchOver'
  }
  return next
}

/* leave the matchOver interstitial and start the next leg */
export function confirmNext(g) {
  if (g.phase !== 'matchOver') return g
  return {
    ...g,
    phase: g.legsA === 2 && g.legsB === 2 ? 'finalLeg' : 'match',
    lastLegWinner: null,
    a: 0,
    b: 0,
    ot: false,
    otA: 0,
    otB: 0
  }
}

export function applyPoint(g, side) {
  if (g.phase === 'done' || g.phase === 'matchOver') return g
  const next = { ...g }
  const key = side === 'A' ? 'a' : 'b'

  if (g.phase === 'finalLeg') {
    next[key] = g[key] + 1
    if (winsBy2(next.a, next.b, OT_POINTS_TO_WIN) || winsBy2(next.b, next.a, OT_POINTS_TO_WIN)) {
      next.phase = 'done'
      next.winner = next.a > next.b ? 'A' : 'B'
      next.finalLeg = { scoreA: next.a, scoreB: next.b }
    }
    return next
  }

  // regular match
  if (g.ot) {
    const otKey = side === 'A' ? 'otA' : 'otB'
    next[otKey] = g[otKey] + 1
    if (winsBy2(next.otA, next.otB, OT_POINTS_TO_WIN) || winsBy2(next.otB, next.otA, OT_POINTS_TO_WIN)) {
      const winner = next.otA > next.otB ? 'A' : 'B'
      return recordMatch(next, {
        scoreA: next.a,
        scoreB: next.b,
        overtime: { scoreA: next.otA, scoreB: next.otB }
      }, winner)
    }
    return next
  }

  next[key] = g[key] + 1
  const reached = next.a >= POINTS_TO_WIN || next.b >= POINTS_TO_WIN
  if (reached) {
    if (Math.abs(next.a - next.b) >= 2) {
      const winner = next.a > next.b ? 'A' : 'B'
      return recordMatch(next, { scoreA: next.a, scoreB: next.b, overtime: null }, winner)
    }
    // 11-10: enter the overtime mini-match, base frozen
    next.ot = true
    next.otA = 0
    next.otB = 0
  }
  return next
}

/* long press: take a point back from the active counter (a correction) */
export function applyDeduct(g, side) {
  if (g.phase === 'done' || g.phase === 'matchOver') return g
  const next = { ...g }

  if (g.phase === 'finalLeg') {
    const key = side === 'A' ? 'a' : 'b'
    next[key] = Math.max(0, g[key] - 1)
    return next
  }

  if (g.ot) {
    if (g.otA === 0 && g.otB === 0) {
      // dropped into OT by mistake — back out and take the base point back
      next.ot = false
      const key = side === 'A' ? 'a' : 'b'
      next[key] = Math.max(0, g[key] - 1)
      return next
    }
    const otKey = side === 'A' ? 'otA' : 'otB'
    next[otKey] = Math.max(0, g[otKey] - 1)
    return next
  }

  const key = side === 'A' ? 'a' : 'b'
  next[key] = Math.max(0, g[key] - 1)
  return next
}

/*
 * Adopt absolute point counts coming from the boards (the ESP is the source of
 * truth on reconnect — it kept counting while the phone was away). Sets the
 * currently-active counters for both sides and re-evaluates the rule
 * transitions, so a match that finished during the disconnect lands correctly.
 * Only meaningful in a live phase; a settled phase (matchOver/done) is left
 * alone so we never resurrect a decided leg.
 */
export function adoptActiveScores(g, aPoints, bPoints) {
  if (g.phase === 'done' || g.phase === 'matchOver') return g
  const a = Math.max(0, Math.round(aPoints || 0))
  const b = Math.max(0, Math.round(bPoints || 0))
  const next = { ...g }

  if (g.phase === 'finalLeg') {
    next.a = a
    next.b = b
    if (winsBy2(a, b, OT_POINTS_TO_WIN) || winsBy2(b, a, OT_POINTS_TO_WIN)) {
      next.phase = 'done'
      next.winner = a > b ? 'A' : 'B'
      next.finalLeg = { scoreA: a, scoreB: b }
    }
    return next
  }

  // regular match
  if (g.ot) {
    next.otA = a
    next.otB = b
    if (winsBy2(a, b, OT_POINTS_TO_WIN) || winsBy2(b, a, OT_POINTS_TO_WIN)) {
      const winner = a > b ? 'A' : 'B'
      return recordMatch(next, {
        scoreA: next.a, scoreB: next.b, overtime: { scoreA: a, scoreB: b }
      }, winner)
    }
    return next
  }

  next.a = a
  next.b = b
  const hi = Math.max(a, b)
  const lo = Math.min(a, b)
  if (hi >= POINTS_TO_WIN && hi - lo >= 2) {
    const winner = a > b ? 'A' : 'B'
    return recordMatch(next, { scoreA: a, scoreB: b, overtime: null }, winner)
  }
  if (hi >= POINTS_TO_WIN && hi - lo === 1) {
    next.ot = true
    next.otA = 0
    next.otB = 0
  }
  return next
}

/* the finalized parts, ready to merge into store.addGame */
export function toSavedGame(g) {
  return { matches: g.matches, finalLeg: g.finalLeg }
}
