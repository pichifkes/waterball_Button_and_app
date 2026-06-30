import { useRef } from 'react'
import { useStore, clearAll, loadDemoData, setState, updateTeam } from '../store.js'
import { teamRecord } from '../stats.js'
import { AvatarStack } from '../components.jsx'

export default function Settings() {
  const state = useStore()
  const fileRef = useRef()
  const playerById = Object.fromEntries(state.players.map((p) => [p.id, p]))

  const exportData = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `waterball-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const importData = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result)
        if (!data.players || !data.games) throw new Error('bad file')
        setState(() => ({ players: [], teams: [], games: [], ...data }))
        alert('Data imported!')
      } catch {
        alert('Could not read that file.')
      }
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  return (
    <>
      <header className="header">
        <h1>⚙️ More</h1>
      </header>
      <main className="content">
        <div className="section-title">Teams</div>
        {state.teams.length === 0 && (
          <div className="card muted">Teams appear here after your first game.</div>
        )}
        {state.teams.map((t) => {
          const rec = teamRecord(t.id, state.games)
          const players = t.playerIds.map((id) => playerById[id]).filter(Boolean)
          return (
            <div key={t.id} className="card">
              <div className="row">
                <div className="grow stack" style={{ gap: 2 }}>
                  <strong>{t.name}</strong>
                  <span className="muted">{players.map((p) => p.name).join(', ')}</span>
                </div>
                <button
                  className="btn secondary small"
                  onClick={() => {
                    const name = prompt('Rename team', t.name)
                    if (name && name.trim()) updateTeam(t.id, { name: name.trim() })
                  }}
                >
                  ✏️ Rename
                </button>
                <AvatarStack players={players} max={4} />
              </div>
              <div className="score-line">
                <span className="pill win">{rec.gamesWon}/{rec.gamesPlayed} games</span>
                <span className="pill">{rec.matchesWon} matches won</span>
              </div>
            </div>
          )
        })}

        <div className="section-title">Data</div>
        <div className="card stack" style={{ gap: 10 }}>
          <div className="muted">
            Everything is stored locally in this browser. Export a backup before
            switching devices.
          </div>
          <button className="btn secondary" onClick={exportData}>⬇️ Export backup (JSON)</button>
          <button className="btn secondary" onClick={() => fileRef.current.click()}>
            ⬆️ Import backup
          </button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={importData} />
          <button className="btn secondary" onClick={loadDemoData}>
            🧪 Replace with demo data
          </button>
          <button
            className="btn danger"
            onClick={() => {
              if (confirm('Delete ALL players, teams and games?')) clearAll()
            }}
          >
            🗑️ Clear all data
          </button>
        </div>
      </main>
    </>
  )
}
