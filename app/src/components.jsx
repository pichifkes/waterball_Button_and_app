import { useState } from 'react'
import { Link } from 'react-router-dom'
import { addPlayer } from './store.js'

export function Avatar({ player, size = '' }) {
  const initials = (player?.name || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
  return (
    <div className={`avatar ${size}`} title={player?.name}>
      {player?.image ? <img src={player.image} alt={player.name} /> : initials}
    </div>
  )
}

export function AvatarStack({ players, max = 8, size = 'sm' }) {
  const shown = players.slice(0, max)
  const extra = players.length - shown.length
  return (
    <div className="avatar-stack">
      {shown.map((p) => (
        <Avatar key={p.id} player={p} size={size} />
      ))}
      {extra > 0 && <div className={`avatar ${size}`}>+{extra}</div>}
    </div>
  )
}

export function PlayerLink({ player }) {
  if (!player) return <span className="muted">?</span>
  return (
    <Link to={`/players/${player.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
      <span className="row" style={{ gap: 6, display: 'inline-flex' }}>
        <Avatar player={player} size="sm" /> {player.name}
      </span>
    </Link>
  )
}

export function Empty({ icon = '🌊', title, children }) {
  return (
    <div className="empty">
      <div className="big">{icon}</div>
      <h3>{title}</h3>
      <div>{children}</div>
    </div>
  )
}

/* roster selection for one side of a game (shared by define + manual entry) */
export function TeamPicker({ title, roster, setRoster, otherRoster, existing, name, setName, state }) {
  const [newName, setNewName] = useState('')

  const toggle = (pid) => {
    if (roster.includes(pid)) setRoster(roster.filter((x) => x !== pid))
    else if (roster.length < 4) setRoster([...roster, pid])
  }

  const quickAdd = (e) => {
    e.preventDefault()
    if (!newName.trim()) return
    const p = addPlayer({ name: newName })
    if (roster.length < 4) setRoster([...roster, p.id])
    setNewName('')
  }

  return (
    <>
      <div className="section-title">{title}</div>
      <div className="card">
        <div className="chips" style={{ marginBottom: 10 }}>
          {state.players.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`chip ${roster.includes(p.id) ? 'on' : ''} ${
                otherRoster.includes(p.id) ? 'disabled' : ''
              }`}
              onClick={() => toggle(p.id)}
            >
              <Avatar player={p} size="sm" />
              {p.name}
            </button>
          ))}
        </div>
        <form onSubmit={quickAdd} className="row" style={{ marginBottom: 10 }}>
          <input
            placeholder="New player name…"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button className="btn secondary small" disabled={!newName.trim()}>
            Add
          </button>
        </form>
        {roster.length >= 2 &&
          (existing ? (
            <div className="pill win">Existing team: {existing.name}</div>
          ) : (
            <label className="field" style={{ marginBottom: 0 }}>
              <span>New team — give it a name</span>
              <input
                placeholder="e.g. Sharks"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          ))}
      </div>
    </>
  )
}
