/*
 * Bluetooth bridge to the ESP32 button boards.
 *
 * One interface, two backends chosen at runtime:
 *   - Web Bluetooth (navigator.bluetooth) when running in a browser.
 *   - The native @capacitor-community/bluetooth-le plugin when running inside
 *     the Capacitor Android app (so BLE keeps working in the background).
 *
 * Service 5f1d0001-… holds:
 *   EVENT (notify) board -> app: 1 byte, 1 = point (short), 2 = deduct (long)
 *   SCORE (read+write) [thisSideScore, opponentScore, status]
 *   STATS (read+notify) diagnostics — counters, last disconnect reason, heap,
 *     uptime, RSSI, connection count (see firmware main.rs for the byte layout).
 *
 * Every state change and error is written to the diagnostics log (diag.js) — the
 * old code swallowed errors in empty catch blocks, which is exactly why a drop
 * was impossible to diagnose. Connections are self-healing: after a drop we
 * silently reconnect (no chooser) until disconnect() is called.
 */

import { logDiag, decodeDiscReason, decodeResetReason } from './diag.js'

export const SERVICE_UUID = '5f1d0001-7c9e-4b1a-9b3a-1c2d3e4f5a60'
export const EVENT_CHAR_UUID = '5f1d0002-7c9e-4b1a-9b3a-1c2d3e4f5a60'
export const SCORE_CHAR_UUID = '5f1d0003-7c9e-4b1a-9b3a-1c2d3e4f5a60'
export const STATS_CHAR_UUID = '5f1d0004-7c9e-4b1a-9b3a-1c2d3e4f5a60'

const RECONNECT_DELAY_MS = 1500

const isNative = () =>
  typeof window !== 'undefined' &&
  !!window.Capacitor &&
  typeof window.Capacitor.isNativePlatform === 'function' &&
  window.Capacitor.isNativePlatform()

export const BLE_SUPPORTED =
  isNative() || (typeof navigator !== 'undefined' && !!navigator.bluetooth)

const clampByte = (n) => Math.max(0, Math.min(255, Math.round(n || 0)))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Turn any thrown thing into a useful one-line description for the log. */
const errStr = (e) => {
  if (!e) return 'unknown error'
  const code = e.code != null ? ` code=${e.code}` : ''
  const name = e.name ? `${e.name}: ` : ''
  return `${name}${e.message || e}` + code
}

/**
 * Parse the 22-byte STATS payload (little-endian) the board reports. Takes the
 * DataView both BLE backends already hand us (avoids a byteOffset foot-gun).
 */
function parseStats(dv) {
  if (!dv || dv.byteLength < 22) return null
  return {
    eventsGenerated: dv.getUint16(0, true),
    notifyOk: dv.getUint16(2, true),
    notifyFail: dv.getUint16(4, true),
    eventsDropped: dv.getUint16(6, true),
    lastDiscCode: dv.getUint32(8, true),
    freeHeapKb: dv.getUint16(12, true),
    uptimeS: dv.getUint32(14, true),
    resetReason: dv.getUint8(18),
    connCount: dv.getUint16(20, true)
  }
}

const summarizeStats = (s) =>
  `events=${s.eventsGenerated} notifyOk=${s.notifyOk} notifyFail=${s.notifyFail} ` +
  `dropped=${s.eventsDropped} heap=${s.freeHeapKb}KiB up=${s.uptimeS}s ` +
  `conn#${s.connCount} reset=${s.resetReason}`

/**
 * Prompt the user to pick a board, connect, and keep the link alive.
 * @returns handle { name, writeScore(mine,opp,status), readScore()->number|null,
 *                   readStats()->object|null, disconnect() }
 */
export async function connectBoard({ onButton, onStatus, onReconnect, onStats, label } = {}) {
  if (!BLE_SUPPORTED) throw new Error('Bluetooth is not available here.')
  const tag = `ble ${label || '?'}`
  logDiag(tag, `connectBoard() backend=${isNative() ? 'native' : 'web'}`)
  const ops = isNative() ? await nativeOps(tag) : await webOps(tag)
  logDiag(tag, `picked board "${ops.name}"`)
  return runBoard(ops, { onButton, onStatus, onReconnect, onStats, tag })
}

/* ---- backend-agnostic connection lifecycle + reconnect loop ---- */

async function runBoard(ops, { onButton, onStatus, onReconnect, onStats, tag }) {
  let io = null // { write, read, readStats } for the live link
  let stopped = false
  let reconnecting = false
  let lastScore = null // re-sent after every (re)connect
  let prevStats = null // for delta detection
  let lastBeat = 0 // throttle for the stats heartbeat log

  // Coalesce score writes: rapid scoring would otherwise fire one GATT write per
  // point to each board, flooding the link. Keep at most one write in flight and
  // always converge to the newest value, so a burst collapses to ~one write.
  let writing = false
  let pendingWrite = null
  const flushWrites = async () => {
    if (writing) return
    writing = true
    while (io && pendingWrite) {
      const bytes = pendingWrite
      pendingWrite = null
      try {
        await io.write(bytes)
      } catch (e) {
        logDiag(tag, `score write failed: ${errStr(e)}`)
        break // dropped; the reconnect loop resends lastScore
      }
    }
    writing = false
  }

  const onEvent = (action) => onButton?.(action)

  // Board-reported diagnostics: log anomalies (congestion, drops, reboots, the
  // last disconnect reason) and forward the parsed stats to the UI.
  const handleStats = (s) => {
    if (!s) return
    const p = prevStats
    const now = Date.now()
    if (!p) {
      logDiag(tag, `stats: ${summarizeStats(s)}`)
      logDiag(tag, `board last reset: ${decodeResetReason(s.resetReason)}`)
      if (s.lastDiscCode) logDiag(tag, `board's last disconnect: ${decodeDiscReason(s.lastDiscCode)}`)
      lastBeat = now
    } else {
      // A reboot is the key signal — and the reset reason names its cause.
      if (s.connCount !== p.connCount || s.uptimeS < p.uptimeS)
        logDiag(tag, `⚠ board REBOOTED (conn#${p.connCount}→${s.connCount}, up=${s.uptimeS}s) — cause: ${decodeResetReason(s.resetReason)}`)
      if (s.notifyFail > p.notifyFail)
        logDiag(tag, `⚠ notify failures +${s.notifyFail - p.notifyFail} (congestion); ${summarizeStats(s)}`)
      if (s.eventsDropped > p.eventsDropped)
        logDiag(tag, `⚠ events DROPPED +${s.eventsDropped - p.eventsDropped} (queue full)`)
      if (s.lastDiscCode !== p.lastDiscCode && s.lastDiscCode)
        logDiag(tag, `board reports last disconnect: ${decodeDiscReason(s.lastDiscCode)}`)
      if (now - lastBeat > 5000) {
        logDiag(tag, `stats: ${summarizeStats(s)}`) // heartbeat, so the timeline is visible
        lastBeat = now
      }
    }
    prevStats = s
    onStats?.(s)
  }

  const tryConnect = async (kind) => {
    logDiag(tag, `${kind} — opening GATT…`)
    io = await ops.connect(onEvent, onDrop, handleStats)
    logDiag(tag, `${kind} — GATT open`)
    // Read diagnostics immediately so we capture WHY the previous link dropped.
    try {
      const s = await io.readStats()
      if (s) {
        prevStats = null // force a full log line on first stats
        handleStats(s)
      }
    } catch (e) {
      logDiag(tag, `stats unavailable (old firmware?): ${errStr(e)}`)
    }
    if (lastScore && io) {
      try {
        await io.write(lastScore)
      } catch (e) {
        logDiag(tag, `initial score resend failed: ${errStr(e)}`)
      }
    }
  }

  const reconnectLoop = async () => {
    if (reconnecting) return
    reconnecting = true
    let attempt = 0
    while (!stopped) {
      attempt++
      onStatus?.('reconnecting')
      try {
        await tryConnect(`reconnect attempt ${attempt}`)
        onStatus?.('connected')
        logDiag(tag, `reconnected after ${attempt} attempt(s)`)
        onReconnect?.()
        break
      } catch (e) {
        logDiag(tag, `reconnect attempt ${attempt} failed: ${errStr(e)}`)
        await sleep(RECONNECT_DELAY_MS)
      }
    }
    reconnecting = false
  }

  function onDrop() {
    io = null
    logDiag(tag, stopped ? 'disconnected (by app)' : '⚠ link dropped — will auto-reconnect')
    if (stopped) {
      onStatus?.('disconnected')
      return
    }
    reconnectLoop()
  }

  onStatus?.('connecting')
  await tryConnect('first connect') // let failures reject so the UI can report them
  onStatus?.('connected')

  return {
    name: ops.name,
    writeScore: (mine, opp, status = 0) => {
      lastScore = new Uint8Array([clampByte(mine), clampByte(opp), clampByte(status)])
      pendingWrite = lastScore
      flushWrites()
    },
    readScore: async () => {
      if (!io) return null
      try {
        const bytes = await io.read()
        return bytes && bytes.length > 0 ? bytes[0] : null
      } catch (e) {
        logDiag(tag, `score read failed: ${errStr(e)}`)
        return null
      }
    },
    readStats: async () => {
      if (!io) return null
      try {
        return await io.readStats()
      } catch {
        return null
      }
    },
    disconnect: () => {
      stopped = true
      logDiag(tag, 'disconnect() requested by app')
      ops.disconnect?.()
    }
  }
}

/* ---- Web Bluetooth backend ---- */

async function webOps(tag) {
  const device = await navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: 'WaterBall' }],
    optionalServices: [SERVICE_UUID]
  })

  let dropCb = null
  device.addEventListener('gattserverdisconnected', () => dropCb?.())

  return {
    name: device.name || 'WaterBall',
    connect: async (onEvent, onDrop, onStats) => {
      dropCb = onDrop
      const server = await device.gatt.connect()
      const service = await server.getPrimaryService(SERVICE_UUID)

      const eventChar = await service.getCharacteristic(EVENT_CHAR_UUID)
      await eventChar.startNotifications()
      eventChar.addEventListener('characteristicvaluechanged', (e) => {
        const v = e.target.value
        if (!v || v.byteLength === 0) return
        const code = v.getUint8(0)
        if (code === 1) onEvent('point')
        else if (code === 2) onEvent('deduct')
      })

      // Diagnostics char is optional (older firmware won't have it).
      let statsChar = null
      try {
        statsChar = await service.getCharacteristic(STATS_CHAR_UUID)
        await statsChar.startNotifications()
        statsChar.addEventListener('characteristicvaluechanged', (e) =>
          onStats?.(parseStats(e.target.value))
        )
      } catch (e) {
        logDiag(tag, `no STATS characteristic: ${errStr(e)}`)
      }

      const scoreChar = await service.getCharacteristic(SCORE_CHAR_UUID)
      return {
        write: (bytes) => scoreChar.writeValue(bytes),
        read: async () => new Uint8Array((await scoreChar.readValue()).buffer),
        readStats: async () => (statsChar ? parseStats(await statsChar.readValue()) : null)
      }
    },
    disconnect: () => {
      try {
        device.gatt?.disconnect()
      } catch {
        /* ignore */
      }
    }
  }
}

/* ---- Native (Capacitor) backend ---- */

async function nativeOps(tag) {
  const { BleClient } = await import('@capacitor-community/bluetooth-le')
  await BleClient.initialize({ androidNeverForLocation: true })

  const device = await BleClient.requestDevice({
    namePrefix: 'WaterBall',
    optionalServices: [SERVICE_UUID]
  })
  const id = device.deviceId

  return {
    name: device.name || 'WaterBall',
    connect: async (onEvent, onDrop, onStats) => {
      // Release any half-open GATT from a dropped link before (re)connecting.
      // Without this, Android usually fails the next connect with status 133 —
      // which is why auto-reconnect stalled while a manual re-pick (a fresh
      // scan) worked. Harmless no-op on the very first connect.
      try {
        await BleClient.disconnect(id)
        await sleep(300) // let the stack settle after closing the old GATT
      } catch {
        /* nothing to clean up */
      }
      await BleClient.connect(id, () => onDrop?.())
      await BleClient.startNotifications(id, SERVICE_UUID, EVENT_CHAR_UUID, (value) => {
        if (!value || value.byteLength === 0) return
        const code = value.getUint8(0)
        if (code === 1) onEvent('point')
        else if (code === 2) onEvent('deduct')
      })

      // Diagnostics char is optional (older firmware won't have it).
      let hasStats = false
      try {
        await BleClient.startNotifications(id, SERVICE_UUID, STATS_CHAR_UUID, (value) =>
          onStats?.(parseStats(value))
        )
        hasStats = true
      } catch (e) {
        logDiag(tag, `no STATS characteristic: ${errStr(e)}`)
      }

      return {
        write: (bytes) =>
          BleClient.write(id, SERVICE_UUID, SCORE_CHAR_UUID, new DataView(bytes.buffer)),
        read: async () =>
          new Uint8Array((await BleClient.read(id, SERVICE_UUID, SCORE_CHAR_UUID)).buffer),
        readStats: async () =>
          hasStats ? parseStats(await BleClient.read(id, SERVICE_UUID, STATS_CHAR_UUID)) : null
      }
    },
    disconnect: async () => {
      try {
        await BleClient.disconnect(id)
      } catch {
        /* ignore */
      }
    }
  }
}
