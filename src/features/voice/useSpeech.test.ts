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

describe('useSpeechRecognition (push-to-talk capture)', () => {
  it('start() opens a capture and never auto-sends', () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    expect(hook.result.current.listening).toBe(true)
    expect(FakeRecognition.instances).toHaveLength(1)
    expect(last().lang).toBe('en-IN')
    // Continuous + interim so the WHOLE utterance accumulates on one run.
    expect(last().continuous).toBe(true)
    expect(last().interimResults).toBe(true)
    expect(onFinal).not.toHaveBeenCalled()
    hook.unmount()
  })

  it('does NOT commit while the user keeps talking or pauses (no quiet auto-send)', async () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('I have had a fever'))
    // The old quiet-commit went out after ~2s of silence. Nothing may be
    // sent on its own now, no matter how long the pause — only Stop or the
    // 15s idle deadline ends a capture.
    await new Promise((resolve) => setTimeout(resolve, 2600))
    expect(onFinal).not.toHaveBeenCalled()
    expect(hook.result.current.listening).toBe(true)
    expect(FakeRecognition.instances).toHaveLength(1) // same open run
    hook.unmount()
  })

  it('Stop commits the whole transcript — finals plus what the user saw', () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('I have had a fever'))
    act(() => last().emitResult(' since two days', false)) // interim tail
    act(() => hook.result.current.stop())

    expect(onFinal).toHaveBeenCalledTimes(1)
    expect(onFinal).toHaveBeenCalledWith('I have had a fever since two days')
    expect(hook.result.current.listening).toBe(false)
    expect(hook.result.current.interim).toBe('')
    hook.unmount()
  })

  it('Stop flushes interim text when nothing was ever finalised', () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('I have a fever', false))
    act(() => hook.result.current.stop())

    expect(onFinal).toHaveBeenCalledWith('I have a fever')
    hook.unmount()
  })

  it('Stop with nothing said shows the honest empty-capture message', () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => hook.result.current.stop())

    expect(onFinal).not.toHaveBeenCalled()
    expect(hook.result.current.listening).toBe(false)
    expect(hook.result.current.error).toMatch(/didn't catch any words/i)
    hook.unmount()
  })

  it('keeps capturing when Chrome ends a session on its own — never auto-ends', async () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('I have a fever'))
    // Chrome ends the run mid-capture (housekeeping, not a user stop).
    act(() => last().onend?.())

    // A fresh run appears after the short settle delay…
    await waitFor(() => expect(FakeRecognition.instances).toHaveLength(2), { timeout: 2000 })
    // …the capture stays open and NOTHING was sent.
    expect(hook.result.current.listening).toBe(true)
    expect(onFinal).not.toHaveBeenCalled()
    hook.unmount()
  })

  it('silently restarts after a no-speech cut-off instead of failing', async () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitError('no-speech'))
    act(() => last().stop())

    // A fresh run appears after the short Chrome settle delay…
    await waitFor(() => expect(FakeRecognition.instances).toHaveLength(2), { timeout: 2000 })
    // …while the capture is still live and NO error was surfaced.
    expect(hook.result.current.listening).toBe(true)
    expect(hook.result.current.error).toBeNull()
    hook.unmount()
  })

  it('hard errors end the capture and keep their specific message', async () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitError('language-not-supported'))
    act(() => last().stop())

    expect(hook.result.current.error).toMatch(/doesn't support this language/i)
    expect(hook.result.current.listening).toBe(false)

    // The next tap starts a fresh capture with the error cleared.
    act(() => hook.result.current.toggle())
    expect(FakeRecognition.instances).toHaveLength(2)
    expect(hook.result.current.error).toBeNull()
    hook.unmount()
  })

  it('treats an aborted recogniser event as intentional silence', () => {
    const { hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitError('aborted'))
    // No error surfaced, no restart scheduled — aborts are ours.
    expect(hook.result.current.error).toBeNull()
    expect(FakeRecognition.instances).toHaveLength(1)
    hook.unmount()
  })

  it('cancel() ends the capture without committing anything', () => {
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('secret words'))
    act(() => hook.result.current.cancel())

    expect(onFinal).not.toHaveBeenCalled()
    expect(hook.result.current.listening).toBe(false)
    expect(FakeRecognition.instances).toHaveLength(1) // never restarted
    hook.unmount()
  })

  it('toggle() opens a capture, then closes it', () => {
    const { hook } = setup()
    act(() => hook.result.current.toggle())
    expect(hook.result.current.listening).toBe(true)
    act(() => hook.result.current.toggle())
    expect(hook.result.current.listening).toBe(false)
    hook.unmount()
  })
})

describe('useSpeechRecognition (15s idle auto-stop)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('commits what was heard after 15 seconds without a new word', () => {
    vi.useFakeTimers()
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())
    act(() => last().emitResult('I have a fever'))
    expect(onFinal).not.toHaveBeenCalled()

    // Silence for the full idle window — the capture ends by itself…
    act(() => {
      vi.advanceTimersByTime(15_000)
    })
    // …committing everything the user had said (Chrome finalises on stop).
    expect(onFinal).toHaveBeenCalledWith('I have a fever')
    expect(hook.result.current.listening).toBe(false)
    expect(hook.result.current.error).toBeNull()
    hook.unmount()
  })

  it('says so honestly when nothing was heard in 15 seconds', () => {
    vi.useFakeTimers()
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())

    act(() => {
      vi.advanceTimersByTime(15_000)
    })
    expect(onFinal).not.toHaveBeenCalled()
    expect(hook.result.current.listening).toBe(false)
    expect(hook.result.current.error).toMatch(/didn't catch any words/i)
    hook.unmount()
  })

  it('every heard word pushes the deadline out (speech never cut off)', () => {
    vi.useFakeTimers()
    const { onFinal, hook } = setup()
    act(() => hook.result.current.start())

    act(() => {
      vi.advanceTimersByTime(14_000)
      last().emitResult('I have had a fever')
      vi.advanceTimersByTime(14_000) // 14s of continued silence after it
    })
    expect(onFinal).not.toHaveBeenCalled() // deadline was reset by the word
    expect(hook.result.current.listening).toBe(true)

    act(() => {
      vi.advanceTimersByTime(1_001) // now 15s since the last word
    })
    expect(onFinal).toHaveBeenCalledWith('I have had a fever')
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
