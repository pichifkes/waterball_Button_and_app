import { useNavigate } from 'react-router-dom'
import { useStore, loadDemoData } from '../store.js'
import { gamesByDate, participantsOfGames, fmtDate } from '../stats.js'
import { AvatarStack, Empty } from '../components.jsx'

export default function Home() {
  const state = useStore()
  const navigate = useNavigate()
  const teamById = Object.fromEntries(state.teams.map((t) => [t.id, t]))
  const playerById = Object.fromEntries(state.players.map((p) => [p.id, p]))
  const events = gamesByDate(state.games)

  return (
    <>
      <header className="header">
        <h1>🌊 Water Ball</h1>
      </header>
      <main className="content">
        {state.liveGame && (
          <div className="card tap live-banner" onClick={() => navigate('/play')}>
            <div className="row">
              <div className="grow">
                <h3>🟢 Game in progress</h3>
                <div className="muted">
                  {teamById[state.liveGame.teamAId]?.name || 'Team A'}{' '}
                  {state.liveGame.engine.legsA} – {state.liveGame.engine.legsB}{' '}
                  {teamById[state.liveGame.teamBId]?.name || 'Team B'}
                </div>
              </div>
              <span className="pill win">Resume ▶</span>
            </div>
          </div>
        )}
        {events.length === 0 && (
          <Empty title="No games yet">
            <p>Add your first game with the ＋ button below.</p>
            <button className="btn secondary" onClick={loadDemoData}>
              Load demo data
            </button>
          </Empty>
        )}
        {events.map((ev) => {
          const pids = participantsOfGames(ev.games, teamById)
          const players = pids.map((id) => playerById[id]).filter(Boolean)
          return (
            <div
              key={ev.dateKey}
              className="card tap"
              onClick={() => navigate(`/event/${ev.dateKey}`)}
            >
              <div className="row">
                <div className="grow">
                  <h3>{fmtDate(ev.games[0].dateTime)}</h3>
                  <div className="muted">
                    {ev.games.length} game{ev.games.length > 1 ? 's' : ''} ·{' '}
                    {players.length} players
                  </div>
                </div>
                <span className="pill">{ev.games.length} 🎮</span>
              </div>
              <div style={{ marginTop: 10 }}>
                <AvatarStack players={players} />
              </div>
            </div>
          )
        })}
      </main>
    </>
  )
}
