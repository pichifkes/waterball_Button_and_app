import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  useStore, addGame, addTeam, findTeamByRoster
} from '../store.js'
import { TeamPicker } from '../components.jsx'

function nowLocalInput() {
  const d = new Date()
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

const emptyMatch = () => ({ scoreA: '', scoreB: '', ot: false, otA: '', otB: '' })

/* Backfill a game that was already played (the live flow is the primary path). */
export default function ManualEntry() {
  const state = useStore()
  const navigate = useNavigate()

  const [dateTime, setDateTime] = useState(nowLocalInput())
  const [rosterA, setRosterA] = useState([])
  const [rosterB, setRosterB] = useState([])
  const [nameA, setNameA] = useState('')
  const [nameB, setNameB] = useState('')
  const [matches, setMatches] = useState([emptyMatch(), emptyMatch(), emptyMatch()])
  const [finalLeg, setFinalLeg] = useState({ scoreA: '', scoreB: '' })
  const [mvp, setMvp] = useState(null)

  const existingA = rosterA.length >= 2 ? findTeamByRoster(rosterA) : null
  const existingB = rosterB.length >= 2 ? findTeamByRoster(rosterB) : null

  /* ---- score helpers ---- */
  const num = (v) => (v === '' ? null : Number(v))

  const parsedMatches = matches
    .filter((m) => num(m.scoreA) !== null && num(m.scoreB) !== null)
    .map((m) => ({
      scoreA: num(m.scoreA),
      scoreB: num(m.scoreB),
      overtime:
        m.ot && num(m.otA) !== null && num(m.otB) !== null
          ? { scoreA: num(m.otA), scoreB: num(m.otB) }
          : null
    }))

  let winsA = 0
  let winsB = 0
  for (const m of parsedMatches) {
    const w = m.overtime
      ? m.overtime.scoreA > m.overtime.scoreB ? 'A' : 'B'
      : m.scoreA > m.scoreB ? 'A' : m.scoreB > m.scoreA ? 'B' : null
    if (w === 'A') winsA++
    if (w === 'B') winsB++
  }
  const isTie22 = winsA === 2 && winsB === 2
  const finalLegFilled = num(finalLeg.scoreA) !== null && num(finalLeg.scoreB) !== null
  const decided =
    winsA >= 3 || winsB >= 3 || (isTie22 && finalLegFilled) ||
    (parsedMatches.length > 0 && winsA !== winsB)

  const allPlayers = [...rosterA, ...rosterB]
  const playerById = Object.fromEntries(state.players.map((p) => [p.id, p]))

  const canSave =
    rosterA.length >= 2 && rosterA.length <= 4 &&
    rosterB.length >= 2 && rosterB.length <= 4 &&
    parsedMatches.length >= 1 && decided &&
    (existingA || nameA.trim()) && (existingB || nameB.trim())

  const save = () => {
    const teamA = existingA || addTeam({ name: nameA.trim(), playerIds: rosterA })
    const teamB = existingB || addTeam({ name: nameB.trim(), playerIds: rosterB })
    addGame({
      dateTime: new Date(dateTime).toISOString(),
      teamAId: teamA.id,
      teamBId: teamB.id,
      matches: parsedMatches,
      finalLeg: isTie22 && finalLegFilled
        ? { scoreA: num(finalLeg.scoreA), scoreB: num(finalLeg.scoreB) }
        : null,
      mvpPlayerId: mvp
    })
    const d = new Date(dateTime)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    navigate(`/event/${key}`)
  }

  const setMatch = (i, patch) =>
    setMatches(matches.map((m, j) => (j === i ? { ...m, ...patch } : m)))

  return (
    <>
      <header className="header">
        <button className="back" onClick={() => navigate(-1)}>←</button>
        <h1>Manual entry</h1>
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
          title="Team A"
          roster={rosterA}
          setRoster={setRosterA}
          otherRoster={rosterB}
          existing={existingA}
          name={nameA}
          setName={setNameA}
          state={state}
        />
        <TeamPicker
          title="Team B"
          roster={rosterB}
          setRoster={setRosterB}
          otherRoster={rosterA}
          existing={existingB}
          name={nameB}
          setName={setNameB}
          state={state}
        />

        <div className="section-title">Matches (first to 11, win by 2)</div>
        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}>
            <span className="pill">A: {winsA}</span>
            <span className="vs">match wins</span>
            <span className="pill">B: {winsB}</span>
            <span className="grow" />
            {(winsA >= 3 || winsB >= 3) && <span className="pill win">Game decided 🏆</span>}
          </div>
          {matches.map((m, i) => (
            <div key={i} className="stack" style={{ marginBottom: 10 }}>
              <div className="score-inputs">
                <span className="muted" style={{ width: 64 }}>Match {i + 1}</span>
                <input
                  type="number" min="0" inputMode="numeric" placeholder="A"
                  value={m.scoreA}
                  onChange={(e) => setMatch(i, { scoreA: e.target.value })}
                />
                <span className="vs">–</span>
                <input
                  type="number" min="0" inputMode="numeric" placeholder="B"
                  value={m.scoreB}
                  onChange={(e) => setMatch(i, { scoreB: e.target.value })}
                />
                <button
                  className={`chip ${m.ot ? 'on' : ''}`}
                  type="button"
                  onClick={() => setMatch(i, { ot: !m.ot })}
                >
                  OT
                </button>
                {matches.length > 1 && (
                  <button
                    className="btn danger small" type="button"
                    onClick={() => setMatches(matches.filter((_, j) => j !== i))}
                  >
                    ✕
                  </button>
                )}
              </div>
              {m.ot && (
                <div className="score-inputs" style={{ paddingLeft: 72 }}>
                  <span className="muted">OT</span>
                  <input
                    type="number" min="0" inputMode="numeric" placeholder="A"
                    value={m.otA}
                    onChange={(e) => setMatch(i, { otA: e.target.value })}
                  />
                  <span className="vs">–</span>
                  <input
                    type="number" min="0" inputMode="numeric" placeholder="B"
                    value={m.otB}
                    onChange={(e) => setMatch(i, { otB: e.target.value })}
                  />
                </div>
              )}
            </div>
          ))}
          {matches.length < 5 && (
            <button
              className="btn secondary small" type="button"
              onClick={() => setMatches([...matches, emptyMatch()])}
            >
              + Add match
            </button>
          )}

          {isTie22 && (
            <>
              <div className="divider" />
              <div className="muted" style={{ marginBottom: 6 }}>
                2–2 tie → final overtime leg (win by 2)
              </div>
              <div className="score-inputs">
                <span className="muted" style={{ width: 64 }}>Final leg</span>
                <input
                  type="number" min="0" inputMode="numeric" placeholder="A"
                  value={finalLeg.scoreA}
                  onChange={(e) => setFinalLeg({ ...finalLeg, scoreA: e.target.value })}
                />
                <span className="vs">–</span>
                <input
                  type="number" min="0" inputMode="numeric" placeholder="B"
                  value={finalLeg.scoreB}
                  onChange={(e) => setFinalLeg({ ...finalLeg, scoreB: e.target.value })}
                />
              </div>
            </>
          )}
        </div>

        {allPlayers.length > 0 && (
          <>
            <div className="section-title">⭐ MVP of the game</div>
            <div className="card">
              <div className="chips">
                {allPlayers.map((pid) => {
                  const p = playerById[pid]
                  if (!p) return null
                  return (
                    <button
                      key={pid}
                      type="button"
                      className={`chip ${mvp === pid ? 'on' : ''}`}
                      onClick={() => setMvp(mvp === pid ? null : pid)}
                    >
                      {p.name}
                    </button>
                  )
                })}
              </div>
            </div>
          </>
        )}

        <button className="btn block" disabled={!canSave} onClick={save}>
          Save game
        </button>
        {!canSave && (
          <p className="muted" style={{ textAlign: 'center' }}>
            Pick 2–4 players per team, name new teams, and enter at least one
            decided match.
          </p>
        )}
      </main>
    </>
  )
}
