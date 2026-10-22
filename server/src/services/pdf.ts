import { jsPDF } from 'jspdf'
import type { HealthReportOutput } from '../ai/schemas.js'

/**
 * PDF generation (Phase 15) — runs server-side so the browser never needs the
 * report data twice and the same renderer is used for storage + download.
 *
 * Handles page breaks by tracking the cursor and calling addPage() when the
 * content would overflow. Safety warnings and the limitation statement are
 * always rendered.
 */

const PAGE_W = 210 // A4 width in mm
const PAGE_H = 297
const MARGIN_X = 18
const CONTENT_W = PAGE_W - MARGIN_X * 2
const BOTTOM = PAGE_H - 18

const LEVEL_LABEL: Record<HealthReportOutput['safetyUrgency']['level'], string> = {
  emergency: 'EMERGENCY — SEEK CARE NOW',
  prompt: 'PROMPT — SEEK CARE SOON',
  routine: 'ROUTINE — DISCUSS WITH A PROFESSIONAL',
  monitor: 'MONITOR — SELF-CARE & OBSERVE',
}

interface Cursor {
  y: number
  page: number
}

function ensureSpace(doc: jsPDF, cursor: Cursor, needed: number) {
  if (cursor.y + needed > BOTTOM) {
    doc.addPage()
    cursor.page += 1
    cursor.y = 24
  }
}

/** Render a body paragraph with word wrapping; advances the cursor. */
function paragraph(doc: jsPDF, cursor: Cursor, text: string, opts: { size?: number; gap?: number } = {}) {
  const size = opts.size ?? 10
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(size)
  doc.setTextColor(40, 40, 40)
  const lines = doc.splitTextToSize(text, CONTENT_W) as string[]
  for (const line of lines) {
    ensureSpace(doc, cursor, size * 0.5 + 2)
    doc.text(line, MARGIN_X, cursor.y)
    cursor.y += size * 0.5 + 1.5
  }
  cursor.y += opts.gap ?? 3
}

function sectionHeading(doc: jsPDF, cursor: Cursor, title: string) {
  ensureSpace(doc, cursor, 16)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.setTextColor(14, 116, 144) // brand primary
  doc.text(title, MARGIN_X, cursor.y)
  cursor.y += 6
  // Divider
  doc.setDrawColor(220, 220, 220)
  doc.line(MARGIN_X, cursor.y - 2, MARGIN_X + CONTENT_W, cursor.y - 2)
  cursor.y += 2
}

function bulletList(doc: jsPDF, cursor: Cursor, items: string[]) {
  for (const item of items) {
    const size = 10
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(size)
    doc.setTextColor(40, 40, 40)
    const wrapped = doc.splitTextToSize(`• ${item}`, CONTENT_W - 4) as string[]
    for (let i = 0; i < wrapped.length; i++) {
      ensureSpace(doc, cursor, size * 0.5 + 2)
      doc.text(wrapped[i], MARGIN_X + (i === 0 ? 0 : 4), cursor.y)
      cursor.y += size * 0.5 + 1.5
    }
    cursor.y += 1.5
  }
  cursor.y += 1
}

export async function buildReportPdf(report: HealthReportOutput, expiresAt: string): Promise<Uint8Array> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const cursor: Cursor = { y: 24, page: 1 }

  // Header
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(18)
  doc.setTextColor(14, 116, 144)
  doc.text('MagicDoct — Health Assessment Report', MARGIN_X, cursor.y)
  cursor.y += 8
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(120, 120, 120)
  doc.text(`Generated: ${new Date().toLocaleString()}`, MARGIN_X, cursor.y)
  cursor.y += 4
  doc.text(`Available until: ${new Date(expiresAt).toLocaleString()} (data is deleted after this)`, MARGIN_X, cursor.y)
  cursor.y += 8

  // Safety banner (always shown, first).
  sectionHeading(doc, cursor, 'Safety & Urgency')
  const label = LEVEL_LABEL[report.safetyUrgency.level]
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(
    report.safetyUrgency.level === 'emergency' ? 185 : report.safetyUrgency.level === 'prompt' ? 160 : 40,
    report.safetyUrgency.level === 'emergency' ? 28 : 100,
    28,
  )
  doc.text(label, MARGIN_X, cursor.y)
  cursor.y += 6
  paragraph(doc, cursor, report.safetyUrgency.statement, { size: 10 })

  // Summary
  sectionHeading(doc, cursor, 'Assessment Summary')
  paragraph(doc, cursor, report.summary)

  // Reported symptoms
  if (report.reportedSymptoms.length) {
    sectionHeading(doc, cursor, 'Reported Symptoms')
    bulletList(doc, cursor, report.reportedSymptoms)
  }

  // Timeline
  if (report.timeline) {
    sectionHeading(doc, cursor, 'Timeline')
    paragraph(doc, cursor, report.timeline)
  }

  // Relevant answers
  if (report.relevantAnswers.length) {
    sectionHeading(doc, cursor, 'Relevant Answers')
    for (const a of report.relevantAnswers) {
      ensureSpace(doc, cursor, 12)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(10)
      doc.setTextColor(40, 40, 40)
      doc.text(`Q: ${a.question}`, MARGIN_X, cursor.y)
      cursor.y += 5
      paragraph(doc, cursor, `A: ${a.answer}`, { size: 10, gap: 2 })
    }
  }

  // Possible explanations
  if (report.possibleExplanations.length) {
    sectionHeading(doc, cursor, 'Possible Explanations (not a diagnosis)')
    for (const e of report.possibleExplanations) {
      paragraph(doc, cursor, e.explanation, { size: 10, gap: 1 })
      paragraph(doc, cursor, `Why considered: ${e.whyConsidered}`, { size: 9, gap: 1 })
      paragraph(doc, cursor, `Uncertainty: ${e.uncertainty}`, { size: 9, gap: 3 })
    }
  }

  // Missing information
  if (report.missingInformation.length) {
    sectionHeading(doc, cursor, 'Missing or Uncertain Information')
    bulletList(doc, cursor, report.missingInformation)
  }

  // Associated symptoms
  if (report.associatedSymptoms.length) {
    sectionHeading(doc, cursor, 'Associated Symptoms & Context')
    bulletList(doc, cursor, report.associatedSymptoms)
  }

  // Next steps
  if (report.nextSteps.length) {
    sectionHeading(doc, cursor, 'Recommended Next Steps')
    bulletList(doc, cursor, report.nextSteps)
  }

  // Questions for clinician
  if (report.questionsForClinician.length) {
    sectionHeading(doc, cursor, 'Questions to Discuss With a Healthcare Professional')
    bulletList(doc, cursor, report.questionsForClinician)
  }

  // Limitations — always shown.
  sectionHeading(doc, cursor, 'Limitations')
  paragraph(doc, cursor, report.limitations)

  // Footer with page numbers on every page.
  const total = doc.getNumberOfPages()
  for (let i = 1; i <= total; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(150, 150, 150)
    doc.text('MagicDoct — informational guidance only, not a medical diagnosis.', MARGIN_X, PAGE_H - 10)
    doc.text(`Page ${i} of ${total}`, PAGE_W - MARGIN_X, PAGE_H - 10, { align: 'right' })
  }

  return new Uint8Array(doc.output('arraybuffer'))
}
