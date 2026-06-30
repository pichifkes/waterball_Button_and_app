import { useEffect } from 'react'

const isNative = () =>
  typeof window !== 'undefined' &&
  !!window.Capacitor &&
  typeof window.Capacitor.isNativePlatform === 'function' &&
  window.Capacitor.isNativePlatform()

/*
 * Browser-only fallback: hold a screen wake lock so a plain Chrome tab doesn't
 * sleep mid-game (which would suspend BLE and JS). In the native app this is
 * skipped — the Android foreground service keeps the game running with the
 * screen OFF, so we must not force the display to stay on.
 */
export function useWakeLock() {
  useEffect(() => {
    if (isNative()) return
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return
    let lock = null
    let released = false

    const acquire = async () => {
      try {
        lock = await navigator.wakeLock.request('screen')
      } catch {
        /* denied (e.g. low battery) — ignore */
      }
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !released) acquire()
    }

    acquire()
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      released = true
      document.removeEventListener('visibilitychange', onVisible)
      try {
        lock?.release()
      } catch {
        /* ignore */
      }
    }
  }, [])
}
