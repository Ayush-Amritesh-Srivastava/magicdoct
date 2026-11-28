/**
 * React hooks over the Web Speech APIs.
 *
 * useSpeechSynthesis — reads assistant messages aloud (voice mode). Chrome
 * silently stalls long utterances, so a light resume pulse keeps longer
 * answers flowing; the pulse is always cleared on end, cancel, and unmount.
 *
 * useSpeechRecognition — PUSH-TO-TALK capture (Google-backed browser STT):
 *
 *   tap Speak → talk for as long as you like → tap Stop → the WHOLE
 *   transcript is committed at once, exactly like a typed message.
 *
 * The capture NEVER ends on its own while words are coming in — Chrome's
 * quiet auto-send and the hands-free reopen loop are gone by design. Two
 * things can end a capture: an explicit Stop tap, or IDLE_TIMEOUT_MS (15s)
 * of silence after the last heard word, which commits whatever was captured
 * (or says so honestly when nothing was). If Chrome ends a session on its
 * own mid-capture, the run restarts silently instead of cutting the user
 * off. Nothing is stored — only the committed text reaches the chat API,
 * after a light offline cleanup (fillers, known medical misspellings).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getRecognitionCtor,
  hasDevanagari,
  isSttSupported,
  isTtsSupported,
  normalizeTranscript,
  pickVoice,
  transliterateDevanagari,
  ttsLangsFor,
  type RecognitionEventLike,
  type RecognitionLike,
} from './speech'

/** Chrome needs a beat before a fresh recognition start won't throw. */
const RESTART_DELAY_MS = 350
/**
 * How long a capture stays open without hearing a single new word before it
 * ends on its own: commits what was captured, or says nothing was heard.
 */
const IDLE_TIMEOUT_MS = 15_000
/**
 * Spontaneous Chrome session ends tolerated while the user is still
 * capturing (each run only ends early when results stop arriving, so this
 * budget is reset by every word — it only bounds a broken recogniser).
 */
const MAX_SPONTANEOUS_RESTARTS = 6

export function useSpeechSynthesis() {
  const tickRef = useRef<number | null>(null)
  /** Identifies the utterance that is allowed to fire its onEnd callback. */
  const seqRef = useRef(0)

  const clearTick = useCallback(() => {
    if (tickRef.current !== null) {
      window.clearInterval(tickRef.current)
      tickRef.current = null
    }
  }, [])

  // Trigger the async voice-list population on mount.
  useEffect(() => {
    if (!isTtsSupported()) return
    const synth = window.speechSynthesis
    synth.getVoices()
    const onChange = () => synth.getVoices()
    synth.addEventListener('voiceschanged', onChange)
    return () => synth.removeEventListener('voiceschanged', onChange)
  }, [])

  const cancel = useCallback(() => {
    seqRef.current++ // a cancelled utterance must never fire its onEnd
    clearTick()
    if (isTtsSupported()) window.speechSynthesis.cancel()
  }, [clearTick])

  const speak = useCallback(
    (text: string, langs: readonly string[], onEnd?: () => void) => {
      if (!isTtsSupported() || !text.trim()) {
        // Nothing will be spoken — don't leave the caller (e.g. the listening
        // loop) waiting for an onEnd that can never come.
        onEnd?.()
        return
      }
      const synth = window.speechSynthesis
      const seq = ++seqRef.current
      const finished = () => {
        clearTick()
        // Only the current (non-superseded) utterance resumes the caller.
        if (seq === seqRef.current) onEnd?.()
      }
      clearTick()
      synth.cancel()
      try {
        // Prefer a voice for the interview language; when the device has
        // none (e.g. Hindi never installed on this Windows), fall back to an
        // English reader instead of letting the engine silently pick one.
        const voices = synth.getVoices()
        const voice = pickVoice(voices, langs) ?? pickVoice(voices, ttsLangsFor('en'))
        // Only a Hindi voice renders Devanagari natively — an English voice
        // mangles it. Reading phonetic Latin instead ("बुखार" → "bukhaar")
        // keeps Hindi words recognisable in the spoken reply.
        const canReadDevanagari = voice !== null && voice.lang.toLowerCase().startsWith('hi')
        const spoken = !canReadDevanagari && hasDevanagari(text) ? transliterateDevanagari(text) : text
        const utterance = new SpeechSynthesisUtterance(spoken)
        utterance.lang = voice?.lang ?? langs[0] ?? 'en'
        if (voice) utterance.voice = voice
        utterance.onend = finished
        utterance.onerror = finished
        // Chrome workaround: utterances longer than ~15s stall unless the
        // synth gets an occasional pause/resume pulse while speaking.
        tickRef.current = window.setInterval(() => {
          if (synth.speaking) {
            synth.pause()
            synth.resume()
          }
        }, 8000)
        synth.speak(utterance)
      } catch {
        clearTick() // speech is an enhancement — never break the chat on it
        if (seq === seqRef.current) onEnd?.()
      }
    },
    [clearTick],
  )

  // Stop any reading when the component goes away.
  useEffect(
    () => () => {
      seqRef.current++
      clearTick()
      if (isTtsSupported()) window.speechSynthesis.cancel()
    },
    [clearTick],
  )

  return { speak, cancel }
}

export interface SpeechRecognitionController {
  supported: boolean
  /** True while a capture is open (between a Speak tap and Stop/timeout). */
  listening: boolean
  /** Live transcript (final so far + interim) shown while listening. */
  interim: string
  error: string | null
  /** Tap "Speak": open a capture and start recognising. */
  start: () => void
  /** Tap "Stop": close the capture and commit the WHOLE transcript. */
  stop: () => void
  /** Tap on/off depending on current state. */
  toggle: () => void
  /** End the capture WITHOUT committing (e.g. switching to text mode). */
  cancel: () => void
  clearError: () => void
}

export function useSpeechRecognition(options: {
  lang: string
  onFinal: (text: string) => void
}): SpeechRecognitionController {
  const { lang } = options
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)

  const recRef = useRef<RecognitionLike | null>(null)
  /** User intent: a capture is open from Speak until Stop/timeout/cancel. */
  const capturingRef = useRef(false)
  const finalRef = useRef('')
  /** Latest transcript exactly as the user SAW it (finals + interim). */
  const heardRef = useRef('')
  /** Set once an error is surfaced, so a later flush can never overwrite it. */
  const erroredRef = useRef(false)
  /** Set by the Stop tap — onend flushes instead of restarting. */
  const stoppedByUserRef = useRef(false)
  /** Set by the 15s idle timeout — same flush path as an explicit Stop. */
  const timedOutRef = useRef(false)
  const restartTimerRef = useRef<number | null>(null)
  /** Quiet-window timer: 15s without a new word ends the capture. */
  const idleTimerRef = useRef<number | null>(null)
  /** Spontaneous Chrome session ends used since the last heard word. */
  const restartsRef = useRef(0)
  const mountedRef = useRef(true)
  /** beginRun as a ref: the run's own onend schedules its restart. */
  const beginRunRef = useRef<(() => void) | null>(null)
  // Always call the latest callback without touching the live subscription.
  const onFinalRef = useRef(options.onFinal)
  useEffect(() => {
    onFinalRef.current = options.onFinal
  })

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current)
      restartTimerRef.current = null
    }
  }, [])

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
  }, [])

  const abortRun = useCallback(() => {
    // Detach handlers first so neither onresult nor onend can fire.
    const rec = recRef.current
    recRef.current = null
    clearRestartTimer()
    clearIdleTimer()
    if (rec) {
      rec.onresult = null
      rec.onerror = null
      rec.onend = null
      try {
        rec.abort()
      } catch {
        /* already stopped */
      }
    }
    capturingRef.current = false
    stoppedByUserRef.current = false
    timedOutRef.current = false
    restartsRef.current = 0
    finalRef.current = ''
    heardRef.current = ''
    if (mountedRef.current) {
      setListening(false)
      setInterim('')
    }
  }, [clearRestartTimer, clearIdleTimer])

  // Detach + abort on unmount.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRun()
    }
  }, [abortRun])

  /**
   * End the capture for good and hand the transcript over (or say honestly
   * that nothing was heard). Safe to call from a Stop tap, the idle
   * timeout, or a recogniser that refused to stop cleanly.
   */
  const flushCapture = useCallback(
    (reason: 'stop' | 'timeout') => {
      // What the user SAW (finals + interim) is what goes out; finalRef is
      // only the fallback for a recogniser that updated one without the other.
      const text = (heardRef.current || finalRef.current).trim()
      capturingRef.current = false
      stoppedByUserRef.current = false
      timedOutRef.current = false
      restartsRef.current = 0
      finalRef.current = ''
      heardRef.current = ''
      clearRestartTimer()
      clearIdleTimer()
      if (!mountedRef.current) return
      setListening(false)
      setInterim('')
      if (text) {
        // A light, offline cleanup of systematic recognition noise; if it
        // would erase everything, the text the user saw goes out unchanged.
        onFinalRef.current(normalizeTranscript(text, lang) || text)
      } else if (!erroredRef.current) {
        setError(
          reason === 'timeout'
            ? "We didn't catch any words in 15 seconds of silence — tap Speak and try again, or type instead."
            : "We didn't catch any words — tap the mic and speak again, or type instead.",
        )
      }
    },
    [lang, clearRestartTimer, clearIdleTimer],
  )

  /** 15s without a new word: commit, or report that nothing was heard. */
  const handleIdle = useCallback(() => {
    idleTimerRef.current = null
    if (!mountedRef.current || !capturingRef.current) return
    const rec = recRef.current
    if (rec) {
      // Let the recogniser finalise what it has; onend flushes (real Chrome
      // fires onend after stop(), and the fake recogniser does too).
      timedOutRef.current = true
      try {
        rec.stop()
      } catch {
        flushCapture('timeout')
      }
    } else {
      flushCapture('timeout')
    }
  }, [flushCapture])

  /** (Re)arm the 15s silence deadline — called on capture start and on
   * every heard word, so the timer measures silence AFTER the last word. */
  const resetIdleTimer = useCallback(() => {
    clearIdleTimer()
    if (!capturingRef.current || !mountedRef.current) return
    idleTimerRef.current = window.setTimeout(handleIdle, IDLE_TIMEOUT_MS)
  }, [clearIdleTimer, handleIdle])

  const beginRun = useCallback(() => {
    if (recRef.current || !mountedRef.current) return
    const Ctor = getRecognitionCtor()
    if (!Ctor) {
      capturingRef.current = false
      clearIdleTimer()
      if (mountedRef.current) {
        setListening(false)
        setError('Voice input is unavailable in this browser — type your answer instead.')
      }
      return
    }
    const rec = new Ctor()
    rec.lang = lang
    // Continuous: Chrome finalises phrase-by-phrase while the user keeps
    // talking; an end-of-run is a housekeeping event, never a stop signal.
    rec.continuous = true
    rec.interimResults = true

    rec.onresult = (ev: RecognitionEventLike) => {
      // Any heard word: push the silence deadline out and top the
      // spontaneous-restart budget back up.
      restartsRef.current = 0
      resetIdleTimer()
      let final = finalRef.current
      let inter = ''
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i]
        const chunk = r[0]?.transcript ?? ''
        if (r.isFinal) final = final ? `${final} ${chunk.trim()}` : chunk.trim()
        else inter += chunk
      }
      finalRef.current = final
      heardRef.current = final ? `${final} ${inter}` : inter
      if (!mountedRef.current) return
      setInterim(final ? `${final} ${inter}` : inter)
      // NO auto-send: the transcript accumulates until Stop or the idle
      // timeout. (The old quiet-commit cut answers off mid-sentence and
      // sent them without the user asking.)
    }
    rec.onerror = (ev) => {
      if (!mountedRef.current) return
      const code = ev.error
      if (code === 'aborted') return // intentional and silent (cancel/stop)
      if (code === 'no-speech') {
        // Chrome timed out on silence. The capture stays open: onend restarts
        // the run silently, and the 15s idle deadline decides when the round
        // actually ends. Never fail a user for pausing to think.
        return
      }
      erroredRef.current = true // a specific message must never be replaced
      capturingRef.current = false
      clearIdleTimer()
      setListening(false)
      setInterim('')
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setError('Microphone access is blocked — allow the microphone for this site, or type your answer instead.')
      } else if (code === 'audio-capture') {
        setError('No microphone found — type your answer instead.')
      } else if (code === 'language-not-supported') {
        setError("Speech recognition doesn't support this language here — type your answer instead.")
      } else if (code === 'network') {
        setError("Speech recognition lost its connection — check your internet, then try again or type instead.")
      } else {
        // Anything unexpected must still be visible — never fail silently.
        setError(`Voice input failed${code ? ` (${code})` : ''} — type your answer instead.`)
      }
    }
    rec.onend = () => {
      recRef.current = null
      clearRestartTimer()
      if (erroredRef.current) {
        // A hard error already explained itself — just settle the state.
        capturingRef.current = false
        clearIdleTimer()
        if (mountedRef.current) {
          setListening(false)
          setInterim('')
        }
        return
      }
      if (stoppedByUserRef.current || timedOutRef.current) {
        // Stop tap or idle timeout — hand the WHOLE transcript over.
        flushCapture(timedOutRef.current ? 'timeout' : 'stop')
        return
      }
      if (capturingRef.current && mountedRef.current) {
        // Chrome ended the session on its own while the user is still
        // recording. Keep the capture open (no auto-end) and start a fresh
        // run — the idle deadline still bounds a recogniser that never
        // produces anything.
        if (restartsRef.current >= MAX_SPONTANEOUS_RESTARTS) {
          flushCapture('timeout')
          return
        }
        restartsRef.current++
        restartTimerRef.current = window.setTimeout(() => {
          restartTimerRef.current = null
          if (mountedRef.current && capturingRef.current && !recRef.current) beginRunRef.current?.()
        }, RESTART_DELAY_MS)
        return // stay in the listening state while we wait
      }
      // The capture was cancelled — settle quietly.
      if (mountedRef.current) {
        setListening(false)
        setInterim('')
      }
    }
    recRef.current = rec
    setListening(true)
    try {
      rec.start()
    } catch {
      // A stuck recogniser must not fail silently either.
      recRef.current = null
      capturingRef.current = false
      clearIdleTimer()
      setListening(false)
      erroredRef.current = true
      if (mountedRef.current) {
        setError('Voice input could not start — type your answer instead.')
      }
    }
  }, [lang, clearIdleTimer, clearRestartTimer, flushCapture, resetIdleTimer])

  // Publish for the run's own restart scheduling (available right after render,
  // long before any recognition event can fire).
  useEffect(() => {
    beginRunRef.current = beginRun
  }, [beginRun])

  const start = useCallback(() => {
    const Ctor = getRecognitionCtor()
    if (!Ctor) {
      setError('Voice input is unavailable in this browser — type your answer instead.')
      return
    }
    if (recRef.current || capturingRef.current) return // already capturing
    capturingRef.current = true
    stoppedByUserRef.current = false
    timedOutRef.current = false
    erroredRef.current = false
    restartsRef.current = 0
    finalRef.current = ''
    heardRef.current = ''
    if (mountedRef.current) {
      setInterim('')
      setError(null)
    }
    resetIdleTimer()
    beginRun()
  }, [beginRun, resetIdleTimer])

  const stop = useCallback(() => {
    if (!capturingRef.current && !recRef.current) return // not capturing — no-op
    capturingRef.current = false
    stoppedByUserRef.current = true
    clearIdleTimer()
    const rec = recRef.current
    if (rec) {
      try {
        rec.stop() // final results flush through onend → flushCapture
      } catch {
        flushCapture('stop')
      }
    } else {
      flushCapture('stop') // between restarts — commit what we have
    }
  }, [clearIdleTimer, flushCapture])

  const toggle = useCallback(() => {
    if (capturingRef.current || recRef.current) stop()
    else start()
  }, [start, stop])

  const cancel = useCallback(() => {
    abortRun() // end the capture, discard the transcript, no commit
  }, [abortRun])

  const clearError = useCallback(() => setError(null), [])

  return {
    supported: isSttSupported(),
    listening,
    interim,
    error,
    start,
    stop,
    toggle,
    cancel,
    clearError,
  }
}
