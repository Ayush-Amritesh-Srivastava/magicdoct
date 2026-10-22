/**
 * React hooks over the Web Speech APIs.
 *
 * useSpeechSynthesis — reads assistant messages aloud (voice mode). Chrome
 * silently stalls long utterances, so a light resume pulse keeps longer
 * answers flowing; the pulse is always cleared on end, cancel, and unmount.
 * An optional `onEnd` callback fires only for the utterance that is still
 * current (never for one that was cancelled or replaced), which is how the
 * mic reopens automatically once the reply has been read out.
 *
 * useSpeechRecognition — a listening LOOP rather than one utterance per tap:
 *
 *   mic on  → capture an answer → send it like a typed message →
 *   assistant reads the reply → mic reopens → next answer …
 *
 * The loop stays engaged until the user taps the mic off (stop-and-send) or
 * a hard error occurs. Chrome also ends a run on its own after silence
 * (`no-speech`); instead of failing the user mid-answer, the round silently
 * restarts (up to 2 extra runs) and only then reports that nothing was
 * heard. Nothing is stored — only the final text reaches the chat API.
 *
 * Accuracy: runs are CONTINUOUS, so the session survives natural pauses
 * instead of being cut off mid-answer. Only FINALISED transcripts are sent —
 * provisional interim words (which keep changing while you speak and read
 * back as "wrong words") are held back until the transcript goes quiet for
 * QUIET_COMMIT_MS, giving the recogniser time to finalise across pauses.
 * Interim text is still displayed live and only reaches the send as a
 * last resort when Chrome ends a run without finalising anything.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getRecognitionCtor,
  hasDevanagari,
  isSttSupported,
  isTtsSupported,
  pickVoice,
  transliterateDevanagari,
  ttsLangsFor,
  type RecognitionEventLike,
  type RecognitionLike,
} from './speech'

/** Silent re-listens Chrome gets after a `no-speech` cut-off, per round. */
const MAX_SILENT_RESTARTS = 2
/** Chrome needs a beat before a fresh recognition start won't throw. */
const RESTART_DELAY_MS = 350
/**
 * Quiet spell after the last result before FINALISED words are committed and
 * sent. Holds the window open while answers keep streaming (any new result
 * resets it) and gives Chrome time to finalise each phrase after a pause.
 */
const QUIET_COMMIT_MS = 2000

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
  /** True while a recognition run is actively capturing audio. */
  listening: boolean
  /**
   * True while the voice conversation LOOP is engaged: the mic reopens
   * automatically after each reply, so the user can keep talking hands-free.
   */
  looping: boolean
  /** Live transcript (final so far + interim) shown while listening. */
  interim: string
  error: string | null
  /** Tap on: engage the loop and start capturing. */
  start: () => void
  /** Tap off: disengage the loop, flush and send whatever was captured. */
  stop: () => void
  /** Tap on/off depending on current state. */
  toggle: () => void
  /** Abort now, discard the transcript, KEEP the loop (reply is about to be read aloud). */
  pause: () => void
  /** Abort now, discard the transcript, disengage the loop (e.g. text mode). */
  cancel: () => void
  /** Reopen the mic — no-op unless the loop is engaged and nothing is capturing. */
  resume: () => void
  clearError: () => void
}

export function useSpeechRecognition(options: {
  lang: string
  onFinal: (text: string) => void
}): SpeechRecognitionController {
  const { lang } = options
  const [listening, setListening] = useState(false)
  const [looping, setLooping] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)

  const recRef = useRef<RecognitionLike | null>(null)
  const loopRef = useRef(false)
  const finalRef = useRef('')
  /** Latest transcript exactly as the user SAW it (finals + interim). */
  const heardRef = useRef('')
  /** Set once an error is surfaced, so onend can never overwrite it. */
  const erroredRef = useRef(false)
  /** Set when the user tapped the mic off — onend flushes instead of restarting. */
  const stoppedByUserRef = useRef(false)
  /** Set by a `no-speech` error that still has restarts left. */
  const pendingRestartRef = useRef(false)
  /** Silent restarts used in the current round. */
  const restartsRef = useRef(0)
  const restartTimerRef = useRef<number | null>(null)
  /** Quiet-window timer that commits finalised words mid-run. */
  const quietTimerRef = useRef<number | null>(null)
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

  const clearQuietTimer = useCallback(() => {
    if (quietTimerRef.current !== null) {
      window.clearTimeout(quietTimerRef.current)
      quietTimerRef.current = null
    }
  }, [])

  const abortRun = useCallback(() => {
    // Detach handlers first so neither onresult nor onend can fire.
    const rec = recRef.current
    recRef.current = null
    clearRestartTimer()
    clearQuietTimer()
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
    finalRef.current = ''
    heardRef.current = ''
    pendingRestartRef.current = false
    if (mountedRef.current) {
      setListening(false)
      setInterim('')
    }
  }, [clearRestartTimer, clearQuietTimer])

  // Detach + abort on unmount.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRun()
    }
  }, [abortRun])

  const beginRun = useCallback(() => {
    if (recRef.current || !mountedRef.current) return
    const Ctor = getRecognitionCtor()
    if (!Ctor) {
      loopRef.current = false
      if (mountedRef.current) {
        setLooping(false)
        setListening(false)
        setError('Voice input is unavailable in this browser — type your answer instead.')
      }
      return
    }
    const rec = new Ctor()
    rec.lang = lang
    // Continuous: the session survives natural pauses mid-answer instead of
    // being cut off at the first silence (Chrome finalises phrase-by-phrase
    // while you keep talking).
    rec.continuous = true
    rec.interimResults = true

    /** Commit FINALISED words after a quiet spell and close the round. */
    const commitFinals = () => {
      const text = finalRef.current.trim()
      if (!text) return // interim-only — keep listening for finalisation
      // Detach the still-running session FIRST so its onend can't send twice.
      recRef.current = null
      rec.onresult = null
      rec.onerror = null
      rec.onend = null
      try {
        rec.stop()
      } catch {
        /* already ended */
      }
      finalRef.current = ''
      heardRef.current = ''
      pendingRestartRef.current = false
      restartsRef.current = 0
      if (!mountedRef.current) return
      setListening(false)
      setInterim('')
      // Hand it over exactly like a typed message; the loop stays engaged,
      // so the mic reopens once the reply has been read aloud.
      onFinalRef.current(text)
    }

    rec.onresult = (ev: RecognitionEventLike) => {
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
      // ANY new result means the user is (still) speaking — hold the commit
      // window open. Only a QUIET spell commits, and only finalised words
      // are ever sent (interim drafts keep changing while you talk, which is
      // how recognitions used to go out as very different words).
      clearQuietTimer()
      quietTimerRef.current = window.setTimeout(() => {
        quietTimerRef.current = null
        if (mountedRef.current && recRef.current === rec) commitFinals()
      }, QUIET_COMMIT_MS)
    }
    rec.onerror = (ev) => {
      if (!mountedRef.current) return
      const code = ev.error
      if (code === 'aborted') return // intentional and silent (pause/cancel/stop)
      if (code === 'no-speech') {
        // Chrome gave up on silence mid-round. Retry silently while restarts
        // remain — cutting users off for thinking is the #1 voice annoyance.
        if (!stoppedByUserRef.current && restartsRef.current < MAX_SILENT_RESTARTS) {
          pendingRestartRef.current = true
          return
        }
        erroredRef.current = true // a specific message must never be replaced
        setError("We didn't catch that — tap the mic and speak again, or type instead.")
        return
      }
      erroredRef.current = true // a specific message must never be replaced
      // Hard failures also disengage the loop so the mic can't reopen later.
      loopRef.current = false
      if (mountedRef.current) setLooping(false)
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
      clearQuietTimer()
      // Send what the user SAW: the final results when the recogniser
      // produced them, otherwise the interim transcript — never drop it.
      const text = (finalRef.current || heardRef.current).trim()
      const pendingRestart = pendingRestartRef.current
      finalRef.current = ''
      heardRef.current = ''
      pendingRestartRef.current = false
      if (!mountedRef.current) return

      if (text) {
        // Round complete — hand it over exactly like a typed message. The
        // loop stays engaged, so the mic reopens after the reply is spoken.
        restartsRef.current = 0
        setListening(false)
        setInterim('')
        onFinalRef.current(text)
        return
      }

      if (pendingRestart && !stoppedByUserRef.current && !erroredRef.current) {
        // Silence cut the run short — keep the mic "open" and try again.
        restartsRef.current++
        restartTimerRef.current = window.setTimeout(() => {
          restartTimerRef.current = null
          if (mountedRef.current && !recRef.current) beginRunRef.current?.()
        }, RESTART_DELAY_MS)
        return // stay in the listening state while we wait
      }

      // Nothing captured: close the round. An explicit tap-off is quiet (the
      // user knows they didn't speak); a spontaneous end explains itself.
      setListening(false)
      setInterim('')
      if (!erroredRef.current && !stoppedByUserRef.current) {
        setError("We didn't catch any words — tap the mic and speak again, or type instead.")
      }
    }
    recRef.current = rec
    setListening(true)
    try {
      rec.start()
    } catch {
      // A stuck recogniser must not fail silently either.
      recRef.current = null
      setListening(false)
      erroredRef.current = true
      loopRef.current = false
      if (mountedRef.current) setLooping(false)
      setError('Voice input could not start — type your answer instead.')
    }
  }, [lang, clearQuietTimer])

  // Publish for the run's own restart scheduling (available right after render,
  // long before any recognition event can fire).
  useEffect(() => {
    beginRunRef.current = beginRun
  }, [beginRun])

  /** Fresh round: clear per-round state, announce nothing, and start capturing. */
  const beginRound = useCallback(() => {
    if (recRef.current) return // already capturing — never wipe an open round
    const Ctor = getRecognitionCtor()
    if (!Ctor) {
      setError('Voice input is unavailable in this browser — type your answer instead.')
      return
    }
    stoppedByUserRef.current = false
    erroredRef.current = false
    pendingRestartRef.current = false
    restartsRef.current = 0
    finalRef.current = ''
    heardRef.current = ''
    clearQuietTimer()
    if (mountedRef.current) {
      setInterim('')
      setError(null)
    }
    beginRun()
  }, [beginRun, clearQuietTimer])

  const start = useCallback(() => {
    const Ctor = getRecognitionCtor()
    if (!Ctor) {
      setError('Voice input is unavailable in this browser — type your answer instead.')
      return
    }
    loopRef.current = true
    if (mountedRef.current) setLooping(true)
    beginRound()
  }, [beginRound])

  const stop = useCallback(() => {
    // Tap off: end the loop. If a run is open, its onend still flushes the
    // captured text to onFinal (stop-and-send), but never restarts.
    loopRef.current = false
    if (mountedRef.current) setLooping(false)
    const rec = recRef.current
    if (rec) {
      stoppedByUserRef.current = true
      try {
        rec.stop() // final results flush through onend → onFinal
      } catch {
        abortRun()
      }
    }
  }, [abortRun])

  const toggle = useCallback(() => {
    if (recRef.current) stop()
    else start()
  }, [start, stop])

  const pause = useCallback(() => {
    // Used right before the reply is read aloud: kill the open mic so the TTS
    // isn't captured as an "answer", but keep the loop so it reopens after.
    erroredRef.current = false
    abortRun()
  }, [abortRun])

  const cancel = useCallback(() => {
    loopRef.current = false
    if (mountedRef.current) setLooping(false)
    abortRun()
  }, [abortRun])

  const resume = useCallback(() => {
    // Called when the assistant finishes speaking. Never opens the mic on its
    // own — only if the user has engaged the loop and nothing is running.
    if (!loopRef.current || recRef.current || !mountedRef.current) return
    beginRound()
  }, [beginRound])

  const clearError = useCallback(() => setError(null), [])

  return {
    supported: isSttSupported(),
    listening,
    looping,
    interim,
    error,
    start,
    stop,
    toggle,
    pause,
    cancel,
    resume,
    clearError,
  }
}
