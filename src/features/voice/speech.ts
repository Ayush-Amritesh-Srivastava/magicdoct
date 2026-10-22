/**
 * Voice-mode primitives: browser capability checks, speech-language mapping,
 * and persistence of the chosen chat mode (text vs voice).
 *
 * Everything runs in the browser — the Web Speech APIs need no vendor key and
 * no audio ever reaches MagicDoct's servers. Text-to-speech renders assistant
 * messages locally; recognition transcribes through the browser's own speech
 * service, and only the resulting text is sent to the chat API, exactly like
 * a typed message.
 */
import type { InterviewLanguage } from '@/features/chat/chatApi'

/** How the user chats: typed messages, or spoken messages with spoken replies. */
export type ChatMode = 'text' | 'voice'

const MODE_STORAGE_KEY = 'magicdoct.chatMode'
const LANGUAGE_STORAGE_KEY = 'magicdoct.chatLanguage'

/**
 * Recognition language — matches how each interview language is SPOKEN.
 * हिंदी is spoken and written in Devanagari → hi-IN. English AND Hinglish use
 * Indian English: Hinglish is Latin-script-first (matching the interview's own
 * convention), en-IN recognises code-mixed Indian speech reliably, and it
 * works on devices where the hi-IN recogniser is unavailable — which otherwise
 * left Hinglish voice input producing no text at all.
 */
export function sttLangFor(language: InterviewLanguage): string {
  return language === 'hi' ? 'hi-IN' : 'en-IN'
}

/** Ordered voice-lookup preferences for text-to-speech (exact locale first). */
export function ttsLangsFor(language: InterviewLanguage): string[] {
  switch (language) {
    case 'en':
      return ['en-IN', 'en-GB', 'en']
    case 'hi':
      return ['hi-IN', 'hi']
    case 'hinglish':
      // Spoken Hinglish is mostly Hindi; en-IN is the last resort for the
      // Latin-script portion of mixed replies.
      return ['hi-IN', 'hi', 'en-IN']
  }
}

export function isTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

/* Minimal structural types for the (non-standard) recognition API — the DOM
 * lib only standardises speech synthesis, not recognition. */
export interface RecognitionResultLike {
  isFinal: boolean
  0: { transcript: string }
}

export interface RecognitionEventLike {
  resultIndex: number
  results: { length: number; [index: number]: RecognitionResultLike }
}

export interface RecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: RecognitionEventLike) => void) | null
  onerror: ((ev: { error?: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

export type RecognitionCtor = new () => RecognitionLike

export function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor
    webkitSpeechRecognition?: RecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** Recognition (mic input) is Chromium/Safari; Firefox has no implementation. */
export function isSttSupported(): boolean {
  return getRecognitionCtor() !== null
}

/** Lower rank = more likely male. Unmarked voices sit in the middle. */
function voiceRank(voice: SpeechSynthesisVoice): number {
  const name = voice.name
  if (/\bmale\b/i.test(name)) return 0
  // Well-known male voices (Windows/macOS Indian voices).
  if (/\b(madhur|prabhat|rishi|hemant|ravi)\b/i.test(name)) return 1
  if (/\bfemale\b/i.test(name)) return 4
  if (
    /\b(swara|kalpana|neeru|heera|aditi|zira|hazel|fiona|karen|moira|tessa|victoria|joanna|serena|susan|allison)\b/i.test(
      name,
    )
  )
    return 3
  return 2
}

/**
 * Best-matching voice for the ordered language preferences.
 *
 * Language correctness comes FIRST: every preference forms its own tier —
 * exact locale matches in preference order (hi-IN, then hi, then en-IN for
 * Hinglish), then base-language matches — and only the best non-empty tier
 * is considered. Gender is decided strictly WITHIN that tier, so a male
 * voice from a weaker language preference can never win: that was how a
 * Hindi/Hinglish reply ended up spoken by an English-only voice that
 * mispronounced every word.
 *
 * Within the tier: prefer a MALE voice; if none is clearly male, an unmarked
 * voice wins over a known female one; as a last resort the tier's first
 * voice speaks, so speech always works even when the device only ships
 * female voices in the language.
 */
export function pickVoice(
  voices: readonly SpeechSynthesisVoice[],
  langs: readonly string[],
): SpeechSynthesisVoice | null {
  const lower = (s: string) => s.toLowerCase()
  const seen = new Set<SpeechSynthesisVoice>()
  const tiers: SpeechSynthesisVoice[][] = []
  const addTier = (matches: (v: SpeechSynthesisVoice) => boolean) => {
    const tier: SpeechSynthesisVoice[] = []
    for (const v of voices) {
      if (!seen.has(v) && matches(v)) {
        seen.add(v)
        tier.push(v)
      }
    }
    if (tier.length > 0) tiers.push(tier)
  }
  // Tiers 1..n: each preference's exact locale, in preference order.
  for (const want of langs) {
    const w = lower(want)
    addTier((v) => lower(v.lang) === w)
  }
  // Then base-language matches (en, hi, …), still in preference order.
  for (const want of langs) {
    const base = lower(want).split('-')[0]
    addTier((v) => lower(v.lang).split('-')[0] === base)
  }
  const tier = tiers[0]
  if (!tier) return null
  return (
    tier.find((v) => voiceRank(v) <= 1) ??
    tier.find((v) => voiceRank(v) <= 2) ??
    tier[0]
  )
}

/** Gender of the voice speaking — the assistant's own wording follows it. */
export type VoiceGender = 'male' | 'female'

/**
 * Gender of the voice `pickVoice` would use for these language preferences.
 * Only a clearly female-marked voice counts as female (rank 3/4); unmarked
 * voices fall back to male — the assistant's default persona.
 */
export function voiceGenderFor(
  voices: readonly SpeechSynthesisVoice[],
  langs: readonly string[],
): VoiceGender {
  const chosen = pickVoice(voices, langs)
  return chosen && voiceRank(chosen) >= 3 ? 'female' : 'male'
}

/**
 * Speaking gender for an interview language on THIS device — sent when the
 * assessment starts so the AI writes replies the voice can actually speak
 * ("कर सकती हूँ" through a female voice, never "कर सकता हूँ").
 */
export function deviceVoiceGender(language: InterviewLanguage): VoiceGender {
  if (!isTtsSupported()) return 'male'
  const synth = window.speechSynthesis
  if (typeof synth.getVoices !== 'function') return 'male'
  return voiceGenderFor(synth.getVoices(), ttsLangsFor(language))
}

/* ---- Devanagari → phonetic Latin (TTS fallback) --------------------------
 * When the device has NO Hindi-capable voice, an English voice reading raw
 * Devanagari mangles every word. Reading phonetic Latin instead ("बुखार" →
 * "bukhaar") lets the installed voice pronounce Hindi words recognisably —
 * code-mixed Hinglish is already spoken this way. A capable Hindi voice is
 * ALWAYS preferred; this only runs as the last resort. */

const DEVANAGARI_RANGE = /[ऀ-ॿ]/

/** Dependent vowel signs — '' for the virama (kills the inherent vowel). */
const VOWEL_SIGNS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo',
  'ृ': 'ri', 'ॄ': 'ri', 'ॅ': 'e', 'ॆ': 'e', 'े': 'e',
  'ै': 'ai', 'ॉ': 'o', 'ॊ': 'o', 'ो': 'o', 'ौ': 'au',
  '्': '',
}

/** Independent vowels. */
const VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u',
  'ऊ': 'oo', 'ऋ': 'ri', 'ऌ': 'ri', 'ऍ': 'e', 'ए': 'e',
  'ऐ': 'ai', 'ऑ': 'o', 'ऒ': 'o', 'ओ': 'o', 'औ': 'au',
}

/** Consonants — English-digraph spellings that read well in TTS. */
const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'ny',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'ळ': 'l', 'व': 'w',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
}

/** Nukta ligatures fold to their soundalike letters (फ़ → f, ज़ → z, …). */
const NUKTA_CONSONANTS: Record<string, string> = {
  'क़': 'k', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z',
  'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f',
}

/** Word boundary — Hindi drops the inherent vowel there (कर → kar). */
function isWordBoundary(ch: string | undefined): boolean {
  return ch === undefined || /[\s.,!?;:()[\]"'“”‘’—–\-.…।॥]/.test(ch)
}

/**
 * Phonetic Latin rendering of Devanagari text: inherent vowels, matras,
 * clusters (virama), nasalisation and danda handled; Latin, digits and
 * punctuation pass through untouched, so mixed-script Hinglish works too.
 */
export function transliterateDevanagari(input: string): string {
  let out = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    // ज्ञ reads "gyaan" — special-case before the generic j + nya split.
    if (ch === 'ज' && input[i + 1] === '्' && input[i + 2] === 'ञ') {
      const sign = VOWEL_SIGNS[input[i + 3]]
      if (sign !== undefined) {
        out += 'gy' + sign
        i += 3
      } else {
        out += isWordBoundary(input[i + 3]) ? 'gy' : 'gya'
        i += 2
      }
      continue
    }
    const consonant = CONSONANTS[ch]
    if (consonant) {
      let name = consonant
      let j = i + 1
      if (input[j] === '़') {
        name = NUKTA_CONSONANTS[ch + '़'] ?? consonant
        j++
      }
      const sign = VOWEL_SIGNS[input[j]]
      if (sign !== undefined) {
        out += name + sign
        i = j
      } else {
        out += isWordBoundary(input[j]) ? name : name + 'a'
      }
      continue
    }
    const vowel = VOWELS[ch]
    if (vowel !== undefined) {
      out += vowel
      continue
    }
    if (ch === 'ं' || ch === 'ँ') {
      out += 'n' // anusvara / chandrabindu
      continue
    }
    if (ch === 'ः') {
      out += 'h'
      continue
    }
    if (ch === '।' || ch === '॥') {
      out += '.'
      continue
    }
    out += ch // Latin, digits, whitespace, punctuation
  }
  return out
}

/** True when the text contains anything only a Hindi voice renders natively. */
export function hasDevanagari(text: string): boolean {
  return DEVANAGARI_RANGE.test(text)
}

export function loadStoredMode(): ChatMode | null {
  try {
    const value = window.localStorage.getItem(MODE_STORAGE_KEY)
    return value === 'text' || value === 'voice' ? value : null
  } catch {
    return null
  }
}

export function storeMode(mode: ChatMode): void {
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, mode)
  } catch {
    /* storage unavailable (private mode) — mode falls back to text */
  }
}

export function loadStoredLanguage(): InterviewLanguage | null {
  try {
    const value = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
    return value === 'en' || value === 'hi' || value === 'hinglish' ? value : null
  } catch {
    return null
  }
}

export function storeLanguage(language: InterviewLanguage): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  } catch {
    /* ignore */
  }
}
