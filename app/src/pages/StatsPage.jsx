import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store.js'
import { playerStats, fmtDate } from '../stats.js'
import { Avatar, Empty } from '../components.jsx'

const COLUMNS = [
  { key: 'gamesPlayed', label: 'GP' },
  { key: 'gamesWon', label: 'GW' },
  { key: 'winPct', label: 'Win %' },
  { key: 'matchesWon', label: 'MW' },
  { key: 'mvps', label: 'MVP' },
  { key: 'lastPlayed', label: 'Last' }
]

export default function StatsPage() {
  const state = useStore()
  const navigate = useNavigate()
  const [sortKey, setSortKey] = useState('winPct')
  const [sortDir, setSortDir] = useState(-1)
  const [minGames, setMinGames] = useState(0)
  const [query, setQuery] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const stats = useMemo(
    () =>
      playerStats(state, {
        from: from ? new Date(from).getTime() : null,
        to: to ? new Date(to).getTime() + 86399999 : null
      }),
    [state, from, to]
  )

  const rows = state.players
    .map((p) => ({ player: p, ...stats[p.id] }))
    .filter((r) => r.gamesPlayed >= minGames)
    .filter((r) => r.player.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => {
      const va = a[sortKey] ?? ''
      const vb = b[sortKey] ?? ''
      if (va < vb) return sortDir
      if (va > vb) return -sortDir
      return 0
    })

  const clickSort = (key) => {
    if (key === sortKey) setSortDir(-sortDir)
    else {
      setSortKey(key)
      setSortDir(-1)
    }
  }

  return (
    <>
      <header className="header">
        <h1>📊 Advanced stats</h1>
      </header>
      <main className="content">
        <div className="card">
          <label className="field">
            <span>Search player</span>
            <input
              placeholder="Name…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>From</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>To</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <label className="field" style={{ marginBottom: 0 }}>
            <span>Min games played: {minGames}</span>
            <input
              type="range"
              min="0"
              max="20"
              value={minGames}
              onChange={(e) => setMinGames(Number(e.target.value))}
            />
          </label>
        </div>

        {rows.length === 0 ? (
          <Empty title="No matching players" />
        ) : (
          <div className="table-wrap">
            <table className="stats">
              <thead>
                <tr>
                  <th>Player</th>
                  {COLUMNS.map((c) => (
                    <th key={c.key} onClick={() => clickSort(c.key)}>
                      {c.label}
                      {sortKey === c.key ? (sortDir === -1 ? ' ↓' : ' ↑') : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.player.id} onClick={() => navigate(`/players/${r.player.id}`)}>
                    <td>
                      <span className="row" style={{ gap: 6, display: 'inline-flex' }}>
                        <Avatar player={r.player} size="sm" />
                        {r.player.name}
                      </span>
                    </td>
                    <td>{r.gamesPlayed}</td>
                    <td>{r.gamesWon}</td>
                    <td>{r.winPct}%</td>
                    <td>{r.matchesWon}</td>
                    <td>{r.mvps ? `⭐${r.mvps}` : '–'}</td>
                    <td>{r.lastPlayed ? fmtDate(r.lastPlayed) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted" style={{ marginTop: 10 }}>
          GP = games played · GW = games won · MW = matches won. Tap a column to sort, tap a row for the profile.
        </p>
      </main>
    </>
  )
}
