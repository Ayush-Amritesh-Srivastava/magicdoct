import { describe, it, expect } from 'vitest'
import {
  openingAssistantMessage,
  languageInstructions,
  emergencyGuidance,
  languageFromState,
} from '../src/ai/language.js'
import { buildChatMessages, initialAssessmentState, resolveTranscriptCorrection } from '../src/ai/interview.js'

describe('interview language', () => {
  it('locks Hindi replies to Devanagari and Hinglish to mixed script', () => {
    expect(languageInstructions('hi')).toMatch(/Devanagari/)
    expect(languageInstructions('hinglish')).toMatch(/Hinglish/)
    expect(languageInstructions('en')).toMatch(/English/)
  })

  it('requires a medical question instead of off-topic answers', () => {
    for (const lang of ['en', 'hi', 'hinglish'] as const) {
      expect(languageInstructions(lang)).toMatch(/MEDICAL QUESTIONS ONLY/)
      expect(languageInstructions(lang)).toMatch(/do NOT answer it/)
    }
  })

  it('opens the interview in the chosen language', () => {
    expect(openingAssistantMessage('en')).toMatch(/what is bothering you/i)
    expect(openingAssistantMessage('hi')).toMatch(/नमस्ते/)
    expect(openingAssistantMessage('hinglish')).toMatch(/takleef|तकलीफ/)
  })

  it('persists language on a new assessment state', () => {
    expect(initialAssessmentState('hi').language).toBe('hi')
    expect(languageFromState({})).toBe('en')
  })

  it('puts the language lock into every chat system prompt', () => {
    const msgs = buildChatMessages([], 'hi')
    expect(msgs[0]?.role).toBe('system')
    expect(msgs[0]?.content).toMatch(/Devanagari/)
    expect(msgs[0]?.content).toMatch(/report_ready/)
    expect(emergencyGuidance('hi')).toMatch(/आपातकालीन/)
  })

  it('detects clearly non-medical prompts and provides medical question notices', async () => {
    const { isClearlyNonMedical, nonMedicalNotice } = await import('../src/ai/language.js')
    expect(isClearlyNonMedical('tell me a joke')).toBe(true)
    expect(isClearlyNonMedical('what is 2 + 2')).toBe(true)
    expect(isClearlyNonMedical('write a python script')).toBe(true)
    expect(isClearlyNonMedical('who is the president')).toBe(true)
    expect(isClearlyNonMedical('what is 5/6')).toBe(true)
    expect(isClearlyNonMedical('solve 25 * 4')).toBe(true)
    expect(isClearlyNonMedical('i have severe headache since yesterday')).toBe(false)
    expect(isClearlyNonMedical('fever and body ache')).toBe(false)
    // Medical severity/vitals/ranges must never be mistaken for arithmetic.
    expect(isClearlyNonMedical('the pain is 4/10')).toBe(false)
    expect(isClearlyNonMedical('my BP is 120/80')).toBe(false)
    expect(isClearlyNonMedical('headache for 3-4 days')).toBe(false)

    expect(nonMedicalNotice('en')).toMatch(/medical and health questions only/i)
    expect(nonMedicalNotice('hi')).toMatch(/चिकित्सा एवं स्वास्थ्य संबंधी प्रश्न/)
    expect(nonMedicalNotice('hinglish')).toMatch(/medical ya health-related questions/i)
  })
})

describe('assistant voice gender concord', () => {
  it('opens in feminine Hindi/Hinglish when the speaking voice is female', () => {
    const hiFemale = openingAssistantMessage('hi', 'female')
    expect(hiFemale).toMatch(/कर सकती हूँ/)
    expect(hiFemale).not.toMatch(/सकता हूँ/)
    // The rest of the greeting (neutral polite forms) survives the swap.
    expect(hiFemale).toMatch(/नमस्ते/)

    const hinglishFemale = openingAssistantMessage('hinglish', 'female')
    expect(hinglishFemale).toMatch(/kar sakti hoon/)
    expect(hinglishFemale).not.toMatch(/sakta hoon/)
    expect(hinglishFemale).toMatch(/takleef|तकलीफ/)

    // Male stays the default, and English first person needs no gendering.
    expect(openingAssistantMessage('hi')).toMatch(/सकता हूँ/)
    expect(openingAssistantMessage('hinglish')).toMatch(/kar sakta hoon/)
    expect(openingAssistantMessage('en', 'female')).toBe(openingAssistantMessage('en'))
  })

  it('instructs feminine first-person replies only when a female voice speaks', () => {
    const hiFemale = buildChatMessages([], 'hi', { voiceGender: 'female' })[0]?.content ?? ''
    expect(hiFemale).toMatch(/ASSISTANT VOICE — FEMALE/)
    expect(hiFemale).toMatch(/कर सकती हूँ/)
    // The block names the masculine form only as the thing to avoid.
    expect(hiFemale).toMatch(/never "कर सकता हूँ"/)

    const hinglishFemale = buildChatMessages([], 'hinglish', { voiceGender: 'female' })[0]?.content ?? ''
    expect(hinglishFemale).toMatch(/kar sakti hoon/)

    // Male is the model's natural default — no instruction noise.
    expect(buildChatMessages([], 'hi', { voiceGender: 'male' })[0]?.content).not.toMatch(/ASSISTANT VOICE/)
    expect(buildChatMessages([], 'hi')[0]?.content).not.toMatch(/ASSISTANT VOICE/)
    // English first-person is gender-neutral — nothing to add.
    expect(buildChatMessages([], 'en', { voiceGender: 'female' })[0]?.content).not.toMatch(/ASSISTANT VOICE/)
  })

  it('persists the speaking gender on a new assessment state', () => {
    expect(initialAssessmentState('hi').voiceGender).toBe('male')
    expect(initialAssessmentState('hi', 'female').voiceGender).toBe('female')
    expect(languageFromState({})).toBe('en')
  })
})

describe('speech-input interpretation (voice transcript cleanup)', () => {
  it('adds interpretation rules and correctedUserText only for voice input', () => {
    const voice =
      buildChatMessages([{ role: 'user', content: 'mooja book har' }], 'hinglish', { speechInput: true })[0]
        ?.content ?? ''
    expect(voice).toMatch(/SPEECH INPUT/)
    expect(voice).toMatch(/INTENDED message/)
    expect(voice).toMatch(/correctedUserText/)

    const typed =
      buildChatMessages([{ role: 'user', content: 'I have a fever' }], 'hinglish')[0]?.content ?? ''
    expect(typed).not.toMatch(/SPEECH INPUT/)
    expect(typed).not.toMatch(/correctedUserText/)
  })

  it('accepts a clean reading of the same message', () => {
    expect(resolveTranscriptCorrection('mooja book har', 'mujhe bukhaar hai')).toBe('mujhe bukhaar hai')
    // Whitespace-only differences are normalised away.
    expect(resolveTranscriptCorrection('  fever 2 din se ', ' fever 2 din se ')).toBe('fever 2 din se')
    // Numbers may gain their unit — the digits themselves are untouched.
    expect(resolveTranscriptCorrection('fever 102', 'fever 102 degree')).toBe('fever 102 degree')
  })

  it('keeps the raw transcript when nothing usable comes back', () => {
    expect(resolveTranscriptCorrection('fever', null)).toBeNull()
    expect(resolveTranscriptCorrection('fever', undefined)).toBeNull()
    expect(resolveTranscriptCorrection('fever', '   ')).toBeNull()
    expect(resolveTranscriptCorrection('fever', 'fever')).toBeNull()
  })

  it('rejects any rewrite of numbers — mangled vitals are worse than noise', () => {
    expect(resolveTranscriptCorrection('fever 102', 'fever 12')).toBeNull()
    expect(resolveTranscriptCorrection('fever 102', 'fever one zero two')).toBeNull()
    expect(resolveTranscriptCorrection('pain 4/10', 'pain 6/10')).toBeNull()
    // A correction may never INVENT facts the recogniser never captured.
    expect(resolveTranscriptCorrection('headache', 'headache for 3 days')).toBeNull()
    expect(resolveTranscriptCorrection('take paracetamol', 'take paracetamol 500 mg')).toBeNull()
  })

  it('rejects runaway expansions instead of replacing the message with prose', () => {
    expect(resolveTranscriptCorrection('nahi', 'no'.repeat(200))).toBeNull()
    expect(resolveTranscriptCorrection('x'.repeat(100), 'y'.repeat(4001))).toBeNull()
  })
})
