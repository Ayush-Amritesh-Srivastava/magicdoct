/**
 * Hand-written types matching supabase/migrations.
 *
 * In a hosted setup these are normally generated with:
 *   npx supabase gen types typescript --project-id <ref> > src/lib/database.types.ts
 * They are written by hand here so the project type-checks before a
 * Supabase project exists. Keep in sync with the migrations.
 */

export type MessageRole = 'user' | 'assistant'
export type ConversationStatus = 'active' | 'completed'
export type ConversationStage = 'interview' | 'report_ready'

export interface Profile {
  id: string
  created_at: string
}

export interface Conversation {
  id: string
  user_id: string
  created_at: string
  expires_at: string
  last_activity_at: string
  status: ConversationStatus
  current_stage: ConversationStage
  assessment_state: Record<string, unknown>
}

export interface Message {
  id: string
  conversation_id: string
  user_id: string
  role: MessageRole
  content: string
  sequence_number: number
  client_message_id: string | null
  created_at: string
  expires_at: string
}

export interface Report {
  id: string
  conversation_id: string
  user_id: string
  created_at: string
  expires_at: string
  storage_path: string | null
  report_data: HealthReport
}

/**
 * The structured health report (Phase 13). Sections are nullable so the
 * AI is never forced to invent content for a section it has no data for.
 */
export interface HealthReport {
  summary: string
  reportedSymptoms: string[]
  timeline: string | null
  relevantAnswers: { question: string; answer: string }[]
  possibleExplanations: { explanation: string; whyConsidered: string; uncertainty: string }[]
  missingInformation: string[]
  associatedSymptoms: string[]
  safetyUrgency: {
    level: 'emergency' | 'prompt' | 'routine' | 'monitor'
    statement: string
  }
  nextSteps: string[]
  questionsForClinician: string[]
  limitations: string
}
