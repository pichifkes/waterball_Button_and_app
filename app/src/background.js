/*
 * Start/stop the Android foreground service that keeps BLE alive with the
 * screen off (native app only). No-op in the browser, where the wake lock is
 * the best a web page can do.
 */
import { registerPlugin } from '@capacitor/core'

const Background = registerPlugin('Background')

const isNative = () =>
  typeof window !== 'undefined' &&
  !!window.Capacitor &&
  typeof window.Capacitor.isNativePlatform === 'function' &&
  window.Capacitor.isNativePlatform()

export async function startBackground() {
  if (!isNative()) return
  try {
    await Background.start()
  } catch {
    /* plugin missing on an old build — ignore */
  }
}

export async function stopBackground() {
  if (!isNative()) return
  try {
    await Background.stop()
  } catch {
    /* ignore */
  }
}
