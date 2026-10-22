import type { ChatMessage } from './groq.js'
import { MEDICAL_SAFETY_RULES } from './safety.js'
import type { AssessmentState } from './schemas.js'
import type { MessageRowLike } from './types.js'

/**
 * Builds the prompt that turns an interview transcript into a structured,
 * safety-conscious report (Phase 13). Only user-provided information is used;
 * the AI must never invent findings.
 *
 * Product rule: the REPORT is always written in clear English, regardless of
 * the language the interview itself was conducted in.
 */

export function buildReportPrompt(messages: MessageRowLike[], state: AssessmentState): ChatMessage[] {
  const transcript = messages
    .slice(-80)
    .map((m) => `${m.role === 'user' ? 'User' : 'MagicDoct'}: ${m.content}`)
    .join('\n')

  const system = `You are MagicDoct, preparing a structured health-assessment report from an interview transcript.

${MEDICAL_SAFETY_RULES}

REPORT REQUIREMENTS:
- Produce a DETAILED report. The summary should cover the chief concern, timeline, key answers, safety notes, and what remains uncertain — several paragraphs if the transcript supports it.
- Expand possibleExplanations with clear reasoning (why considered, and explicit uncertainty). Include nextSteps and questionsForClinician that a person could take to a clinician.
- Use ONLY information the user actually provided. Never invent symptoms, history, exam findings, or test results.
- When the transcript includes "[Attached ...]" lines with an automated photo description or values extracted from a test report, treat them as user-provided evidence: reflect them accurately in the summary and explanations. Do not overstate what they show — they are informational observations, not confirmed findings.
- "possibleExplanations" are POSSIBLE causes, never confirmed diagnoses. Each needs an "explanation", a short "whyConsidered", and an explicit "uncertainty".
- "safetyUrgency.level" must be one of: "emergency", "prompt", "routine", "monitor". Choose cautiously; when in doubt, do not under-triage.
- "limitations" must clearly state this is AI-generated informational guidance, not a confirmed diagnosis, and is not a substitute for a qualified healthcare professional.
- Leave sections empty ([]) or null when there is no supporting information — do NOT fill them with guesses.
- "missingInformation" should list what remains unknown and could change the assessment.
- Language: ALWAYS write EVERY user-visible report string (summary, lists, statements, explanations, questions) in clear English — even when the interview transcript itself is in Hindi or Hinglish. JSON keys remain English.

Respond with STRICT JSON matching this shape:
{
  "summary": "<concise overview of the user's reported concern>",
  "reportedSymptoms": ["<symptom + location + relevant characteristics>"],
  "timeline": "<when it began, duration, how it changed> or null,
  "relevantAnswers": [{ "question": "...", "answer": "..." }],
  "possibleExplanations": [{ "explanation": "...", "whyConsidered": "...", "uncertainty": "..." }],
  "missingInformation": ["..."],
  "associatedSymptoms": ["..."],
  "safetyUrgency": { "level": "emergency|prompt|routine|monitor", "statement": "..." },
  "nextSteps": ["..."],
  "questionsForClinician": ["..."],
  "limitations": "<the limitation statement>"
}`

  // Strip server-internal attachment metadata (storage paths, ids) — the
  // analyses already reach the model through the enriched transcript.
  const { attachments: _attachments, ...stateForPrompt } = state
  const stateSummary = `Current structured assessment state (JSON):\n${JSON.stringify(stateForPrompt, null, 2)}`

  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: `Here is the interview transcript and the structured state gathered so far. Generate the report.\n\n${stateSummary}\n\n--- TRANSCRIPT ---\n${transcript}`,
    },
  ]
}
