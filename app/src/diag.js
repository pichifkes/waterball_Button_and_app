/*
 * Diagnostics log — an always-on ring buffer so we can SEE what the BLE link is
 * doing instead of guessing. Every BLE state change, error and board-reported
 * stat lands here (see ble.js). It survives a crash/reload (persisted to
 * localStorage) and the Play screen can show it live and copy it out.
 *
 * Deliberately framework-agnostic: React subscribes via subscribeDiag + a
 * version counter (getDiagVersion) so it re-renders on each new entry.
 */

const MAX = 800
const PKEY = 'waterball.diag.v1'

let entries = []
let version = 0
const listeners = new Set()

// On load, keep the previous session's log so a crash is still visible after the
// WebView reloads — then mark a fresh session boundary.
try {
  const raw = localStorage.getItem(PKEY)
  if (raw) {
    const prev = JSON.parse(raw)
    if (Array.isArray(prev) && prev.length) {
      entries = prev.slice(-MAX)
      entries.push({ t: Date.now(), tag: 'diag', msg: '──── previous session above · new session ────' })
    }
  }
} catch {
  /* ignore corrupt log */
}

let dirty = false
function schedulePersist() {
  dirty = true
}
if (typeof window !== 'undefined') {
  // Flush on a timer (cheap) and whenever the app is backgrounded/killed.
  setInterval(() => {
    if (!dirty) return
    dirty = false
    try {
      localStorage.setItem(PKEY, JSON.stringify(entries.slice(-MAX)))
    } catch {
      /* quota / private mode — keep going in memory */
    }
  }, 1500)
  const flushNow = () => {
    try {
      localStorage.setItem(PKEY, JSON.stringify(entries.slice(-MAX)))
    } catch {
      /* ignore */
    }
  }
  window.addEventListener('pagehide', flushNow)
  document.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushNow()
  })
}

export function logDiag(tag, msg) {
  const entry = { t: Date.now(), tag: String(tag), msg: String(msg) }
  entries.push(entry)
  if (entries.length > MAX) entries = entries.slice(-MAX)
  version++
  schedulePersist()
  // Mirror to the console too, so `adb logcat` / chrome://inspect also catches it.
  try {
    console.log(`[${entry.tag}] ${entry.msg}`)
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l())
}

export function getDiag() {
  return entries
}

export function getDiagVersion() {
  return version
}

export function subscribeDiag(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function clearDiag() {
  entries = []
  version++
  try {
    localStorage.removeItem(PKEY)
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l())
}

const pad = (n, w = 2) => String(n).padStart(w, '0')
function stamp(t) {
  const d = new Date(t)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

export function formatEntry(e) {
  return `${stamp(e.t)} [${e.tag}] ${e.msg}`
}

/** The whole log as plain text, ready to copy/paste back for diagnosis. */
export function formatDiag() {
  return entries.map(formatEntry).join('\n')
}

/**
 * Human-readable BLE disconnect reason from the board's last_disc_code.
 * NimBLE reports HCI reasons in the 0x200..0x300 band (BLE_HS_ERR_HCI_BASE).
 */
export function decodeDiscReason(code) {
  if (!code) return 'none'
  const hci = code >= 0x200 && code < 0x300 ? code - 0x200 : null
  const map = {
    0x08: 'supervision timeout — link lost (RF/interference, board stall, or out of range)',
    0x13: 'peer ended connection (the phone closed the link)',
    0x16: 'local host ended connection (the board closed the link)',
    0x05: 'authentication failure',
    0x1f: 'unspecified error',
    0x22: 'LMP response timeout',
    0x28: 'instant passed',
    0x3d: 'connection terminated due to MIC failure',
    0x3e: 'failed to establish connection'
  }
  if (hci != null) return `HCI 0x${hci.toString(16).padStart(2, '0')} — ${map[hci] || 'see Bluetooth HCI error codes'}`
  return `code 0x${code.toString(16)}`
}

/** Human-readable esp_reset_reason() — the board's last reset cause. */
export function decodeResetReason(code) {
  const map = {
    0: 'unknown',
    1: 'power-on / rail collapsed — normal at first boot, but mid-game it means the supply dipped',
    2: 'external pin',
    3: 'software restart',
    4: 'PANIC/abort — software crash, assert, or stack overflow',
    5: 'interrupt watchdog',
    6: 'task watchdog — a task hung',
    7: 'other watchdog',
    8: 'deep-sleep wake',
    9: 'BROWNOUT — supply voltage dipped (power/cable/radio current)',
    10: 'SDIO'
  }
  return `${map[code] || 'code ' + code} (${code})`
}
