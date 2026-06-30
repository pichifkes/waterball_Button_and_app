import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import {
  useStore, addTeam, findTeamByRoster, startLiveGame
} from '../store.js'
import { TeamPicker } from '../components.jsx'
import { createLiveGame } from '../liveGame.js'

function nowLocalInput() {
  const d = new Date()
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

/*
 * Step 1 of the game flow: define the game (when + who), then start playing.
 * The live game is persisted in the store, so it survives reloads and can be
 * resumed from here or from Home.
 */
export default function NewGame() {
  const state = useStore()
  const navigate = useNavigate()

  const [dateTime, setDateTime] = useState(nowLocalInput())
  const [rosterA, setRosterA] = useState([])
  const [rosterB, setRosterB] = useState([])
  const [nameA, setNameA] = useState('')
  const [nameB, setNameB] = useState('')

  const existingA = rosterA.length >= 2 ? findTeamByRoster(rosterA) : null
  const existingB = rosterB.length >= 2 ? findTeamByRoster(rosterB) : null

  const canStart =
    rosterA.length >= 2 && rosterA.length <= 4 &&
    rosterB.length >= 2 && rosterB.length <= 4 &&
    (existingA || nameA.trim()) && (existingB || nameB.trim())

  const start = () => {
    const teamA = existingA || addTeam({ name: nameA.trim(), playerIds: rosterA })
    const teamB = existingB || addTeam({ name: nameB.trim(), playerIds: rosterB })
    startLiveGame({
      dateTime: new Date(dateTime).toISOString(),
      teamAId: teamA.id,
      teamBId: teamB.id,
      engine: createLiveGame()
    })
    navigate('/play')
  }

  // a game is already running — don't let a second one silently replace it
  if (state.liveGame) {
    const teamById = Object.fromEntries(state.teams.map((t) => [t.id, t]))
    const a = teamById[state.liveGame.teamAId]?.name || 'Team A'
    const b = teamById[state.liveGame.teamBId]?.name || 'Team B'
    const e = state.liveGame.engine
    return (
      <>
        <header className="header">
          <h1>New game</h1>
        </header>
        <main className="content">
          <div className="card" style={{ textAlign: 'center' }}>
            <h3>🟢 Game in progress</h3>
            <p>
              <strong>{a}</strong> {e.legsA} – {e.legsB} <strong>{b}</strong>
            </p>
            <button className="btn block" onClick={() => navigate('/play')}>
              Resume game
            </button>
            <p className="muted" style={{ marginBottom: 0 }}>
              Finish or abandon it before starting a new one.
            </p>
          </div>
        </main>
      </>
    )
  }

  return (
    <>
      <header className="header">
        <button className="back" onClick={() => navigate(-1)}>←</button>
        <h1>New game</h1>
      </header>
      <main className="content">
        <div className="card">
          <label className="field" style={{ marginBottom: 0 }}>
            <span>Date & time</span>
            <input
              type="datetime-local"
              value={dateTime}
              onChange={(e) => setDateTime(e.target.value)}
            />
          </label>
        </div>

        <TeamPicker
          title="Team A" roster={rosterA} setRoster={setRosterA}
          otherRoster={rosterB} existing={existingA}
          name={nameA} setName={setNameA} state={state}
        />
        <TeamPicker
          title="Team B" roster={rosterB} setRoster={setRosterB}
          otherRoster={rosterA} existing={existingB}
          name={nameB} setName={setNameB} state={state}
        />

        <button className="btn block" disabled={!canStart} onClick={start}>
          🏐 Start game
        </button>
        {!canStart && (
          <p className="muted" style={{ textAlign: 'center' }}>
            Pick 2–4 players per team and name new teams.
          </p>
        )}
        <Link
          to="/manual"
          className="muted"
          style={{ textAlign: 'center', display: 'block' }}
        >
          ✏️ Enter a finished game manually instead
        </Link>
      </main>
    </>
  )
}
