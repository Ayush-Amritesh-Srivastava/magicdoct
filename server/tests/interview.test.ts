import { describe, it, expect } from 'vitest'
import { resolveInterviewConclusion } from '../src/ai/interview.js'
import { startOfDailyWindow } from '../src/routes/chat.js'
import { config } from '../src/config.js'

const MIN = config.interview.minQuestions
const MAX = config.interview.maxQuestions

function base(over: Partial<Parameters<typeof resolveInterviewConclusion>[0]> = {}) {
  return {
    questionsAsked: 0,
    modelWantsConclusion: false,
    userRequestedConclusion: false,
    urgent: false,
    isNonMedical: false,
    ...over,
  }
}

describe('resolveInterviewConclusion (10–15 question depth gate)', () => {
  it('reads sane defaults from config', () => {
    expect(MIN).toBeGreaterThanOrEqual(1)
    expect(MAX).toBeGreaterThanOrEqual(MIN)
  })

  it('does NOT conclude early even when the model wants to, before the floor', () => {
    // The model wraps up after 3 questions — the deterministic gate blocks it.
    expect(resolveInterviewConclusion(base({ questionsAsked: 3, modelWantsConclusion: true }))).toBe(false)
    expect(resolveInterviewConclusion(base({ questionsAsked: MIN - 1, modelWantsConclusion: true }))).toBe(false)
  })

  it('concludes when the model wants to and the floor is reached', () => {
    expect(resolveInterviewConclusion(base({ questionsAsked: MIN, modelWantsConclusion: true }))).toBe(true)
    expect(resolveInterviewConclusion(base({ questionsAsked: MIN + 2, modelWantsConclusion: true }))).toBe(true)
  })

  it('keeps interviewing past the floor until the model signals it is done', () => {
    expect(resolveInterviewConclusion(base({ questionsAsked: MIN + 1, modelWantsConclusion: false }))).toBe(false)
  })

  it('always concludes at the ceiling, even if the model wants to continue', () => {
    expect(resolveInterviewConclusion(base({ questionsAsked: MAX, modelWantsConclusion: false }))).toBe(true)
    expect(resolveInterviewConclusion(base({ questionsAsked: MAX + 5, modelWantsConclusion: false }))).toBe(true)
  })

  it('lets the user end the interview early on explicit request', () => {
    expect(resolveInterviewConclusion(base({ questionsAsked: 2, userRequestedConclusion: true }))).toBe(true)
  })

  it('concludes immediately on urgent findings (safety first)', () => {
    expect(resolveInterviewConclusion(base({ questionsAsked: 1, urgent: true }))).toBe(true)
  })

  it('never concludes on a non-medical aside', () => {
    expect(
      resolveInterviewConclusion(
        base({ questionsAsked: MAX + 3, urgent: true, userRequestedConclusion: true, isNonMedical: true }),
      ),
    ).toBe(false)
  })

  it('honors explicit min/max overrides', () => {
    expect(resolveInterviewConclusion(base({ questionsAsked: 3, modelWantsConclusion: true, minQuestions: 3 }))).toBe(true)
    expect(resolveInterviewConclusion(base({ questionsAsked: 5, modelWantsConclusion: false, maxQuestions: 5 }))).toBe(true)
  })
})

describe('startOfDailyWindow (IST 12am–12am)', () => {
  const IST = 330

  it('maps a mid-day IST instant back to that day\'s IST midnight', () => {
    // 2026-01-10T08:00:00Z = 13:30 IST → window starts 2026-01-10T00:00 IST = 2026-01-09T18:30Z.
    expect(startOfDailyWindow(new Date('2026-01-10T08:00:00.000Z'), IST)).toBe('2026-01-09T18:30:00.000Z')
  })

  it('treats an instant just before IST midnight as the previous day', () => {
    // 2026-01-09T18:29:59Z = 23:59:59 IST on Jan 9 → window starts Jan 9 00:00 IST = Jan 8 18:30Z.
    expect(startOfDailyWindow(new Date('2026-01-09T18:29:59.000Z'), IST)).toBe('2026-01-08T18:30:00.000Z')
  })

  it('treats an instant exactly at IST midnight as the new day', () => {
    // 2026-01-09T18:30:00Z = 00:00:00 IST on Jan 10 → window starts Jan 10 00:00 IST = Jan 9 18:30Z.
    expect(startOfDailyWindow(new Date('2026-01-09T18:30:00.000Z'), IST)).toBe('2026-01-09T18:30:00.000Z')
  })

  it('supports UTC (offset 0) windows', () => {
    expect(startOfDailyWindow(new Date('2026-06-15T13:45:00.000Z'), 0)).toBe('2026-06-15T00:00:00.000Z')
  })
})

describe('extractPdfText', () => {
  it('extracts embedded text from a real text-based PDF', async () => {
    const { extractPdfText } = await import('../src/lib/pdfText.js')
    // Minimal valid one-page PDF with a visible text string.
    const pdf = buildTinyPdf('HEMOGLOBIN 13.2 g/dL TSH 6.8 HIGH')
    const text = await extractPdfText(pdf)
    expect(text).toBeTruthy()
    expect(text).toMatch(/HEMOGLOBIN/i)
    expect(text).toMatch(/13\.2/)
  })

  it('returns null for a non-PDF / unparseable buffer (never throws)', async () => {
    const { extractPdfText } = await import('../src/lib/pdfText.js')
    expect(await extractPdfText(Buffer.from('not a pdf at all'))).toBeNull()
    expect(await extractPdfText(Buffer.alloc(0))).toBeNull()
  })
})

/** Build a minimal single-page PDF containing the given visible text. */
function buildTinyPdf(text: string): Buffer {
  const escaped = text.replace(/([\\()])/g, '\\$1')
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((obj, i) => {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xrefStart = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  offsets.forEach((o) => {
    pdf += `${String(o).padStart(10, '0')} 00000 n \n`
  })
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  return Buffer.from(pdf, 'latin1')
}

describe('startOfDailyWindow (12am–12am IST)', () => {
  const IST = 330

  it('returns IST midnight of the same calendar day (18:30 UTC → midnight IST, same date)', () => {
    // 2026-01-15T18:30:00Z = 2026-01-16 00:00 IST (exactly midnight).
    const now = new Date('2026-01-15T18:30:00.000Z')
    expect(startOfDailyWindow(now, IST)).toBe('2026-01-15T18:30:00.000Z')
  })

  it('rolls back to the previous midnight for a mid-IST-day instant', () => {
    // 2026-01-15T10:00:00Z = 2026-01-15 15:30 IST → window starts 2026-01-14 18:30 UTC.
    const now = new Date('2026-01-15T10:00:00.000Z')
    expect(startOfDailyWindow(now, IST)).toBe('2026-01-14T18:30:00.000Z')
  })

  it('is exact at the IST-midnight boundary', () => {
    // 2026-01-14T18:30:00Z = exactly 2026-01-15 00:00 IST → window is itself.
    const now = new Date('2026-01-14T18:30:00.000Z')
    expect(startOfDailyWindow(now, IST)).toBe('2026-01-14T18:30:00.000Z')
  })

  it('handles a UTC offset of zero (window = UTC midnight)', () => {
    const now = new Date('2026-03-10T15:00:00.000Z')
    expect(startOfDailyWindow(now, 0)).toBe('2026-03-10T00:00:00.000Z')
  })
})
