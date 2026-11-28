import { describe, it, expect, afterEach } from 'vitest'
import {
  deviceVoiceGender,
  getRecognitionCtor,
  hasDevanagari,
  isSttSupported,
  isTtsSupported,
  loadStoredLanguage,
  loadStoredMode,
  normalizeTranscript,
  pickVoice,
  sttLangFor,
  storeLanguage,
  storeMode,
  transliterateDevanagari,
  ttsLangsFor,
  voiceGenderFor,
} from './speech'

function defineOn(obj: object, name: string, value: unknown) {
  Object.defineProperty(obj, name, { value, configurable: true, writable: true })
}

function removeOn(obj: object, name: string) {
  delete (obj as Record<string, unknown>)[name]
}

const voice = (lang: string): SpeechSynthesisVoice =>
  ({ lang, name: lang, default: false, localService: false, voiceURI: lang }) as SpeechSynthesisVoice

describe('speech-language mapping', () => {
  it('recognises speech with Indian English, Hindi Devanagari for हिंदी', () => {
    expect(sttLangFor('en')).toBe('en-IN')
    expect(sttLangFor('hi')).toBe('hi-IN')
    // Hinglish is Latin-script-first and en-IN handles code-mixed Indian
    // speech reliably (hi-IN is unavailable on some devices, which left
    // Hinglish voice input producing no text at all).
    expect(sttLangFor('hinglish')).toBe('en-IN')
  })

  it('orders TTS voices per language, exact locale first', () => {
    expect(ttsLangsFor('en')).toEqual(['en-IN', 'en-GB', 'en'])
    expect(ttsLangsFor('hi')).toEqual(['hi-IN', 'hi'])
    expect(ttsLangsFor('hinglish')).toEqual(['hi-IN', 'hi', 'en-IN'])
  })
})

describe('pickVoice', () => {
  it('prefers an exact locale match in preference order', () => {
    const voices = [voice('en-US'), voice('hi-IN'), voice('en-IN')]
    expect(pickVoice(voices, ttsLangsFor('en'))?.lang).toBe('en-IN')
    // en-IN not present → the first preference that matches exactly wins,
    // even when an equally valid base-language voice is listed earlier.
    expect(pickVoice([voice('en-US'), voice('en-GB')], ttsLangsFor('en'))?.lang).toBe('en-GB')
  })

  it('falls back from en-IN to any base en voice', () => {
    expect(pickVoice([voice('en-US')], ttsLangsFor('en'))?.lang).toBe('en-US')
    expect(pickVoice([voice('hi')], ttsLangsFor('hinglish'))?.lang).toBe('hi')
  })

  it('is case-insensitive and returns null when nothing matches', () => {
    expect(pickVoice([voice('EN-in')], ['en-IN'])?.lang).toBe('EN-in')
    expect(pickVoice([voice('fr-FR')], ttsLangsFor('en'))).toBeNull()
    expect(pickVoice([], ttsLangsFor('hi'))).toBeNull()
  })

  it('prefers male voices and still speaks when none exist', () => {
    const named = (lang: string, name: string): SpeechSynthesisVoice =>
      ({ lang, name, default: false, localService: false, voiceURI: name }) as SpeechSynthesisVoice
    const swara = named('hi-IN', 'Microsoft Swara Neural (Hindi, India) (Natural)')
    const madhur = named('hi-IN', 'Microsoft Madhur Neural (Hindi, India) (Natural)')
    // Male wins even when the female voice is listed first.
    expect(pickVoice([swara, madhur], ttsLangsFor('hi'))?.name).toBe(madhur.name)
    // Explicit "Male"/"Female" name tokens rank highest.
    const female = named('en-IN', 'Google UK English Female')
    const male = named('en-IN', 'Google UK English Male')
    expect(pickVoice([female, male], ttsLangsFor('en'))?.name).toBe(male.name)
    // Unmarked voices beat known-female names when no male is available…
    const unmarked = named('en-IN', 'Google English (India)')
    const neeru = named('en-IN', 'Microsoft Neeru IN (Natural)')
    expect(pickVoice([neeru, unmarked], ttsLangsFor('en'))?.name).toBe(unmarked.name)
    // …and as a last resort the locale match speaks anyway (female).
    expect(pickVoice([female], ttsLangsFor('en'))?.name).toBe(female.name)
    // Real Windows Indian voices: Ravi is male, Heera is female.
    const ravi = named('en-IN', 'Microsoft Ravi - English (India)')
    const heera = named('en-IN', 'Microsoft Heera - English (India)')
    expect(pickVoice([heera, ravi], ttsLangsFor('en'))?.name).toBe(ravi.name)
  })

  it('language correctness beats gender — a male voice from a weaker language preference never wins', () => {
    const named = (lang: string, name: string): SpeechSynthesisVoice =>
      ({ lang, name, default: false, localService: false, voiceURI: name }) as SpeechSynthesisVoice
    // Hinglish = [hi-IN, hi, en-IN]: Ravi (male) sits in the en-IN tier, so
    // the hi-IN tier must win as a whole — an English voice used to speak
    // Hindi/Hinglish text and mispronounce every word.
    const swara = named('hi-IN', 'Microsoft Swara Neural (Hindi, India) (Natural)') // female
    const googleHi = named('hi-IN', 'Google हिन्दी') // unmarked
    const ravi = named('en-IN', 'Microsoft Ravi - English (India)') // male
    expect(pickVoice([swara, googleHi, ravi], ttsLangsFor('hinglish'))?.name).toBe(googleHi.name)
    // With no hi-IN voice at all, the en-IN male is still an exact preference.
    expect(pickVoice([ravi, swara], ['en-IN', 'hi-IN'])?.name).toBe(ravi.name)
    // …and with NO hi voices the Hinglish fallback reaches en-IN only after
    // the hi tiers are empty.
    expect(pickVoice([ravi], ttsLangsFor('hinglish'))?.name).toBe(ravi.name)
    // Exact locale also beats a male base-language fallback: an Indian
    // English accent for an Indian user beats a US voice that happens male.
    const heera = named('en-IN', 'Microsoft Heera - English (India)') // female, exact
    const david = named('en-US', 'Microsoft David Desktop') // unmarked, base
    expect(pickVoice([heera, david], ttsLangsFor('en'))?.name).toBe(heera.name)
  })
})

describe('voiceGenderFor / deviceVoiceGender', () => {
  const named = (lang: string, name: string): SpeechSynthesisVoice =>
    ({ lang, name, default: false, localService: false, voiceURI: name }) as SpeechSynthesisVoice

  it('is male when the chosen voice is male or unmarked', () => {
    const ravi = named('en-IN', 'Microsoft Ravi - English (India)') // known male
    const heera = named('en-IN', 'Microsoft Heera - English (India)') // known female
    expect(voiceGenderFor([heera, ravi], ttsLangsFor('en'))).toBe('male')
    // Unmarked voices keep the assistant's default male persona.
    expect(voiceGenderFor([named('hi-IN', 'Google हिन्दी')], ttsLangsFor('hinglish'))).toBe('male')
    // Explicit "Male"/"Female" tokens follow the same rule.
    expect(voiceGenderFor([named('en-IN', 'Google UK English Female')], ttsLangsFor('en'))).toBe('female')
  })

  it('is female only when the picked voice is clearly female', () => {
    // e.g. an Edge/Windows install with Swara as the ONLY Hindi voice:
    // she speaks, so the assistant must talk feminine.
    const swara = named('hi-IN', 'Microsoft Swara Online (Natural) - Hindi')
    expect(voiceGenderFor([swara], ttsLangsFor('hi'))).toBe('female')
    expect(voiceGenderFor([swara], ttsLangsFor('hinglish'))).toBe('female')
  })

  it('falls back to male when the device has no voice at all', () => {
    expect(voiceGenderFor([], ttsLangsFor('hi'))).toBe('male')
    expect(voiceGenderFor([], ttsLangsFor('hinglish'))).toBe('male')
    // jsdom ships no speechSynthesis — no TTS means the default persona.
    expect(deviceVoiceGender('hi')).toBe('male')
  })

  it('reads the installed voices when TTS is available', () => {
    defineOn(window, 'speechSynthesis', {
      getVoices: () => [named('hi-IN', 'Microsoft Swara Online (Natural) - Hindi')],
    })
    try {
      expect(deviceVoiceGender('hinglish')).toBe('female')
    } finally {
      removeOn(window, 'speechSynthesis')
    }
  })
})

describe('transliterateDevanagari (TTS fallback when no Hindi voice is installed)', () => {
  it('renders Hindi words as pronounceable Latin', () => {
    expect(transliterateDevanagari('नमस्ते')).toBe('namaste')
    expect(transliterateDevanagari('मैं')).toBe('main')
    expect(transliterateDevanagari('बुखार')).toBe('bukhaar')
    expect(transliterateDevanagari('दर्द')).toBe('dard')
    expect(transliterateDevanagari('मदद')).toBe('madad')
    expect(transliterateDevanagari('कर')).toBe('kar') // word-final inherent vowel dropped
    expect(transliterateDevanagari('सकता हूँ।')).toBe('sakataa hoon.')
    // Inherent vowels are kept in word-internal position (only word-final is
    // dropped) — blanket schwa-deletion would mangle "namaste" to "nmaste".
    expect(transliterateDevanagari('आपको बुखार और दर्द है।')).toBe('aapako bukhaar aur dard hai.')
    expect(transliterateDevanagari('ज्ञान')).toBe('gyaan') // ज्ञ cluster
  })

  it('passes Latin, digits and punctuation through untouched (mixed Hinglish)', () => {
    expect(transliterateDevanagari('Aapko 2 din se तकलीफ ho rahi hai?')).toBe(
      'Aapko 2 din se takaleeph ho rahi hai?',
    )
    expect(transliterateDevanagari('Fever 102°F, no दर्द!')).toBe('Fever 102°F, no dard!')
    expect(hasDevanagari('bukhaar')).toBe(false)
    expect(hasDevanagari('बुखार')).toBe(true)
    expect(hasDevanagari('Aapko 2 din')).toBe(false)
  })
})

describe('normalizeTranscript (offline cleanup of committed speech)', () => {
  it('strips filler words only at the edges', () => {
    expect(normalizeTranscript('um, I have a fever', 'en-IN')).toBe('I have a fever')
    // The trailing comma belongs to the filler's own token only — anything
    // else the user said keeps its punctuation.
    expect(normalizeTranscript('I have a fever, um', 'en-IN')).toBe('I have a fever,')
    expect(normalizeTranscript('uh hmm I have had a fever for two days hmm', 'en-IN')).toBe(
      'I have had a fever for two days',
    )
    // Mid-speech filler words are ordinary words — never touched.
    expect(normalizeTranscript('I was like very tired', 'en-IN')).toBe('I was like very tired')
  })

  it('strips Devanagari fillers for Hindi transcripts', () => {
    expect(normalizeTranscript('अरे, मुझे बुखार है', 'hi-IN')).toBe('मुझे बुखार है')
    expect(normalizeTranscript('मतलब मुझे बुखार है मतलब', 'hi-IN')).toBe('मुझे बुखार है')
  })

  it('fixes systematic medical misspellings and homophones, whole words only', () => {
    expect(normalizeTranscript('I have had a headake for two days', 'en-IN')).toBe(
      'I have had a headache for two days',
    )
    expect(normalizeTranscript('my speech is slured', 'en-IN')).toBe('my speech is slurred')
    expect(normalizeTranscript('there is breathlessnes when I walk', 'en-IN')).toBe(
      'there is breathlessness when I walk',
    )
    // Case-insensitive, but only exact dictionary words (no prefix guessing).
    expect(normalizeTranscript('Headache since morning', 'en-IN')).toBe('Headache since morning')
    expect(normalizeTranscript('I have a headache pill', 'en-IN')).toBe('I have a headache pill')
    expect(normalizeTranscript('we heard the headlines', 'en-IN')).toBe('we heard the headlines')
  })

  it('fixes phrase-level recognition errors', () => {
    expect(normalizeTranscript('i have chest pane since morning', 'en-IN')).toBe(
      'i have chest pain since morning',
    )
    expect(normalizeTranscript('very short of breadth and dizzy', 'en-IN')).toBe(
      'very short of breath and dizzy',
    )
    expect(normalizeTranscript('chest preassure feels high', 'en-IN')).toBe(
      'chest pressure feels high',
    )
  })

  it('leaves ambiguous wording alone — the server AI reads the transcript', () => {
    // Synonyms/rewordings are NOT guessed at locally.
    expect(normalizeTranscript('mujhe bukhaar hai', 'en-IN')).toBe('mujhe bukhaar hai')
    expect(normalizeTranscript('my heart is racing', 'en-IN')).toBe('my heart is racing')
    // Number words stay as spoken (a wrong local conversion is worse).
    expect(normalizeTranscript('I have had a fever for two days', 'en-IN')).toBe(
      'I have had a fever for two days',
    )
  })

  it('never returns an empty string and is idempotent', () => {
    expect(normalizeTranscript('um', 'en-IN')).toBe('um')
    expect(normalizeTranscript('   ', 'en-IN')).toBe('')
    const once = normalizeTranscript('um, i have chest pane, uh', 'en-IN')
    expect(once).toBe('i have chest pain,')
    expect(normalizeTranscript(once, 'en-IN')).toBe(once)
  })
})

describe('capability checks', () => {
  afterEach(() => {
    removeOn(window, 'speechSynthesis')
    removeOn(window, 'SpeechRecognition')
    removeOn(window, 'webkitSpeechRecognition')
  })

  it('reports speech synthesis as unsupported until the API exists', () => {
    expect(isTtsSupported()).toBe(false)
    defineOn(window, 'speechSynthesis', {})
    expect(isTtsSupported()).toBe(true)
  })

  it('reports recognition as unsupported until an implementation exists', () => {
    expect(isSttSupported()).toBe(false)
    expect(getRecognitionCtor()).toBeNull()
    class FakeRecognition {}
    defineOn(window, 'webkitSpeechRecognition', FakeRecognition)
    expect(isSttSupported()).toBe(true)
    expect(getRecognitionCtor()).toBe(FakeRecognition)
    // The standard name wins when both are present.
    class ModernRecognition {}
    defineOn(window, 'SpeechRecognition', ModernRecognition)
    expect(getRecognitionCtor()).toBe(ModernRecognition)
  })
})

describe('mode/language persistence', () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it('round-trips a valid chat mode and language', () => {
    storeMode('voice')
    expect(loadStoredMode()).toBe('voice')
    storeMode('text')
    expect(loadStoredMode()).toBe('text')

    storeLanguage('hinglish')
    expect(loadStoredLanguage()).toBe('hinglish')
    storeLanguage('hi')
    expect(loadStoredLanguage()).toBe('hi')
  })

  it('treats missing or corrupt stored values as "not chosen"', () => {
    expect(loadStoredMode()).toBeNull()
    window.localStorage.setItem('magicdoct.chatMode', 'banana')
    expect(loadStoredMode()).toBeNull()
    window.localStorage.setItem('magicdoct.chatLanguage', 'fr')
    expect(loadStoredLanguage()).toBeNull()
  })
})
