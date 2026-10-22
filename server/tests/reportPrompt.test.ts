import { describe, it, expect } from 'vitest'
import { buildReportPrompt } from '../src/ai/reportPrompt.js'
import { initialAssessmentState } from '../src/ai/interview.js'

describe('buildReportPrompt', () => {
  const transcript = [
    { role: 'user' as const, content: 'मुझे कल से सिरदर्द है' },
    { role: 'assistant' as const, content: 'क्या आपको बुखार भी है?' },
  ]

  it('always requires an English report regardless of the interview language', () => {
    for (const language of ['en', 'hi', 'hinglish'] as const) {
      const msgs = buildReportPrompt(transcript, initialAssessmentState(language))
      expect(msgs[0]?.role).toBe('system')
      const system = msgs[0]?.content ?? ''
      // The chat may be Hindi/Hinglish — the report is still English.
      expect(system).toMatch(/in clear English/)
      expect(system).toMatch(/even when the interview transcript itself is in Hindi or Hinglish/)
      expect(system).not.toMatch(/in Hindi using Devanagari/)
      expect(system).not.toMatch(/Write EVERY user-visible report string in Hinglish/)
    }
  })

  it('includes the transcript and the structured state for the report', () => {
    const msgs = buildReportPrompt(transcript, initialAssessmentState('hinglish'))
    const user = msgs[1]?.content ?? ''
    expect(user).toMatch(/सिरदर्द/)
    expect(user).toMatch(/"language": "hinglish"/)
  })
})
