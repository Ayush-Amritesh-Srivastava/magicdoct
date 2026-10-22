import { describe, it, expect } from 'vitest'
import { parseModelJson, chatTurnSchema, healthReportSchema } from '../src/ai/schemas.js'

const validTurn = {
  reply: 'Where is the pain located?',
  state: {
    chiefComplaint: 'headache',
    known: { onset: 'this morning' },
    unknown: ['location'],
    contradictory: [],
    askedQuestions: ['Where is the pain located?'],
    redFlags: [],
    enoughInformation: false,
    userRequestedSummary: false,
  },
  stage: 'interview',
  safety: { urgent: false, reason: null },
}

describe('parseModelJson', () => {
  it('parses a clean JSON object', () => {
    const turn = parseModelJson(JSON.stringify(validTurn), chatTurnSchema)
    expect(turn.reply).toBe('Where is the pain located?')
    expect(turn.stage).toBe('interview')
    expect(turn.safety.urgent).toBe(false)
  })

  it('applies defaults for omitted optional fields', () => {
    const minimal = {
      reply: 'Got it — any nausea?',
      state: { chiefComplaint: 'headache' },
    }
    const turn = parseModelJson(JSON.stringify(minimal), chatTurnSchema)
    expect(turn.state.unknown).toEqual([])
    expect(turn.state.askedQuestions).toEqual([])
    expect(turn.state.language).toBe('en')
    // Speaking-voice gender is server-managed — the model never writes it.
    expect(turn.state.voiceGender).toBe('male')
    expect(turn.stage).toBe('interview')
    expect(turn.safety.urgent).toBe(false)
    expect(turn.correctedUserText).toBeUndefined()
  })

  it('carries correctedUserText through for voice input', () => {
    const withCorrection = parseModelJson(
      JSON.stringify({ ...validTurn, correctedUserText: 'mujhe bukhaar hai 2 din se' }),
      chatTurnSchema,
    )
    expect(withCorrection.correctedUserText).toBe('mujhe bukhaar hai 2 din se')

    // Overlong corrections fail validation and trip the turn's one retry —
    // the raw transcript is kept rather than replaced by prose.
    expect(() =>
      parseModelJson(JSON.stringify({ ...validTurn, correctedUserText: 'x'.repeat(4001) }), chatTurnSchema),
    ).toThrow()
  })

  it('extracts JSON wrapped in prose or code fences', () => {
    const wrapped = 'Sure! Here is the JSON:\n```json\n' + JSON.stringify(validTurn) + '\n```'
    const turn = parseModelJson(wrapped, chatTurnSchema)
    expect(turn.reply).toBe('Where is the pain located?')
  })

  it('throws on garbage (no JSON) rather than returning partial data', () => {
    expect(() => parseModelJson('I am not going to return JSON today.', chatTurnSchema)).toThrow()
  })

  it('throws when JSON fails schema validation', () => {
    // "reply" empty violates min(1); "stage" invalid.
    const bad = { ...validTurn, reply: '', stage: 'diagnose' }
    expect(() => parseModelJson(JSON.stringify(bad), chatTurnSchema)).toThrow()
  })

  it('throws on unbalanced JSON', () => {
    expect(() => parseModelJson('{"reply": "hi", "state": {', chatTurnSchema)).toThrow()
  })
})

describe('healthReportSchema', () => {
  it('accepts a fully-populated report', () => {
    const report = {
      summary: 'Recurring mild headaches.',
      reportedSymptoms: ['Headache, frontal'],
      timeline: 'Started two days ago.',
      relevantAnswers: [{ question: 'Severity?', answer: 'Mild' }],
      possibleExplanations: [
        { explanation: 'Tension-type headache.', whyConsidered: 'Mild, frontal.', uncertainty: 'Not certain.' },
      ],
      missingInformation: ['Sleep quality'],
      associatedSymptoms: [],
      safetyUrgency: { level: 'routine', statement: 'Routine follow-up is reasonable.' },
      nextSteps: ['Monitor and rest.'],
      questionsForClinician: ['Could stress be a trigger?'],
      limitations: 'This is AI-generated informational guidance, not a diagnosis.',
    }
    const parsed = healthReportSchema.safeParse(report)
    expect(parsed.success).toBe(true)
  })

  it('rejects a report with an invalid urgency level', () => {
    const report = {
      summary: 'x',
      safetyUrgency: { level: 'critical', statement: 'y' },
      limitations: 'z',
    }
    const parsed = healthReportSchema.safeParse(report)
    expect(parsed.success).toBe(false)
  })

  it('rejects an empty limitation statement (must always be present)', () => {
    const report = {
      summary: 'x',
      safetyUrgency: { level: 'routine', statement: 'y' },
      limitations: '',
    }
    const parsed = healthReportSchema.safeParse(report)
    expect(parsed.success).toBe(false)
  })
})
