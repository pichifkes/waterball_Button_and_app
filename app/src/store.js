import { useSyncExternalStore } from 'react'

const KEY = 'waterball.v1'

const emptyState = { players: [], teams: [], games: [], liveGame: null }

function load() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...emptyState }
    const parsed = JSON.parse(raw)
    return { ...emptyState, ...parsed }
  } catch {
    return { ...emptyState }
  }
}

let state = load()
const listeners = new Set()

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch (e) {
    console.error('Failed to save', e)
  }
}

function notify() {
  listeners.forEach((l) => l())
}

export function getState() {
  return state
}

export function setState(updater) {
  state = updater(state)
  persist()
  notify()
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useStore() {
  return useSyncExternalStore(subscribe, getState)
}

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

/* ---------- actions ---------- */

export function addPlayer({ name, image = null, positions = [] }) {
  const player = { id: uid(), name: name.trim(), image, positions }
  setState((s) => ({ ...s, players: [...s.players, player] }))
  return player
}

export function updatePlayer(id, patch) {
  setState((s) => ({
    ...s,
    players: s.players.map((p) => (p.id === id ? { ...p, ...patch } : p))
  }))
}

export function deletePlayer(id) {
  setState((s) => ({ ...s, players: s.players.filter((p) => p.id !== id) }))
}

function sameRoster(a, b) {
  if (a.length !== b.length) return false
  const sa = [...a].sort()
  const sb = [...b].sort()
  return sa.every((x, i) => x === sb[i])
}

export function findTeamByRoster(playerIds) {
  return getState().teams.find((t) => sameRoster(t.playerIds, playerIds)) || null
}

export function addTeam({ name, playerIds, banner = null }) {
  const team = { id: uid(), name: name.trim(), playerIds, banner }
  setState((s) => ({ ...s, teams: [...s.teams, team] }))
  return team
}

export function updateTeam(id, patch) {
  setState((s) => ({
    ...s,
    teams: s.teams.map((t) => (t.id === id ? { ...t, ...patch } : t))
  }))
}

/**
 * Game shape:
 * {
 *   id, dateTime (ISO string),
 *   teamAId, teamBId,
 *   matches: [{ scoreA, scoreB, overtime: { scoreA, scoreB } | null }],
 *   finalLeg: { scoreA, scoreB } | null   // played only on a 2-2 tie
 *   mvpPlayerId: string | null
 * }
 */
export function addGame(game) {
  const g = { id: uid(), mvpPlayerId: null, finalLeg: null, ...game }
  setState((s) => ({ ...s, games: [...s.games, g] }))
  return g
}

export function updateGame(id, patch) {
  setState((s) => ({
    ...s,
    games: s.games.map((g) => (g.id === id ? { ...g, ...patch } : g))
  }))
}

export function deleteGame(id) {
  setState((s) => ({ ...s, games: s.games.filter((g) => g.id !== id) }))
}

/* ---------- live (in-progress) game ----------
 * liveGame: {
 *   dateTime (ISO string), teamAId, teamBId,
 *   engine: <liveGame.js state — plain JSON, survives reloads>
 * } | null
 */

export function startLiveGame({ dateTime, teamAId, teamBId, engine }) {
  setState((s) => ({ ...s, liveGame: { dateTime, teamAId, teamBId, engine } }))
}

export function setLiveEngine(engine) {
  setState((s) =>
    s.liveGame ? { ...s, liveGame: { ...s.liveGame, engine } } : s
  )
}

export function clearLiveGame() {
  setState((s) => ({ ...s, liveGame: null }))
}

/* finish the live game: archive it as a regular game and clear the live slot */
export function finishLiveGame({ matches, finalLeg, mvpPlayerId }) {
  const lg = getState().liveGame
  if (!lg) return null
  const g = addGame({
    dateTime: lg.dateTime,
    teamAId: lg.teamAId,
    teamBId: lg.teamBId,
    matches,
    finalLeg,
    mvpPlayerId
  })
  clearLiveGame()
  return g
}

export function clearAll() {
  setState(() => ({ ...emptyState }))
}

/* ---------- demo data ---------- */

export function loadDemoData() {
  const names = ['Lenin', 'Dana', 'Omer', 'Noa', 'Yuval', 'Tomer', 'Shir', 'Avi']
  const players = names.map((name) => ({ id: uid(), name, image: null, positions: [] }))
  const ids = players.map((p) => p.id)

  const teams = [
    { id: uid(), name: 'Sharks', playerIds: [ids[0], ids[1], ids[2]], banner: null },
    { id: uid(), name: 'Dolphins', playerIds: [ids[3], ids[4], ids[5]], banner: null },
    { id: uid(), name: 'Waves', playerIds: [ids[0], ids[3], ids[6]], banner: null },
    { id: uid(), name: 'Cannonballs', playerIds: [ids[1], ids[4], ids[7]], banner: null }
  ]

  const day = (offset, h, m) => {
    const d = new Date()
    d.setDate(d.getDate() - offset)
    d.setHours(h, m, 0, 0)
    return d.toISOString()
  }

  const games = [
    {
      id: uid(), dateTime: day(9, 17, 0),
      teamAId: teams[0].id, teamBId: teams[1].id,
      matches: [
        { scoreA: 11, scoreB: 7, overtime: null },
        { scoreA: 9, scoreB: 11, overtime: null },
        { scoreA: 11, scoreB: 10, overtime: { scoreA: 3, scoreB: 1 } },
        { scoreA: 11, scoreB: 5, overtime: null }
      ],
      finalLeg: null, mvpPlayerId: ids[0]
    },
    {
      id: uid(), dateTime: day(9, 18, 15),
      teamAId: teams[1].id, teamBId: teams[0].id,
      matches: [
        { scoreA: 11, scoreB: 9, overtime: null },
        { scoreA: 11, scoreB: 8, overtime: null },
        { scoreA: 8, scoreB: 11, overtime: null },
        { scoreA: 7, scoreB: 11, overtime: null }
      ],
      finalLeg: { scoreA: 5, scoreB: 3 }, mvpPlayerId: ids[4]
    },
    {
      id: uid(), dateTime: day(2, 17, 30),
      teamAId: teams[2].id, teamBId: teams[3].id,
      matches: [
        { scoreA: 11, scoreB: 6, overtime: null },
        { scoreA: 11, scoreB: 9, overtime: null },
        { scoreA: 11, scoreB: 4, overtime: null }
      ],
      finalLeg: null, mvpPlayerId: ids[6]
    }
  ]

  setState(() => ({ players, teams, games }))
}
