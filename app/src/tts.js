/*
 * Spoken announcements.
 *
 * Two backends, chosen at runtime (same idea as ble.js):
 *   - Native Android TTS via @capacitor-community/text-to-speech when running
 *     inside the Capacitor app. The Web Speech API exists in the Android
 *     WebView but is effectively silent there, so the native engine is what
 *     actually makes sound in the APK.
 *   - The Web Speech API (window.speechSynthesis) in a desktop/mobile browser.
 *
 * Numbers and game events are spoken in Hebrew; team names are spoken in the
 * language they're written in (Hebrew if they contain Hebrew letters, otherwise
 * English). Because one utterance has a single language, a mixed announcement
 * (English team + Hebrew number) is queued as several utterances back-to-back.
 */

import { TextToSpeech } from '@capacitor-community/text-to-speech'
import { logDiag } from './diag.js'

const isNative = () =>
  typeof window !== 'undefined' &&
  !!window.Capacitor &&
  typeof window.Capacitor.isNativePlatform === 'function' &&
  window.Capacitor.isNativePlatform()

export const TTS_SUPPORTED =
  isNative() || (typeof window !== 'undefined' && 'speechSynthesis' in window)

const HE = 'he-IL'
const EN = 'en-US'

// Editable Hebrew phrases for game events.
export const PHRASES = {
  overtime: 'הארכה',
  finalLeg: 'מערכה מכרעת',
  matchOver: 'סוף מערכה',
  win: 'ניצחו' // spoken after the team name: "<Team> ניצחו"
}

// Hebrew cardinals in the feminine "counting" form used for scores (0–40 is
// plenty for points and legs).
const ONES_F = ['אפס', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע']
const TEENS_F = [
  'עשר', 'אחת עשרה', 'שתים עשרה', 'שלוש עשרה', 'ארבע עשרה', 'חמש עשרה',
  'שש עשרה', 'שבע עשרה', 'שמונה עשרה', 'תשע עשרה'
]
const TENS_F = ['', '', 'עשרים', 'שלושים', 'ארבעים']

export function hebrewNumber(n) {
  n = Math.max(0, Math.round(n || 0))
  if (n < 10) return ONES_F[n]
  if (n < 20) return TEENS_F[n - 10]
  if (n <= 40) {
    const tens = TENS_F[Math.floor(n / 10)]
    const ones = n % 10
    return ones === 0 ? tens : `${tens} ו${ONES_F[ones]}`
  }
  return String(n) // beyond our table — let the engine try
}

export function detectLang(text) {
  return /[֐-׿]/.test(text || '') ? HE : EN
}

let enabled = false

/* ---- native (Capacitor) TTS ----
 * Imported statically and used DIRECTLY. Never return `TextToSpeech` through a
 * Promise/await: a Capacitor plugin is a proxy that forwards every property
 * access — including `.then` — to a native call, so a Promise would treat it as
 * a thenable and invoke `TextToSpeech.then()` (which doesn't exist on Android).
 * That was the silent-TTS bug: the awaited proxy rejected before anything spoke. */

// Bumped on every new announcement (and on mute) so an in-progress sequence of
// utterances supersedes itself — our version of speechSynthesis.cancel().
let speakGen = 0

// One-time probe so the diagnostics log says exactly what the device can speak.
let probed = false
async function probeNative() {
  if (probed) return
  probed = true
  try {
    const { languages } = await TextToSpeech.getSupportedLanguages()
    const he = languages.some((l) => /^he/i.test(l))
    const en = languages.some((l) => /^en/i.test(l))
    logDiag('tts', `device TTS languages: ${languages.length} (he=${he}, en=${en})`)
    if (!he) logDiag('tts', '⚠ no Hebrew voice installed — install Hebrew TTS data on the phone')
  } catch (e) {
    logDiag('tts', `getSupportedLanguages failed: ${e?.message || e}`)
  }
}

export function setTtsEnabled(on) {
  enabled = on && TTS_SUPPORTED
  logDiag('tts', `setTtsEnabled → ${enabled} (native=${isNative()}, supported=${TTS_SUPPORTED})`)
  if (enabled) {
    if (isNative()) probeNative() // load + report what the device can actually speak
  } else {
    speakGen++ // abandon any queued native utterances
    if (isNative()) TextToSpeech.stop().catch(() => {})
    else if (TTS_SUPPORTED) window.speechSynthesis.cancel()
  }
}

export function isTtsEnabled() {
  return enabled
}

/**
 * Queue one or more spoken segments. Each segment is { text, lang } or a string
 * (treated as Hebrew). Pass { flush: true } to interrupt anything in progress.
 */
export function speak(segments, { flush = false } = {}) {
  if (!enabled || !TTS_SUPPORTED) return
  const list = (Array.isArray(segments) ? segments : [segments])
    .map((seg) => (typeof seg === 'string' ? { text: seg, lang: HE } : { text: seg.text, lang: seg.lang || HE }))
    .filter((seg) => seg.text)
  if (list.length === 0) return
  if (isNative()) speakNative(list, flush)
  else speakWeb(list, flush)
}

async function speakNative(list, flush) {
  if (!enabled) return
  const gen = ++speakGen
  logDiag('tts', `speaking: ${list.map((s) => `${s.text}[${s.lang}]`).join(' · ')}`)
  if (flush) {
    try {
      await TextToSpeech.stop()
    } catch {
      /* nothing playing */
    }
  }
  for (const seg of list) {
    if (gen !== speakGen || !enabled) return // superseded by a newer announcement, or muted
    try {
      // speak() resolves when the utterance finishes, so awaiting plays the
      // segments (team name, then number) back-to-back.
      await TextToSpeech.speak({ text: seg.text, lang: seg.lang, rate: 1.0, pitch: 1.0, volume: 1.0 })
    } catch (e) {
      logDiag('tts', `⚠ speak failed (lang=${seg.lang}): ${e?.message || e}`)
    }
  }
}

function speakWeb(list, flush) {
  const synth = window.speechSynthesis
  if (flush) synth.cancel()
  for (const seg of list) {
    const u = new SpeechSynthesisUtterance(seg.text)
    u.lang = seg.lang
    synth.speak(u)
  }
}

/* convenience builders ----------------------------------------------------- */

export function announceScore(teamName, points) {
  speak(
    [
      { text: teamName, lang: detectLang(teamName) },
      { text: hebrewNumber(points), lang: HE }
    ],
    { flush: true }
  )
}

export function announceMatchOver(teamName) {
  speak(
    [
      { text: PHRASES.matchOver, lang: HE },
      { text: teamName, lang: detectLang(teamName) }
    ],
    { flush: true }
  )
}

export function announceOvertime() {
  speak({ text: PHRASES.overtime, lang: HE }, { flush: true })
}

export function announceFinalLeg() {
  speak({ text: PHRASES.finalLeg, lang: HE }, { flush: true })
}

export function announceWin(teamName) {
  speak(
    [
      { text: teamName, lang: detectLang(teamName) },
      { text: PHRASES.win, lang: HE }
    ],
    { flush: true }
  )
}
