import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useSpeechRecognition, useSpeechSynthesis } from './useSpeech'

/**
 * jsdom ships no Web Speech API — provide a controllable fake recogniser.
 * `stop()` mimics Chrome's natural end-of-utterance (onend fires after).
 */
class FakeRecognition {
  static instances: FakeRecognition[] = []
  lang = ''
  continuous = false
  interimResults = false
  onresult: ((ev: { resultIndex: number; results: { isFinal: boolean; 0: { transcript: string } }[] }) => void) | null =
    null
  onerror: ((ev: { error?: string }) => void) | null = null
  onend: (() => void) | null = null

  constructor() {
    FakeRecognition.instances.push(this)
  }
  start() {}
  stop() {
    this.onend?.()
  }
  abort() {
    this.onend = null
  }
  emitResult(transcript: string, isFinal = true) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript } }] })
  }
  emitError(code: string) {
    this.onerror?.({ error: code })
  }
}

const last = () => FakeRecognition.instances[FakeRecognition.instances.length - 1]

function defineOn(obj: object, name: string, value: unknown) {
  Object.defineProperty(obj, name, { value, configurable: true, writable: true })
}
function removeOn(obj: object, name: string) {
  delete (obj as Record<string, unknown>)[name]
}

const setup = () => {
  const onFinal = vi.fn()
  const hook = renderHook(() => useSpeechRecognition({ lang: 'en-IN', onFinal }))
  return { onFinal, hook }
}

beforeEach(() => {
  FakeRecognition.instances = []
  defineOn(window, 'SpeechRecognition', FakeRecognition)
})

afterEach(() => {
  removeOn(window, 'SpeechRecognition')
})

describe('useSpeechRecognition (hands-free listening loop)', () => {
  it('start() engages the loop and begins capturing', () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    expect(hook.result.current.listening).toBe(true)
    expect(hook.result.current.looping).toBe(true)
    expect(FakeRecognition.instances).toHaveLength(1)
    expect(last().lang).toBe('en-IN')
    // Continuous sessions survive natural pauses mid-answer instead of being
    // cut off at the first silence.
    expect(last().continuous).toBe(true)
    hook.unmount()
  })

  it('sends finalised words on its own after a quiet pause — no stop needed', async () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('I have a fever'))
    // Provisional text is held back until the transcript goes quiet…
    expect(onFinal).not.toHaveBeenCalled()

    await waitFor(() => expect(onFinal).toHaveBeenCalledWith('I have a fever'), { timeout: 4000 })
    expect(hook.result.current.listening).toBe(false)
    expect(hook.result.current.looping).toBe(true)

    // The round closed itself; the reply's TTS end is what reopens the mic.
    act(() => hook.result.current.resume())
    expect(FakeRecognition.instances).toHaveLength(2)
    hook.unmount()
  })

  it('keeps the window open while the answer keeps coming, then sends only finalised words', async () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('I have had a fever'))
    // A beat later the user is still talking — the new result holds the
    // quiet window open instead of cutting the answer mid-sentence.
    await new Promise((resolve) => setTimeout(resolve, 1400))
    act(() => last().emitResult('since two days and chills at night', false)) // interim
    await new Promise((resolve) => setTimeout(resolve, 1400)) // 2.8s since the final
    expect(onFinal).not.toHaveBeenCalled()
    expect(hook.result.current.listening).toBe(true)

    // Tap-off flushes the FINALISED words; the provisional tail stays
    // display-only rather than going out as "wrong words".
    act(() => last().stop())
    expect(onFinal).toHaveBeenCalledWith('I have had a fever')
    hook.unmount()
  })

  it('sends a finished utterance and keeps the loop engaged for the next one', async () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('I have a fever'))
    act(() => last().stop())

    expect(onFinal).toHaveBeenCalledWith('I have a fever')
    expect(hook.result.current.listening).toBe(false)
    expect(hook.result.current.looping).toBe(true)

    // The reply was just spoken → the loop reopens the mic on its own.
    act(() => hook.result.current.resume())
    expect(FakeRecognition.instances).toHaveLength(2)
    expect(hook.result.current.listening).toBe(true)
    hook.unmount()
  })

  it('resume() is a no-op unless the loop is engaged (cancel turns it off)', () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => hook.result.current.cancel())
    expect(hook.result.current.looping).toBe(false)
    expect(hook.result.current.listening).toBe(false)

    act(() => hook.result.current.resume())
    expect(FakeRecognition.instances).toHaveLength(1) // never reopened
    hook.unmount()
  })

  it('pause() kills the open mic but keeps the loop, so resume reopens it', () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => hook.result.current.pause())
    expect(hook.result.current.listening).toBe(false)
    expect(hook.result.current.looping).toBe(true)

    act(() => hook.result.current.resume())
    expect(FakeRecognition.instances).toHaveLength(2)
    hook.unmount()
  })

  it('tap-off (stop) with captured words flushes them via onFinal and ends the loop', () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('done talking'))
    act(() => hook.result.current.stop()) // tap off → rec.stop() → onend flushes

    expect(onFinal).toHaveBeenCalledWith('done talking')
    expect(hook.result.current.looping).toBe(false)

    act(() => hook.result.current.resume())
    expect(FakeRecognition.instances).toHaveLength(1) // loop is off now
    hook.unmount()
  })

  it('tap-off with nothing said closes quietly — no error, loop off', () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => hook.result.current.stop())

    expect(hook.result.current.listening).toBe(false)
    expect(hook.result.current.looping).toBe(false)
    expect(hook.result.current.error).toBeNull() // the user knows they said nothing
    hook.unmount()
  })

  it('reopens silently after a no-speech cut-off instead of failing the answer', async () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitError('no-speech'))
    act(() => last().stop())

    // A fresh run appears after the short Chrome settle delay…
    await waitFor(() => expect(FakeRecognition.instances).toHaveLength(2), { timeout: 2000 })
    // …while the round is still "live" and NO error was surfaced.
    expect(hook.result.current.listening).toBe(true)
    expect(hook.result.current.error).toBeNull()
    hook.unmount()
  })

  it('gives up with an honest message after the silent-restart budget runs out', async () => {
    const { hook } = setup()
    act(() => hook.result.current.start())

    // Three consecutive no-speech cut-offs: 2 silent restarts, then the error.
    act(() => last().emitError('no-speech'))
    act(() => last().stop())
    await waitFor(() => expect(FakeRecognition.instances).toHaveLength(2), { timeout: 2000 })

    act(() => last().emitError('no-speech'))
    act(() => last().stop())
    await waitFor(() => expect(FakeRecognition.instances).toHaveLength(3), { timeout: 2000 })
    expect(hook.result.current.error).toBeNull()

    act(() => last().emitError('no-speech'))
    act(() => last().stop())
    await waitFor(() => expect(hook.result.current.error).toMatch(/didn't catch that/i), {
      timeout: 2000,
    })
    expect(hook.result.current.listening).toBe(false)
    // The loop survives (it reopens only when the NEXT reply is spoken, or on
    // an explicit tap) — and the fresh round clears the surfaced error.
    act(() => hook.result.current.resume())
    expect(FakeRecognition.instances).toHaveLength(4)
    expect(hook.result.current.error).toBeNull()
    hook.unmount()
  })

  it('hard errors disengage the loop and keep their specific message', () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitError('language-not-supported'))
    act(() => last().stop())

    expect(hook.result.current.error).toMatch(/doesn't support this language/i)
    expect(hook.result.current.looping).toBe(false)

    act(() => hook.result.current.resume())
    expect(FakeRecognition.instances).toHaveLength(1)
    hook.unmount()
  })

  it('treats an aborted recogniser event as intentional silence', () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitError('aborted'))
    // No error surfaced, no silent restart scheduled — aborts are ours.
    expect(hook.result.current.error).toBeNull()
    expect(FakeRecognition.instances).toHaveLength(1)
    hook.unmount()
  })
})

describe('useSpeechSynthesis (language-correct voice + Devanagari fallback)', () => {
  class FakeUtterance {
    text: string
    lang = ''
    voice: SpeechSynthesisVoice | null = null
    onend: (() => void) | null = null
    onerror: (() => void) | null = null
    constructor(text: string) {
      this.text = text
    }
  }

  const named = (lang: string, name: string): SpeechSynthesisVoice =>
    ({ lang, name, default: false, localService: false, voiceURI: name }) as SpeechSynthesisVoice

  const installSynth = (voices: SpeechSynthesisVoice[]) => {
    const spoken: FakeUtterance[] = []
    defineOn(window, 'SpeechSynthesisUtterance', FakeUtterance)
    defineOn(window, 'speechSynthesis', {
      getVoices: () => voices,
      speak: (u: FakeUtterance) => spoken.push(u),
      cancel: () => {},
      pause: () => {},
      resume: () => {},
      speaking: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })
    return spoken
  }

  afterEach(() => {
    removeOn(window, 'speechSynthesis')
    removeOn(window, 'SpeechSynthesisUtterance')
  })

  it('falls back to an English reader and transliterates Hindi when no Hindi voice exists', () => {
    const ravi = named('en-IN', 'Microsoft Ravi - English (India)')
    const spoken = installSynth([ravi])
    const { result, unmount } = renderHook(() => useSpeechSynthesis())

    act(() => result.current.speak('आपको बुखार और दर्द है।', ['hi-IN', 'hi']))

    expect(spoken).toHaveLength(1)
    // Phonetically readable Latin instead of raw Devanagari an English
    // voice would mangle…
    expect(spoken[0].text).toBe('aapako bukhaar aur dard hai.')
    // …through a real attached voice (Indian English), not an engine guess.
    expect(spoken[0].voice?.name).toBe(ravi.name)
    expect(spoken[0].lang).toBe('en-IN')
    unmount()
  })

  it('keeps native Devanagari untouched when a Hindi voice is installed', () => {
    const madhur = named('hi-IN', 'Microsoft Madhur Neural (Hindi, India) (Natural)')
    const spoken = installSynth([madhur])
    const { result, unmount } = renderHook(() => useSpeechSynthesis())

    act(() => result.current.speak('आपको बुखार और दर्द है।', ['hi-IN', 'hi']))

    expect(spoken[0].text).toBe('आपको बुखार और दर्द है।')
    expect(spoken[0].voice?.name).toBe(madhur.name)
    expect(spoken[0].lang).toBe('hi-IN')
    unmount()
  })

  it('sends English replies through the English voice unchanged', () => {
    const ravi = named('en-IN', 'Microsoft Ravi - English (India)')
    const spoken = installSynth([ravi])
    const { result, unmount } = renderHook(() => useSpeechSynthesis())

    act(() => result.current.speak('Since when do you have the fever?', ['en-IN', 'en-GB', 'en']))

    expect(spoken[0].text).toBe('Since when do you have the fever?')
    expect(spoken[0].voice?.name).toBe(ravi.name)
    unmount()
  })
})
