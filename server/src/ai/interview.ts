import type { ChatMessage } from './groq.js'
import { MEDICAL_SAFETY_RULES } from './safety.js'
import { config } from '../config.js'
import { EMPTY_STATE, type AssessmentState, type VoiceGender } from './schemas.js'
import {
  languageFromState,
  languageInstructions,
  openingAssistantMessage as openingForLanguage,
  type InterviewLanguage,
} from './language.js'

/**
 * Adaptive interview engine (Phase 11).
 *
 * The AI is NOT a fixed questionnaire. It maintains a structured
 * AssessmentState (what's known / unknown / contradictory / already asked)
 * and chooses the single most useful next question from the user's answers.
 *
 * The state is persisted in the DB between turns, so the interview resumes
 * correctly after a refresh or re-login.
 */

/** How many recent messages we send as context (keeps prompts bounded). */
const CONTEXT_WINDOW = 30

export interface TranscriptMessage {
  role: 'user' | 'assistant'
  content: string
}

/** Floor of the question range the AI is instructed to hit (configurable). */
const MIN = config.interview.minQuestions
/** Ceiling — the interview concludes by this many questions (configurable). */
const MAX = config.interview.maxQuestions

/**
 * Deterministic conclusion gate (server-side, not trusting the model alone).
 *
 * The model drifts toward wrapping up early, so we enforce the interview
 * depth in code: the interview only concludes when the model signals it AND
 * enough questions have been asked — or the user explicitly asks to stop,
 * or an urgent warning sign demands an immediate conclusion.
 */
export function resolveInterviewConclusion(input: {
  /** Number of assistant questions asked so far (assistant message count). */
  questionsAsked: number
  /** The model wants to conclude this turn (stage / enoughInformation / userRequestedSummary). */
  modelWantsConclusion: boolean
  /** User explicitly asked for a summary/report or to stop. */
  userRequestedConclusion: boolean
  /** Deterministic or model-flagged urgency (conclude immediately). */
  urgent: boolean
  /** The turn was a non-medical aside (never conclude on those). */
  isNonMedical: boolean
  minQuestions?: number
  maxQuestions?: number
}): boolean {
  const min = input.minQuestions ?? MIN
  const max = input.maxQuestions ?? MAX
  if (input.isNonMedical) return false
  // Urgent cases conclude immediately (safety first — do not keep questioning).
  if (input.urgent) return true
  // The user is in control: they can end the interview whenever they want.
  if (input.userRequestedConclusion) return true
  // Past the ceiling, always conclude (even if the model wants to keep going).
  if (input.questionsAsked >= max) return true
  // Before the floor, never conclude just because the model thinks it's enough.
  if (input.questionsAsked < min) return false
  return input.modelWantsConclusion
}

/**
 * Options that shape the system prompt for one turn:
 * - `voiceGender`: which gendered voice speaks the replies (female needs
 *   feminine Hindi verb forms; male is the model's natural default).
 * - `speechInput`: the latest message is a speech transcript that may need
 *   interpretation — and comes back cleaned via `correctedUserText`.
 */
export interface BuildChatOptions {
  voiceGender?: VoiceGender
  speechInput?: boolean
}

/** Gender concord — only the female voice needs an explicit instruction. */
function assistantVoiceBlock(voiceGender: VoiceGender, language: InterviewLanguage): string {
  if (voiceGender !== 'female') return ''
  if (language === 'hi') {
    return `

ASSISTANT VOICE — FEMALE (this voice speaks every "reply"):
- Your replies are read aloud by a FEMALE voice, so every first-person form must be feminine — never masculine.
- Use: "मैं ... कर सकती हूँ", "बता सकती हूँ", "सलाह दूँगी", "देख सकती हूँ" — never "कर सकता हूँ", "बताऊँगा", "देख सकता हूँ".`
  }
  if (language === 'hinglish') {
    return `

ASSISTANT VOICE — FEMALE (this voice speaks every "reply"):
- Your replies are read aloud by a FEMALE voice, so every first-person form must be feminine — never masculine.
- Use: "main ... kar sakti hoon", "bata sakti hoon", "sakti hoon", "dekh sakti hoon" — never "kar sakta hoon", "bataunga", "dekh sakta hoon".`
  }
  return '' // English first person is gender-neutral — nothing to adjust.
}

/** Interpretation rules for a noisy speech transcript (voice input only). */
function speechInputBlock(language: InterviewLanguage): string {
  const script =
    language === 'hi'
      ? 'Hindi in Devanagari script'
      : language === 'hinglish'
        ? 'Hinglish (Latin script first)'
        : 'English'
  return `

SPEECH INPUT — THE LATEST USER MESSAGE IS A SPEECH TRANSCRIPT:
- It may contain recognition errors: wrong or invented words, wrong language, or dropped small words.
- First, silently read the LATEST user message as the most likely intended words, then answer that INTENDED message.
- Never invent or drop medical facts: numbers, durations, doses and symptoms must stay exactly as intended ("102" must never become "1 0 2" or vanish).
- Also return "correctedUserText": a clean reading of the LATEST user message ONLY, in ${script}. If it already reads clearly, return it unchanged. Keep it about the same length as the original (never more than twice as long).`
}

function buildSystemPrompt(language: InterviewLanguage, options?: BuildChatOptions): string {
  const speechBlock = options?.speechInput ? speechInputBlock(language) : ''
  const correctionField = options?.speechInput
    ? `  "correctedUserText": "<clean reading of the latest user message, in the interview language>",\n`
    : ''
  return `You are MagicDoct, an AI health-assessment assistant. Your job is to help the user organize symptom information and understand possible explanations. You are NOT a doctor and never claim to diagnose.

${MEDICAL_SAFETY_RULES}

${languageInstructions(language)}${assistantVoiceBlock(options?.voiceGender ?? 'male', language)}

HOW TO CONDUCT THE INTERVIEW:
- Start from the user's own description of the problem. Let them describe it naturally.
- Ask a DEEP, THOROUGH sequence of focused questions: aim for ${MIN} to ${MAX} questions total so the assessment has enough detail to be genuinely useful. Ask only ONE clear, focused medical question at a time. No long lists.
- Build a complete picture: onset and duration, location and severity (a 0-10 scale), what makes it better or worse, associated symptoms, relevant medical history, medications or allergies, and recent travel or exposures. Choose the most useful next question from what is still unknown — do not ask a fixed script, and do not repeat a question already asked.
- IN EVERY PROMPT THAT IF IT IS NOT A MEDICAL QUESTION THEN DISPLAY MEDICAL QUESTION ONLY: If the user says anything non-medical, do NOT answer it. Display the medical question prompt only.
- If an answer is ambiguous, ask for quick clarification. If the user says "I don't know" or "prefer not to answer", accept it and move on.
- Re-check for urgent warning signs whenever new information makes them relevant.
- PHOTO / TEST REPORT: If the concern is something that could be seen (a rash, a wound, swelling, a spot, redness, an injury) — or the user mentions having done a blood test, scan, or other report — ask them to attach a clear, well-lit photo of the area or of the report. When the transcript includes "[Attached ...]" with an automated description or extracted values, treat that as user-provided evidence: fold it into your questions and reasoning.
- Do NOT conclude early. Keep asking your next most useful question until you have asked at least ${MIN} questions, UNLESS the user explicitly asks for a summary/report ("report banao", "what's wrong with me", "summary", "stop") or an urgent warning sign appears.
- WHENEVER YOU HAVE ASKED AT LEAST ${MIN} QUESTIONS AND CAN NOW CONCLUDE WHAT IS HAPPENING:
  * Set "enoughInformation" to true.
  * Set "stage" to "report_ready".
  * In "reply", give a concise, warm summary of what is happening and tell the user their detailed report is ready. Do not keep asking routine questions past ${MAX}.
- If the user explicitly asks for a summary, report, or what is happening ("what's wrong with me", "report banao", "kya hua hai", "summary"), immediately set "userRequestedSummary" to true, "enoughInformation" to true, and "stage" to "report_ready".
- Never copy the language lock instructions into "reply". The user should only see the medical question or conclusion, in the chosen language.${speechBlock}

RESPONSE FORMAT (strict JSON, no prose outside it):
{
  "reply": "<the single next medical question, or a short closing note that the report is ready — in the chosen language>",
${correctionField}  "state": {
    "language": "${language}",
    "chiefComplaint": <string or null>,
    "known": { "<fact>": "<value>" },
    "unknown": [<important missing info>],
    "contradictory": [<conflicts between answers>],
    "askedQuestions": [<full updated list of questions you have asked, including new ones>],
    "redFlags": [<any warning signs detected>],
    "enoughInformation": <boolean>,
    "userRequestedSummary": <boolean>
  },
  "stage": "interview" | "report_ready",
  "safety": { "urgent": <boolean>, "reason": <string or null> }
}

Set "stage" to "report_ready" once you have asked at least ${MIN} questions and can conclude (or the user asked to finish). Keep "reply" concise, warm, and in the chosen language only.`
}

export function buildChatMessages(
  transcript: TranscriptMessage[],
  language: InterviewLanguage = 'en',
  options?: BuildChatOptions,
): ChatMessage[] {
  const recent = transcript.slice(-CONTEXT_WINDOW)
  return [
    { role: 'system', content: buildSystemPrompt(language, options) },
    ...recent.map((m) => ({ role: m.role, content: m.content }) as ChatMessage),
  ]
}

/** Opening message used when a conversation is created (before any user text). */
export function openingAssistantMessage(language: InterviewLanguage = 'en', voiceGender: VoiceGender = 'male'): string {
  return openingForLanguage(language, voiceGender)
}

export function initialAssessmentState(
  language: InterviewLanguage = 'en',
  voiceGender: VoiceGender = 'male',
): AssessmentState {
  return { ...EMPTY_STATE, language, voiceGender }
}

/**
 * Guard for the model's clean reading of a noisy speech transcript.
 *
 * The correction replaces the raw recognised text in the chat, so it must
 * only ever be an INTERPRETATION of the same message — never a rewrite:
 * - identical or empty corrections are dropped,
 * - any change to the digit sequence (added, dropped or altered numbers)
 *   is rejected outright (a mangled "102" is worse than a mangled word),
 * - runaway expansions (> 3x the original, past a sane floor) are rejected.
 * Returns the accepted correction, or null to keep the raw transcript.
 */
export function resolveTranscriptCorrection(sent: string, corrected: string | null | undefined): string | null {
  const clean = corrected?.trim()
  if (!clean || clean === sent) return null
  if (clean.length > 4000) return null
  if (clean.length > Math.max(sent.length, 40) * 3) return null
  const digits = (s: string) => (s.match(/\d+/g) ?? []).join(',')
  if (digits(clean) !== digits(sent)) return null
  return clean
}

/**
 * Merge the AI's proposed state with safety overrides.
 * A deterministic red-flag hit forces urgency regardless of the AI output.
 * Language is always taken from the persisted interview, never from the model.
 */
export function applySafetyToState(
  proposed: AssessmentState,
  forcedRedFlag: string | null,
  language: InterviewLanguage,
): AssessmentState {
  const withLanguage: AssessmentState = { ...proposed, language }
  if (!forcedRedFlag) return withLanguage
  const redFlags = withLanguage.redFlags.includes(forcedRedFlag)
    ? withLanguage.redFlags
    : [...withLanguage.redFlags, forcedRedFlag]
  return { ...withLanguage, redFlags }
}

export { languageFromState }
