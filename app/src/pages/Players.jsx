import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore, addPlayer } from '../store.js'
import { playerStats } from '../stats.js'
import { Avatar, Empty } from '../components.jsx'

export default function Players() {
  const state = useStore()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const stats = playerStats(state)

  const players = [...state.players].sort((a, b) => a.name.localeCompare(b.name))

  const submit = (e) => {
    e.preventDefault()
    if (!name.trim()) return
    addPlayer({ name })
    setName('')
  }

  return (
    <>
      <header className="header">
        <h1>🏊 Players</h1>
      </header>
      <main className="content">
        <form onSubmit={submit} className="row" style={{ marginBottom: 14 }}>
          <input
            placeholder="Add player name…"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn" disabled={!name.trim()}>Add</button>
        </form>

        {players.length === 0 && (
          <Empty title="No players yet">Add your crew above.</Empty>
        )}

        {players.map((p) => {
          const s = stats[p.id]
          return (
            <div
              key={p.id}
              className="card tap"
              onClick={() => navigate(`/players/${p.id}`)}
            >
              <div className="row">
                <Avatar player={p} />
                <div className="grow stack" style={{ gap: 0 }}>
                  <strong>{p.name}</strong>
                  <span className="muted">
                    {s.gamesPlayed} games · {s.winPct}% wins
                  </span>
                </div>
                {s.mvps > 0 && <span className="pill gold">⭐ {s.mvps}</span>}
              </div>
            </div>
          )
        })}
      </main>
    </>
  )
}
