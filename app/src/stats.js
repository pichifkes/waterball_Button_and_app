/* Derived stats from raw state. Pure functions, no storage access. */

export function matchWinner(m) {
  if (m.overtime) return m.overtime.scoreA > m.overtime.scoreB ? 'A' : 'B'
  if (m.scoreA === m.scoreB) return null
  return m.scoreA > m.scoreB ? 'A' : 'B'
}

export function gameSummary(game) {
  let winsA = 0
  let winsB = 0
  for (const m of game.matches) {
    const w = matchWinner(m)
    if (w === 'A') winsA++
    else if (w === 'B') winsB++
  }
  let winner = null
  if (game.finalLeg) {
    winner = game.finalLeg.scoreA > game.finalLeg.scoreB ? 'A' : 'B'
  } else if (winsA !== winsB) {
    winner = winsA > winsB ? 'A' : 'B'
  }
  const hadOvertime = game.matches.some((m) => m.overtime) || !!game.finalLeg
  return { winsA, winsB, winner, hadOvertime }
}

export function teamRecord(teamId, games) {
  let matchesWon = 0
  let gamesWon = 0
  let gamesPlayed = 0
  for (const g of games) {
    const side = g.teamAId === teamId ? 'A' : g.teamBId === teamId ? 'B' : null
    if (!side) continue
    gamesPlayed++
    const sum = gameSummary(g)
    matchesWon += side === 'A' ? sum.winsA : sum.winsB
    if (sum.winner === side) gamesWon++
  }
  return { matchesWon, gamesWon, gamesPlayed }
}

/**
 * Per-player aggregate stats.
 * Returns map: playerId -> {
 *   gamesPlayed, gamesWon, matchesPlayed, matchesWon, mvps,
 *   lastPlayed (ISO|null), winPct, teammates: { pid: { games, wins } }
 * }
 */
export function playerStats(state, { from = null, to = null } = {}) {
  const teamById = Object.fromEntries(state.teams.map((t) => [t.id, t]))
  const stats = {}
  const ensure = (pid) => {
    if (!stats[pid])
      stats[pid] = {
        gamesPlayed: 0, gamesWon: 0, matchesPlayed: 0, matchesWon: 0,
        mvps: 0, lastPlayed: null, teammates: {}
      }
    return stats[pid]
  }
  for (const p of state.players) ensure(p.id)

  for (const g of state.games) {
    const t = new Date(g.dateTime).getTime()
    if (from && t < from) continue
    if (to && t > to) continue

    const teamA = teamById[g.teamAId]
    const teamB = teamById[g.teamBId]
    if (!teamA || !teamB) continue
    const sum = gameSummary(g)

    for (const [side, team] of [['A', teamA], ['B', teamB]]) {
      const won = sum.winner === side
      const matchWins = side === 'A' ? sum.winsA : sum.winsB
      for (const pid of team.playerIds) {
        const s = ensure(pid)
        s.gamesPlayed++
        if (won) s.gamesWon++
        s.matchesPlayed += g.matches.length
        s.matchesWon += matchWins
        if (!s.lastPlayed || g.dateTime > s.lastPlayed) s.lastPlayed = g.dateTime
        for (const mate of team.playerIds) {
          if (mate === pid) continue
          if (!s.teammates[mate]) s.teammates[mate] = { games: 0, wins: 0 }
          s.teammates[mate].games++
          if (won) s.teammates[mate].wins++
        }
      }
    }
    if (g.mvpPlayerId) ensure(g.mvpPlayerId).mvps++
  }

  for (const s of Object.values(stats)) {
    s.winPct = s.gamesPlayed ? Math.round((100 * s.gamesWon) / s.gamesPlayed) : 0
  }
  return stats
}

export const MIN_GAMES_FOR_BEST_WIN_MATE = 3

export function bestTeammates(playerId, stats) {
  const s = stats[playerId]
  if (!s) return { mostPlayed: null, bestWin: null }
  let mostPlayed = null
  let bestWin = null
  for (const [pid, rec] of Object.entries(s.teammates)) {
    if (!mostPlayed || rec.games > mostPlayed.rec.games) mostPlayed = { pid, rec }
    if (rec.games >= MIN_GAMES_FOR_BEST_WIN_MATE) {
      const pct = rec.wins / rec.games
      if (!bestWin || pct > bestWin.pct) bestWin = { pid, rec, pct }
    }
  }
  return { mostPlayed, bestWin }
}

/* Group games by local calendar date -> [{ dateKey, date, games }] newest first */
export function gamesByDate(games) {
  const map = new Map()
  for (const g of games) {
    const d = new Date(g.dateTime)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(g)
  }
  return [...map.entries()]
    .map(([dateKey, gs]) => ({
      dateKey,
      date: new Date(gs[0].dateTime),
      games: gs.sort((a, b) => a.dateTime.localeCompare(b.dateTime))
    }))
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
}

export function participantsOfGames(games, teamById) {
  const ids = new Set()
  for (const g of games) {
    for (const tid of [g.teamAId, g.teamBId]) {
      const t = teamById[tid]
      if (t) t.playerIds.forEach((pid) => ids.add(pid))
    }
  }
  return [...ids]
}

export function fmtDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
  })
}

export function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}
