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

/**
 * Practice / organisation account (supabase/migrations/0004).
 *
 * Account metadata rather than health data: no `expires_at`, no 24h
 * retention. One row per user (`user_id` is unique).
 */
export interface Practice {
  id: string
  user_id: string
  name: string
  doctor_name: string
  address_line1: string
  address_line2: string | null
  city: string
  postal_code: string
  country: string
  phone: string | null
  timezone: string
  created_at: string
  updated_at: string
}

/**
 * A doctor in the practice's organisation profile (migration 0007).
 *
 * Account metadata, not health data: no `expires_at`, no 24h retention.
 * One row per doctor; created with the practice account and removable.
 */
export interface Doctor {
  id: string
  user_id: string
  practice_id: string
  name: string
  created_at: string
  updated_at: string
  /** Working days → time slots (HH:mm), migration 0009. `{}` = none yet. */
  availability?: DoctorAvailability
}

/** One doctor's published schedule: weekday keys → `HH:mm` slots. */
export type DoctorAvailability = Partial<Record<string, string[]>>

/** Invite dispatch state for an appointment (migration 0005). */
export type AppointmentInviteStatus = 'pending' | 'sent' | 'failed'

/**
 * A booked visit plus the invite code used to email the patient their
 * assessment link (supabase/migrations/0005).
 *
 * Account metadata, not health data: no `expires_at`, no 24h retention.
 */
export interface Appointment {
  id: string
  practice_id: string
  user_id: string
  /** The doctor this visit is with; null for bookings made before 0007. */
  doctor_id: string | null
  patient_name: string
  patient_email: string
  /** ISO timestamp of the visit. */
  scheduled_for: string
  reason: string | null
  /** The code embedded in the emailed assessment link. */
  invite_token: string
  invite_status: AppointmentInviteStatus
  invite_sent_at: string | null
  invite_error: string | null
  created_at: string
  updated_at: string
  /** The linked assessment's report, once the patient has generated it (0006 + report flow). */
  report?: AppointmentReport | null
  /** Booking-order number inside this time slot (1 = first booked). */
  priority?: number
  /** How many appointments share this exact time slot. */
  slotCount?: number
}

/** A report once its linked assessment is ready (see `Appointment.report`). */
export interface AppointmentReport {
  conversationId: string
  createdAt: string
  expiresAt: string
}

export interface Conversation {
  id: string
  user_id: string
  created_at: string
  /** Visit + 6h when linked to an appointment, otherwise created + 24h. */
  expires_at: string
  last_activity_at: string
  status: ConversationStatus
  current_stage: ConversationStage
  assessment_state: Record<string, unknown>
  /** Set when the assessment was started from an emailed invite link. */
  appointment_id?: string | null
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
