import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate, Navigate } from 'react-router-dom'
import {
  useStore, getState, setLiveEngine, clearLiveGame, finishLiveGame, updateTeam
} from '../store.js'
import {
  applyPoint, applyDeduct, confirmNext, adoptActiveScores, activeScore,
  currentMatchNumber, isDone, bleStatus, LEGS_TO_WIN
} from '../liveGame.js'
import { connectBoard, BLE_SUPPORTED } from '../ble.js'
import { matchWinner } from '../stats.js'
import {
  TTS_SUPPORTED, setTtsEnabled, isTtsEnabled, announceScore, announceOvertime,
  announceFinalLeg, announceWin, announceMatchOver
} from '../tts.js'
import { useWakeLock } from '../useWakeLock.js'
import { startBackground, stopBackground } from '../background.js'
import {
  logDiag, subscribeDiag, getDiagVersion, getDiag, formatDiag, formatEntry,
  clearDiag, decodeDiscReason, decodeResetReason
} from '../diag.js'

/* a board press right after the winning point shouldn't skip the interstitial */
const CONFIRM_LOCKOUT_MS = 2500

/*
 * Step 2 of the game flow: the game is being played. The engine state lives in
 * the store (localStorage), so a reload or a wandering phone resumes exactly
 * where the game stood. Points come from the ESP32 boards over Bluetooth or
 * the on-screen buttons.
 */
export default function Play() {
  const state = useStore()
  const navigate = useNavigate()

  // bluetooth boards (A and B)
  const connRef = useRef({ A: null, B: null })
  const [status, setStatus] = useState({ A: 'idle', B: 'idle' })
  const [boardStats, setBoardStats] = useState({ A: null, B: null }) // board-reported diagnostics
  const [mvp, setMvp] = useState(null)
  const [history, setHistory] = useState([]) // undo snapshots, in-memory only
  const matchOverAt = useRef(0)
  const [tts, setTts] = useState(isTtsEnabled())

  // keep the screen awake during a game so BLE/JS aren't suspended (browser
  // fallback); the native app instead runs a foreground service so it keeps
  // going with the screen off. The service is started after a board connects
  // (see connect()) — on Android 14 a connectedDevice service needs the BLE
  // permission first — and stopped when leaving the screen.
  useWakeLock()
  useEffect(() => () => { stopBackground() }, [])

  const live = state.liveGame
  const engine = live?.engine

  /* ---- actions (read via getState so BLE callbacks never act on stale state) ---- */
  const point = (side) => {
    const e = getState().liveGame?.engine
    if (!e) return
    if (e.phase === 'matchOver') {
      // a button press in the pool doubles as "start the next match"
      if (Date.now() - matchOverAt.current >= CONFIRM_LOCKOUT_MS) {
        setLiveEngine(confirmNext(e))
      }
      return
    }
    setHistory((h) => [...h, e])
    setLiveEngine(applyPoint(e, side))
  }

  const deduct = (side) => {
    const e = getState().liveGame?.engine
    if (!e || e.phase === 'matchOver') return
    setHistory((h) => [...h, e])
    setLiveEngine(applyDeduct(e, side))
  }

  const undo = () =>
    setHistory((h) => {
      if (h.length === 0) return h
      setLiveEngine(h[h.length - 1])
      return h.slice(0, -1)
    })

  const startNext = () => {
    const e = getState().liveGame?.engine
    if (e) setLiveEngine(confirmNext(e))
  }

  // on reconnect, the board is the source of truth (it kept counting while the
  // phone was away): read its side's score and adopt it into the engine.
  const reconcileFromBoard = (side) => async () => {
    const conn = connRef.current[side]
    const e = getState().liveGame?.engine
    if (!conn || !e) return
    const pts = await conn.readScore()
    if (pts == null) return
    const [curA, curB] = activeScore(e)
    const a = side === 'A' ? pts : curA
    const b = side === 'B' ? pts : curB
    setLiveEngine(adoptActiveScores(e, a, b))
  }

  const connect = async (side) => {
    logDiag(`play ${side}`, 'connect: requesting board…')
    try {
      const handle = await connectBoard({
        label: side,
        onButton: (action) => {
          logDiag(`play ${side}`, `button → ${action}`)
          if (action === 'point') point(side)
          else deduct(side)
        },
        onStatus: (s) => setStatus((st) => ({ ...st, [side]: s })),
        onStats: (s) => setBoardStats((bs) => ({ ...bs, [side]: s })),
        onReconnect: reconcileFromBoard(side)
      })
      connRef.current[side] = handle
      setStatus((st) => ({ ...st, [side]: 'connected' }))
      logDiag(`play ${side}`, `connected to "${handle.name}"`)
      // BLE permission is granted now, so it's safe to start the background
      // foreground service (keeps the link alive with the screen off).
      startBackground()
      // bring the freshly connected board up to date right away
      const e = getState().liveGame?.engine
      if (e) {
        const [sa, sb] = activeScore(e)
        handle.writeScore(side === 'A' ? sa : sb, side === 'A' ? sb : sa, bleStatus(e))
      }
    } catch (e) {
      setStatus((st) => ({ ...st, [side]: 'idle' }))
      logDiag(`play ${side}`, `connect failed: ${e?.name || ''} ${e?.message || e}`)
      if (e?.name !== 'NotFoundError') alert(`Could not connect Board ${side}: ${e.message}`)
    }
  }

  /* ---- sync boards: score + status (overtime / match over / game over) ---- */
  const [liveA, liveB] = engine ? activeScore(engine) : [0, 0]
  const stat = engine ? bleStatus(engine) : 0
  useEffect(() => {
    connRef.current.A?.writeScore(liveA, liveB, stat)
    connRef.current.B?.writeScore(liveB, liveA, stat)
  }, [liveA, liveB, stat])

  useEffect(() => {
    if (engine?.phase === 'matchOver') matchOverAt.current = Date.now()
  }, [engine?.phase])

  // spoken announcements: diff the engine each change and say what happened
  const prevEngineRef = useRef(null)
  useEffect(() => {
    const g = engine
    const prev = prevEngineRef.current
    prevEngineRef.current = g
    if (!g || !prev || !isTtsEnabled() || !live) return

    const s = getState()
    const nameOf = (id) => s.teams.find((t) => t.id === id)?.name
    const labelA = nameOf(live.teamAId) || 'Team A'
    const labelB = nameOf(live.teamBId) || 'Team B'

    if (g.phase === 'done' && prev.phase !== 'done') {
      announceWin(g.winner === 'A' ? labelA : labelB)
    } else if (g.phase === 'matchOver' && prev.phase !== 'matchOver') {
      announceMatchOver(g.lastLegWinner === 'A' ? labelA : labelB)
    } else if (!prev.ot && g.ot) {
      announceOvertime()
    } else if (prev.phase !== 'finalLeg' && g.phase === 'finalLeg') {
      announceFinalLeg()
    } else {
      const [pa, pb] = activeScore(prev)
      const [na, nb] = activeScore(g)
      if (na !== pa) announceScore(labelA, na)
      else if (nb !== pb) announceScore(labelB, nb)
    }
  }, [engine, live])

  // disconnect boards when leaving the screen (the game itself stays in the store)
  useEffect(() => () => {
    connRef.current.A?.disconnect()
    connRef.current.B?.disconnect()
  }, [])

  if (!live) return <Navigate to="/new-game" replace />

  const teamById = Object.fromEntries(state.teams.map((t) => [t.id, t]))
  const playerById = Object.fromEntries(state.players.map((p) => [p.id, p]))
  const teamA = teamById[live.teamAId]
  const teamB = teamById[live.teamBId]
  const labelA = teamA?.name || 'Team A'
  const labelB = teamB?.name || 'Team B'
  const labelOf = (side) => (side === 'A' ? labelA : labelB)

  const renameTeam = (side) => {
    const t = side === 'A' ? teamA : teamB
    if (!t) return
    const name = prompt('Rename team', t.name)
    if (name && name.trim()) updateTeam(t.id, { name: name.trim() })
  }

  const done = isDone(engine)
  const matchNo = currentMatchNumber(engine)
  const matchOver = engine.phase === 'matchOver'
  const allPlayers = [...(teamA?.playerIds || []), ...(teamB?.playerIds || [])]

  const save = () => {
    finishLiveGame({
      matches: engine.matches,
      finalLeg: engine.finalLeg,
      mvpPlayerId: mvp
    })
    const d = new Date(live.dateTime)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    navigate(`/event/${key}`)
  }

  const abandon = () => {
    if (confirm('Abandon this game? Nothing will be saved.')) {
      clearLiveGame()
      navigate('/new-game')
    }
  }

  const title = done
    ? 'Final'
    : matchOver
      ? `Match ${matchNo} over`
      : engine.phase === 'finalLeg'
        ? 'Final leg'
        : `Match ${matchNo}`

  return (
    <>
      <header className="header">
        <button className="back" onClick={() => navigate('/')}>←</button>
        <h1>{title}</h1>
        {TTS_SUPPORTED && (
          <button
            className="back"
            title={tts ? 'Mute announcements' : 'Speak score & events'}
            onClick={() => {
              const on = !tts
              setTts(on)
              setTtsEnabled(on) // this tap is the gesture that unlocks speech
            }}
          >
            {tts ? '🔊' : '🔈'}
          </button>
        )}
      </header>
      <main className="content">
        {/* legs tally */}
        <div className="card">
          <div className="row">
            <strong className="grow">Legs (best of {LEGS_TO_WIN * 2 - 1})</strong>
            <span className="pill win">{labelA} {engine.legsA}</span>
            <span className="vs">–</span>
            <span className="pill win">{engine.legsB} {labelB}</span>
          </div>
        </div>

        {/* match-over interstitial: this is what the players look for */}
        {matchOver && (
          <div className="card match-over">
            <h2>🏁 Match {matchNo} over</h2>
            <p>
              <strong>{labelOf(engine.lastLegWinner)}</strong> take the leg ·{' '}
              legs {engine.legsA}–{engine.legsB}
            </p>
            <button className="btn block" onClick={startNext}>
              {engine.legsA === 2 && engine.legsB === 2
                ? '⚡ Start final leg'
                : `Start match ${matchNo + 1}`}
            </button>
            <p className="muted" style={{ marginBottom: 0 }}>
              …or press either board button.
            </p>
          </div>
        )}

        {/* the two sides */}
        <div className="live-grid">
          <SidePanel
            label={labelA} side="A" score={liveA} ot={engine.ot && engine.phase !== 'finalLeg'}
            frozen={done || matchOver} winner={engine.winner} status={status.A}
            onPoint={() => point('A')} onDeduct={() => deduct('A')}
            onConnect={() => connect('A')} onRename={() => renameTeam('A')}
          />
          <SidePanel
            label={labelB} side="B" score={liveB} ot={engine.ot && engine.phase !== 'finalLeg'}
            frozen={done || matchOver} winner={engine.winner} status={status.B}
            onPoint={() => point('B')} onDeduct={() => deduct('B')}
            onConnect={() => connect('B')} onRename={() => renameTeam('B')}
          />
        </div>

        <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
          <button className="btn secondary small" onClick={undo} disabled={history.length === 0}>
            ↶ Undo
          </button>
          {engine.ot && engine.phase === 'match' && (
            <span className="pill ot">Overtime · first to 3, win by 2</span>
          )}
          {engine.phase === 'finalLeg' && (
            <span className="pill ot">2–2 decider · first to 3, win by 2</span>
          )}
        </div>

        {!BLE_SUPPORTED && (
          <p className="muted" style={{ textAlign: 'center' }}>
            ESP buttons need Chrome on Android/desktop — scoring on screen works everywhere.
          </p>
        )}

        {/* finished matches so far */}
        {engine.matches.length > 0 && (
          <div className="card">
            <div className="score-line">
              {engine.matches.map((m, j) => {
                const w = matchWinner(m)
                return (
                  <span key={j} className={`pill ${m.overtime ? 'ot' : ''}`}>
                    {m.scoreA}–{m.scoreB}
                    {m.overtime && ` (OT ${m.overtime.scoreA}–${m.overtime.scoreB})`}
                    {w && ` ${w === 'A' ? '▲' : '▼'}`}
                  </span>
                )
              })}
              {engine.finalLeg && (
                <span className="pill ot">Final leg {engine.finalLeg.scoreA}–{engine.finalLeg.scoreB}</span>
              )}
            </div>
          </div>
        )}

        {/* step 3: finish — MVP + save to history/stats */}
        {done && (
          <>
            <div className="card match-over">
              <h2>🏆 {labelOf(engine.winner)} win the game</h2>
              <p className="muted">Legs {engine.legsA}–{engine.legsB}</p>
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
                          key={pid} type="button"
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
            <button className="btn block" onClick={save}>Save game & see stats</button>
          </>
        )}

        <div className="divider" />
        <button className="btn danger small" onClick={abandon}>
          🗑️ Abandon game
        </button>

        <DiagnosticsPanel boardStats={boardStats} status={status} />
      </main>
    </>
  )
}

/*
 * Live BLE diagnostics. Always recording (see diag.js); this just shows it. The
 * point is to stop guessing: reproduce a drop, read the board-reported health
 * (RSSI, heap, the LAST DISCONNECT REASON the board saved), and copy the log out.
 */
function DiagnosticsPanel({ boardStats, status }) {
  useSyncExternalStore(subscribeDiag, getDiagVersion) // re-render on each new log line
  const [copied, setCopied] = useState(false)
  const [open, setOpen] = useState(false)

  // Only stringify the log when the panel is actually open — during a rapid-click
  // storm this would otherwise run on every log line and add jank of its own.
  const display = open ? getDiag().slice(-300).map(formatEntry).reverse().join('\n') : ''

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatDiag())
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      logDiag('diag', 'clipboard blocked — select the log text below to copy manually')
    }
  }

  const health = (side) => {
    const s = boardStats[side]
    if (!s) return null
    const badReset = s.resetReason === 4 || s.resetReason === 6 || s.resetReason === 9
    return (
      <div key={side} className="diag-health">
        <strong>Board {side}</strong> ({status[side]}): heap {s.freeHeapKb}KiB · up {s.uptimeS}s ·
        conn#{s.connCount} · events {s.eventsGenerated} · notifyFail {s.notifyFail} · dropped{' '}
        {s.eventsDropped}
        <br />
        last reset:{' '}
        <span className={badReset ? 'diag-warn' : ''}>{decodeResetReason(s.resetReason)}</span>
        {s.lastDiscCode ? (
          <>
            {' '}· <span className="diag-warn">last drop: {decodeDiscReason(s.lastDiscCode)}</span>
          </>
        ) : null}
      </div>
    )
  }

  return (
    <details className="card diag" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>🔧 Diagnostics</summary>
      <p className="muted" style={{ marginTop: 8 }}>
        Live BLE log (newest first). Reproduce the drop, then <strong>Copy log</strong> and paste it back.
      </p>
      {health('A')}
      {health('B')}
      <textarea className="diag-log" readOnly value={display} />
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <button className="btn secondary small" onClick={copy}>
          {copied ? '✓ Copied' : '📋 Copy log'}
        </button>
        <button className="btn secondary small" onClick={clearDiag}>
          Clear
        </button>
      </div>
    </details>
  )
}

function SidePanel({ label, score, ot, frozen, winner, status, side, onPoint, onDeduct, onConnect, onRename }) {
  const isWinner = winner === side
  return (
    <div className={`card live-side ${isWinner ? 'live-win' : ''}`}>
      <div className="row" style={{ gap: 6 }}>
        <strong
          className="grow team-name"
          style={{ fontSize: 15 }}
          title="Tap to rename"
          onClick={onRename}
        >
          {label} ✏️
        </strong>
        <BoardBadge status={status} onConnect={onConnect} />
      </div>
      <div className={`live-score ${ot ? 'ot' : ''}`}>{score}</div>
      {!frozen && (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn block live-plus" onClick={onPoint}>+1</button>
          <button className="btn secondary small" onClick={onDeduct}>−1</button>
        </div>
      )}
    </div>
  )
}

function BoardBadge({ status, onConnect }) {
  if (!BLE_SUPPORTED) return null
  if (status === 'connected')
    return <span className="pill win" title="Board connected">🔵 board</span>
  if (status === 'connecting')
    return <span className="pill">connecting…</span>
  if (status === 'reconnecting')
    return <span className="pill ot" title="Link dropped — retrying">🔄 reconnecting…</span>
  return (
    <button className="chip" type="button" onClick={onConnect}>
      🔗 Connect board
    </button>
  )
}
