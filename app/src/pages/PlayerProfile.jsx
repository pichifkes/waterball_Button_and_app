import { useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useStore, updatePlayer, deletePlayer } from '../store.js'
import {
  playerStats,
  bestTeammates,
  fmtDate,
  MIN_GAMES_FOR_BEST_WIN_MATE
} from '../stats.js'
import { Avatar, Empty } from '../components.jsx'

export default function PlayerProfile() {
  const { id } = useParams()
  const navigate = useNavigate()
  const state = useStore()
  const fileRef = useRef()
  const [editPos, setEditPos] = useState(false)

  const player = state.players.find((p) => p.id === id)
  if (!player) {
    return (
      <>
        <header className="header">
          <button className="back" onClick={() => navigate(-1)}>←</button>
          <h1>Player</h1>
        </header>
        <main className="content">
          <Empty title="Player not found" />
        </main>
      </>
    )
  }

  const stats = playerStats(state)
  const s = stats[id]
  const playerById = Object.fromEntries(state.players.map((p) => [p.id, p]))
  const { mostPlayed, bestWin } = bestTeammates(id, stats)

  const onImage = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      // downscale to keep localStorage small
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        const size = 256
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        const min = Math.min(img.width, img.height)
        ctx.drawImage(
          img,
          (img.width - min) / 2, (img.height - min) / 2, min, min,
          0, 0, size, size
        )
        updatePlayer(id, { image: canvas.toDataURL('image/jpeg', 0.82) })
      }
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  }

  return (
    <>
      <header className="header">
        <button className="back" onClick={() => navigate(-1)}>←</button>
        <h1>{player.name}</h1>
      </header>
      <main className="content">
        <div className="card" style={{ textAlign: 'center' }}>
          <div style={{ display: 'grid', placeItems: 'center', gap: 8 }}>
            <Avatar player={player} size="lg" />
            <button className="btn secondary small" onClick={() => fileRef.current.click()}>
              {player.image ? 'Change photo' : 'Add photo'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={onImage}
            />
            <div className="muted">
              {s.lastPlayed ? `Last played ${fmtDate(s.lastPlayed)}` : 'Never played'}
            </div>
          </div>
        </div>

        <div className="stat-grid">
          <div className="stat-box"><div className="val">{s.gamesWon}/{s.gamesPlayed}</div><div className="lbl">Games won</div></div>
          <div className="stat-box"><div className="val">{s.winPct}%</div><div className="lbl">Win rate</div></div>
          <div className="stat-box"><div className="val">{s.matchesWon}/{s.matchesPlayed}</div><div className="lbl">Matches won</div></div>
          <div className="stat-box"><div className="val">⭐ {s.mvps}</div><div className="lbl">MVPs</div></div>
        </div>

        <div className="section-title">Best teammates</div>
        <div className="card">
          <TeammateRow
            label="Most games together"
            entry={mostPlayed}
            playerById={playerById}
            detail={(rec) => `${rec.games} games together`}
          />
          <div className="divider" />
          <TeammateRow
            label={`Best win % (min ${MIN_GAMES_FOR_BEST_WIN_MATE} games)`}
            entry={bestWin}
            playerById={playerById}
            detail={(rec) => `${Math.round((100 * rec.wins) / rec.games)}% wins in ${rec.games} games`}
          />
        </div>

        <div className="section-title">Positions</div>
        <div className="card">
          {!editPos ? (
            <>
              {(player.positions || []).length === 0 ? (
                <div className="muted">No positions recorded.</div>
              ) : (
                <div className="chips">
                  {player.positions.map((pos, i) => (
                    <span key={i} className="pill">{pos.label} {pos.pct}%</span>
                  ))}
                </div>
              )}
              <div style={{ marginTop: 10 }}>
                <button className="btn secondary small" onClick={() => setEditPos(true)}>
                  Edit positions
                </button>
              </div>
            </>
          ) : (
            <PositionsEditor
              positions={player.positions || []}
              onDone={(positions) => {
                updatePlayer(id, { positions })
                setEditPos(false)
              }}
              onCancel={() => setEditPos(false)}
            />
          )}
        </div>

        <div style={{ marginTop: 20 }}>
          <button
            className="btn danger small"
            onClick={() => {
              if (confirm(`Delete ${player.name}? Past games keep their teams.`)) {
                deletePlayer(id)
                navigate('/players')
              }
            }}
          >
            Delete player
          </button>
        </div>
      </main>
    </>
  )
}

function TeammateRow({ label, entry, playerById, detail }) {
  return (
    <div className="row">
      <div className="grow stack" style={{ gap: 2 }}>
        <span className="muted">{label}</span>
        {entry && playerById[entry.pid] ? (
          <div className="row">
            <Avatar player={playerById[entry.pid]} size="sm" />
            <strong>{playerById[entry.pid].name}</strong>
            <span className="muted">{detail(entry.rec)}</span>
          </div>
        ) : (
          <span className="muted">Not enough data yet</span>
        )}
      </div>
    </div>
  )
}

const POSITION_OPTIONS = [
  'Left front', 'Right front', 'Left back', 'Right back', 'Front', 'Back', 'Left', 'Right'
]

function PositionsEditor({ positions, onDone, onCancel }) {
  const [rows, setRows] = useState(
    positions.length ? positions : [{ label: 'Front', pct: 50 }]
  )
  const total = rows.reduce((a, r) => a + (Number(r.pct) || 0), 0)

  const set = (i, patch) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  return (
    <div className="stack" style={{ gap: 10 }}>
      {rows.map((r, i) => (
        <div className="row" key={i}>
          <select value={r.label} onChange={(e) => set(i, { label: e.target.value })}>
            {POSITION_OPTIONS.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
          <input
            type="number"
            min="0"
            max="100"
            value={r.pct}
            style={{ width: 80 }}
            onChange={(e) => set(i, { pct: e.target.value })}
          />
          <button
            className="btn danger small"
            onClick={() => setRows(rows.filter((_, j) => j !== i))}
          >
            ✕
          </button>
        </div>
      ))}
      <div className="muted">Total: {total}% {total !== 100 && '(should be 100)'}</div>
      <div className="row">
        <button
          className="btn secondary small"
          onClick={() => setRows([...rows, { label: 'Back', pct: 0 }])}
        >
          + Add position
        </button>
        <span className="grow" />
        <button className="btn secondary small" onClick={onCancel}>Cancel</button>
        <button
          className="btn small"
          onClick={() => onDone(rows.map((r) => ({ label: r.label, pct: Number(r.pct) || 0 })))}
        >
          Save
        </button>
      </div>
    </div>
  )
}
