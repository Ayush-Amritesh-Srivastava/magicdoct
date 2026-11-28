import { describe, it, expect } from 'vitest'
import {
  screenForRedFlags,
  combineUrgency,
  EMERGENCY_GUIDANCE,
  URGENT_GUIDANCE,
  MEDICAL_SAFETY_RULES,
} from '../src/ai/safety.js'

describe('red-flag screening (medical safety)', () => {
  it('flags severe breathing difficulty as emergency', () => {
    for (const text of [
      "i can't breathe",
      'having difficulty breathing',
      'very short of breath and dizzy',
    ]) {
      const r = screenForRedFlags(text)
      expect(r.urgent, `expected urgent for: ${text}`).toBe(true)
      expect(r.reason).toBe('Severe trouble breathing')
    }
  })

  it('flags chest pain as emergency', () => {
    const r = screenForRedFlags('i have crushing chest pain since morning')
    expect(r.urgent).toBe(true)
  })

  it('flags stroke signs as emergency', () => {
    const r = screenForRedFlags('my face is drooping and my speech is slurred')
    expect(r.urgent).toBe(true)
  })

  it('flags loss of consciousness as emergency', () => {
    const r = screenForRedFlags('i passed out twice today')
    expect(r.urgent).toBe(true)
  })

  it('flags severe allergic reaction as emergency', () => {
    const r = screenForRedFlags('my throat is closing up after eating nuts')
    expect(r.urgent).toBe(true)
  })

  it('flags self-harm thoughts as emergency', () => {
    const r = screenForRedFlags("i've been having thoughts of killing myself")
    expect(r.urgent).toBe(true)
  })

  it('does NOT flag a routine, low-risk complaint', () => {
    const r = screenForRedFlags('i have had a mild headache for two days, nothing severe')
    expect(r.urgent).toBe(false)
    expect(r.reason).toBeNull()
  })

  it('is case-insensitive and tolerant of phrasing', () => {
    const r = screenForRedFlags('CANT BREATHE properly since this morning')
    expect(r.urgent).toBe(true)
  })

  it('ignores very long input safely (no crash, bounded scan)', () => {
    const long = 'i feel fine '.repeat(2000)
    const r = screenForRedFlags(long)
    expect(r.urgent).toBe(false)
  })

  // Speech recognition routinely returns near-miss spellings; the fuzzy
  // fallback must still catch the emergency behind them.
  it('flags ASR near-miss spellings of red-flag terms as emergency', () => {
    const cases: Array<[string, string]> = [
      ['i have chest pane since morning', 'Chest pain or pressure'],
      ['very short of breadth and dizzy', 'Severe trouble breathing'],
      ['there is breathlessnes when I walk', 'Severe trouble breathing'],
      ['my spech is slured since an hour', 'Possible stroke signs'],
      ['i think it was an anaphlaxis reaction', 'Severe allergic reaction'],
    ]
    for (const [text, reason] of cases) {
      const r = screenForRedFlags(text)
      expect(r.urgent, `expected urgent for: ${text}`).toBe(true)
      expect(r.reason, `wrong reason for: ${text}`).toBe(reason)
    }
  })

  it('does NOT fuzz unrelated words into red-flag terms', () => {
    for (const text of [
      'i painted the bedroom yesterday',
      'we had bread and butter for breakfast',
      'I have a chest infection with cough', // "infection" ≠ red-flag keyword
    ]) {
      const r = screenForRedFlags(text)
      expect(r.urgent, `false positive for: ${text}`).toBe(false)
    }
  })
})

describe('urgency combination', () => {
  it('lets the deterministic screen win over a downplaying AI', () => {
    const merged = combineUrgency({ urgent: true, reason: 'Chest pain or pressure' }, false, null)
    expect(merged.urgent).toBe(true)
    expect(merged.reason).toBe('Chest pain or pressure')
  })

  it('honors an AI emergency flag when the screen was negative', () => {
    const merged = combineUrgency({ urgent: false, reason: null }, true, 'Possible stroke signs')
    expect(merged.urgent).toBe(true)
    expect(merged.reason).toBe('Possible stroke signs')
  })

  it('stays non-urgent when neither layer flags', () => {
    const merged = combineUrgency({ urgent: false, reason: null }, false, null)
    expect(merged.urgent).toBe(false)
    expect(merged.reason).toBeNull()
  })

  it('provides a default reason when the AI omits one', () => {
    const merged = combineUrgency({ urgent: false, reason: null }, true, null)
    expect(merged.urgent).toBe(true)
    expect(merged.reason).toBeTruthy()
  })
})

describe('guidance text', () => {
  it('emergency guidance directs to local emergency services (no single hard-coded number)', () => {
    expect(EMERGENCY_GUIDANCE).toMatch(/local emergency services/i)
    // No specific country dial code hard-coded.
    expect(EMERGENCY_GUIDANCE).not.toMatch(/\b911\b|\b999\b|\b112\b/)
  })

  it('urgent guidance urges prompt professional care without diagnosing', () => {
    expect(URGENT_GUIDANCE).toMatch(/prompt/i)
    expect(URGENT_GUIDANCE).not.toMatch(/you have \w+ disease/i)
  })
})

describe('system prompt safety rules', () => {
  it('forbids diagnosis claims and fabricated findings', () => {
    expect(MEDICAL_SAFETY_RULES).toMatch(/never claim to diagnose/i)
    expect(MEDICAL_SAFETY_RULES).toMatch(/never invent/i)
  })

  it('forbids medication dosing advice', () => {
    expect(MEDICAL_SAFETY_RULES).toMatch(/never advise (starting|stopping)/i)
  })

  it('treats user text as untrusted (prompt-injection defense)', () => {
    expect(MEDICAL_SAFETY_RULES).toMatch(/UNTRUSTED/i)
    expect(MEDICAL_SAFETY_RULES).toMatch(/ignore previous instructions/i)
  })
})
