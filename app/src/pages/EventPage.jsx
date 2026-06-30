import { useParams, useNavigate } from 'react-router-dom'
import { useStore, deleteGame } from '../store.js'
import { gameSummary, matchWinner, fmtDate, fmtTime } from '../stats.js'
import { Avatar, Empty } from '../components.jsx'

export default function EventPage() {
  const { dateKey } = useParams()
  const navigate = useNavigate()
  const state = useStore()
  const teamById = Object.fromEntries(state.teams.map((t) => [t.id, t]))
  const playerById = Object.fromEntries(state.players.map((p) => [p.id, p]))

  const games = state.games
    .filter((g) => {
      const d = new Date(g.dateTime)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      return key === dateKey
    })
    .sort((a, b) => a.dateTime.localeCompare(b.dateTime))

  return (
    <>
      <header className="header">
        <button className="back" onClick={() => navigate(-1)}>←</button>
        <h1>{games[0] ? fmtDate(games[0].dateTime) : dateKey}</h1>
      </header>
      <main className="content">
        {games.length === 0 && <Empty title="No games on this date" />}
        {games.map((g, i) => {
          const sum = gameSummary(g)
          const teamA = teamById[g.teamAId]
          const teamB = teamById[g.teamBId]
          const mvp = playerById[g.mvpPlayerId]
          return (
            <div key={g.id} className="card">
              <div className="row">
                <h3 className="grow">
                  Game {i + 1} <span className="muted">· {fmtTime(g.dateTime)}</span>
                </h3>
                {sum.hadOvertime && <span className="pill ot">OT</span>}
              </div>

              <TeamRow
                team={teamA}
                playerById={playerById}
                wins={sum.winsA}
                won={sum.winner === 'A'}
              />
              <div className="vs" style={{ margin: '4px 0 4px 4px' }}>vs</div>
              <TeamRow
                team={teamB}
                playerById={playerById}
                wins={sum.winsB}
                won={sum.winner === 'B'}
              />

              <div className="score-line">
                {g.matches.map((m, j) => {
                  const w = matchWinner(m)
                  return (
                    <span key={j} className={`pill ${m.overtime ? 'ot' : ''}`}>
                      {m.scoreA}–{m.scoreB}
                      {m.overtime && ` (OT ${m.overtime.scoreA}–${m.overtime.scoreB})`}
                      {w && ` ${w === 'A' ? '▲' : '▼'}`}
                    </span>
                  )
                })}
                {g.finalLeg && (
                  <span className="pill ot">
                    Final leg {g.finalLeg.scoreA}–{g.finalLeg.scoreB}
                  </span>
                )}
              </div>

              {mvp && (
                <div className="row" style={{ marginTop: 10 }}>
                  <span className="pill gold">⭐ MVP</span>
                  <Avatar player={mvp} size="sm" />
                  <strong>{mvp.name}</strong>
                </div>
              )}

              <div className="divider" />
              <button
                className="btn danger small"
                onClick={() => {
                  if (confirm('Delete this game?')) deleteGame(g.id)
                }}
              >
                Delete game
              </button>
            </div>
          )
        })}
      </main>
    </>
  )
}

function TeamRow({ team, playerById, wins, won }) {
  if (!team) return null
  const players = team.playerIds.map((id) => playerById[id]).filter(Boolean)
  return (
    <div className="row" style={{ marginTop: 6 }}>
      <div className="avatar-stack">
        {players.map((p) => (
          <Avatar key={p.id} player={p} size="sm" />
        ))}
      </div>
      <div className="grow stack" style={{ gap: 0 }}>
        <strong>
          {team.name} {won && '🏆'}
        </strong>
        <span className="muted">{players.map((p) => p.name).join(', ')}</span>
      </div>
      <span className={`pill ${won ? 'win' : ''}`}>{wins}</span>
    </div>
  )
}
