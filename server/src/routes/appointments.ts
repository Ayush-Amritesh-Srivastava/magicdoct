import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js';
import { errors } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { config } from '../config.js';
import { isSmtpConfigured, renderAssessmentInvite } from '../lib/email.js';
import { INVITE_TOKEN_RE } from '../lib/inviteAccess.js';
import { isMissingColumn, isMissingTable } from './account.js';
import {
  appointmentRetentionCutoff,
  isValidSlot,
  parseAvailability,
  slotsForDate,
  weekdayKey,
  withPriority,
  zonedInstant,
  type Availability,
} from '../lib/schedule.js';

export const appointmentsRouter = Router();

/** Matches the CHECK constraint in migration 0005. Exported for tests. */
export { INVITE_TOKEN_RE };

interface AppointmentRow {
  id: string;
  practice_id: string;
  user_id: string;
  /** The doctor the patient is seeing; null for pre-0007 bookings. */
  doctor_id: string | null;
  patient_name: string;
  patient_email: string;
  scheduled_for: string;
  reason: string | null;
  invite_token: string;
  invite_status: 'pending' | 'sent' | 'failed';
  invite_sent_at: string | null;
  invite_error: string | null;
  created_at: string;
  updated_at: string;
}

interface PracticeSummary {
  name: string;
  doctor_name: string;
  timezone: string;
}

/** Report readiness for the assessment linked to an appointment (via its invite). */
export interface AppointmentReport {
  conversationId: string;
  createdAt: string;
  expiresAt: string;
}

/**
 * Body for booking an appointment. Length caps mirror the 0005 CHECK
 * constraints so bad input fails here as a friendly 400, not a 500.
 *
 * Preferred shape: `scheduledDate` (YYYY-MM-DD) + `slot` (HH:mm) — the
 * server turns that pair into an instant in the practice's timezone and
 * validates it against the doctor's published availability. A raw ISO
 * `scheduledFor` is still accepted for callers that already know the
 * instant (and for pre-availability setups).
 */
export const createAppointmentSchema = z
  .object({
    patientName: z.string().trim().min(1).max(120),
    patientEmail: z.string().trim().toLowerCase().email().max(254),
    /** ISO-8601 with offset — the client sends `Date#toISOString()`. */
    scheduledFor: z.iso.datetime().optional(),
    /** Calendar date the visit happens on, `YYYY-MM-DD`. */
    scheduledDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date.')
      .optional(),
    /** Time slot on that date, `HH:mm`, from the doctor's availability. */
    slot: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a HH:mm time slot.')
      .optional(),
    reason: z.string().trim().max(500).optional(),
    /**
     * The doctor this visit is with. Optional: bookings against a practice
     * whose migration 0007 has not been applied still work, and the invite
     * email falls back to `practices.doctor_name` when it is absent.
     */
    doctorId: z.string().uuid().optional(),
  })
  .refine((v) => v.scheduledFor || (v.scheduledDate && v.slot), {
    message: 'Choose a date and a time slot for this appointment.',
    path: ['scheduledDate'],
  });

export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

/** 32 URL-safe chars — enough entropy that the token cannot be guessed. */
export function newInviteToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Absolute link the patient follows; matches what the email contains. */
export function inviteUrlFor(token: string): string {
  return `${config.email.appBaseUrl}/invite/${token}`;
}

/** Loads an appointment only if the verified session owns it. */
async function getOwnAppointment(userId: string, appointmentId: unknown): Promise<AppointmentRow> {
  const id = Array.isArray(appointmentId) ? appointmentId[0] : appointmentId;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw errors.notFound('appointment');
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('appointments')
    .select('*')
    .eq('user_id', userId)
    .eq('id', id)
    .maybeSingle();

  if (error) {
    logger.error('appointment_lookup_failed', { userId, reason: error.message });
    throw errors.internal();
  }
  if (!data) throw errors.notFound('appointment');
  return data as AppointmentRow;
}

/** The practice this appointment belongs to (name/timezone for the email). */
async function getOwnPractice(userId: string, practiceId: string): Promise<PracticeSummary> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('practices')
    .select('name, doctor_name, timezone')
    .eq('user_id', userId)
    .eq('id', practiceId)
    .maybeSingle();

  if (error) {
    logger.error('practice_lookup_failed', { userId, reason: error.message });
    throw errors.internal();
  }
  if (!data) throw errors.notFound('practice');
  return data as PracticeSummary;
}

/**
 * The booked doctor's name, or null when there is no doctor link (pre-0007
 * booking, deleted doctor, or migration 0007 not applied) — callers fall
 * back to `practices.doctor_name` in that case.
 */
async function getDoctorName(userId: string, doctorId: string | null): Promise<string | null> {
  if (!doctorId) return null;
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('doctors')
    .select('name')
    .eq('user_id', userId)
    .eq('id', doctorId)
    .maybeSingle();

  if (error) {
    // Missing migration is a normal "no doctor link", not a failure.
    if (isMissingTable(error.code)) return null;
    logger.error('doctor_lookup_failed', { userId, reason: error.message });
    return null;
  }
  return (data as { name: string } | null)?.name ?? null;
}

/**
 * POST /api/appointments — book a visit and mint its invite code.
 *
 * The owner comes from the verified JWT, never from the body, and the
 * invite token is generated server-side so a client cannot choose one.
 */
appointmentsRouter.post(
  '/appointments',
  requireAuth,
  rateLimit(30),
  validateBody(createAppointmentSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const input = req.body as CreateAppointmentInput;
      const supabase = getSupabaseAdmin();

      // A booking only makes sense against an existing practice account.
      // Timezone is needed to turn date + slot into a real instant.
      const { data: practice, error: practiceError } = await supabase
        .from('practices')
        .select('id, timezone')
        .eq('user_id', userId)
        .maybeSingle();
      if (practiceError) {
        logger.error('practice_lookup_failed', { userId, reason: practiceError.message });
        throw errors.internal();
      }
      if (!practice) {
        throw errors.validation('Create your practice account before booking an appointment.');
      }
      const timezone = (practice as { timezone?: string | null }).timezone || 'UTC';

      // The doctor must belong to this owner's practice — never trust the
      // id from the body without checking it.
      let availability: Availability | null = null;
      if (input.doctorId) {
        const { data: doctor, error: doctorError } = await supabase
          .from('doctors')
          .select('id, availability')
          .eq('user_id', userId)
          .eq('practice_id', practice.id)
          .eq('id', input.doctorId)
          .maybeSingle();

        if (doctorError) {
          if (isMissingTable(doctorError.code)) {
            // Migration 0007 not applied — book without a doctor selection.
            logger.info('doctors_table_missing', { userId });
          } else if (isMissingColumn(doctorError.code)) {
            // Availability column (0009) not applied yet — book the instant only.
            logger.info('doctor_availability_column_missing', { userId });
          } else {
            logger.error('doctor_lookup_failed', { userId, reason: doctorError.message });
            throw errors.internal();
          }
        } else if (!doctor) {
          throw errors.validation('Choose one of your doctors for this appointment.');
        } else if ((doctor as { availability?: unknown }).availability) {
          try {
            availability = parseAvailability((doctor as { availability?: unknown }).availability);
          } catch {
            availability = null;
          }
        }
      }

      // Resolve the wall-clock pair to the exact instant to store.
      let scheduledFor = input.scheduledFor;
      if (input.scheduledDate && input.slot) {
        const day = weekdayKey(input.scheduledDate);
        if (!day) throw errors.validation('Choose a valid calendar date.');
        if (!isValidSlot(input.slot)) throw errors.validation('Choose a valid time slot (HH:mm).');

        // Only offer slots the doctor actually works that weekday. A doctor
        // with no published availability (or a pre-0009 setup) books freely.
        if (availability) {
          const slots = slotsForDate(availability, input.scheduledDate);
          if (!slots || !slots.includes(input.slot)) {
            throw errors.validation(
              slots
                ? `That doctor does not see patients at ${input.slot} on this day.`
                : `That doctor does not see patients on this day.`,
            );
          }
        }

        try {
          scheduledFor = zonedInstant(input.scheduledDate, input.slot, timezone);
        } catch {
          throw errors.validation('Could not resolve that date and time in the practice timezone.');
        }
      }
      if (!scheduledFor) {
        throw errors.validation('Choose a date and a time slot for this appointment.');
      }

      let { data, error } = await supabase
        .from('appointments')
        .insert({
          practice_id: practice.id,
          user_id: userId,
          doctor_id: input.doctorId ?? null,
          patient_name: input.patientName,
          patient_email: input.patientEmail,
          scheduled_for: scheduledFor,
          reason: input.reason || null,
          invite_token: newInviteToken(),
        })
        .select()
        .single();

      // Migration 0007 not applied → the doctor_id column does not exist.
      // Book anyway rather than failing the whole visit.
      if (error && input.doctorId && isMissingColumn(error.code)) {
        logger.info('doctor_column_missing', { userId });
        ({ data, error } = await supabase
          .from('appointments')
          .insert({
            practice_id: practice.id,
            user_id: userId,
            patient_name: input.patientName,
            patient_email: input.patientEmail,
            scheduled_for: scheduledFor,
            reason: input.reason || null,
            invite_token: newInviteToken(),
          })
          .select()
          .single());
      }

      if (error) {
        logger.error('appointment_create_failed', { userId, reason: error.message });
        throw errors.internal();
      }

      const appointment = data as AppointmentRow;
      logger.info('appointment_created', { userId, appointmentId: appointment.id });
      res.status(201).json({
        appointment,
        inviteUrl: inviteUrlFor(appointment.invite_token),
        emailConfigured: isSmtpConfigured(),
      });
    } catch (e) {
      next(e);
    }
  },
);

/**
 * The report of the assessment linked to an appointment (via the invite
 * token → conversation → report), or null when no report is ready yet.
 *
 * Ownership note: the conversation belongs to the PATIENT's account while
 * the appointment belongs to the practice — so this walks appointment_id
 * only, never a user_id. Callers must have already proven they own the
 * appointment (practice/doctor scope on the appointment row itself).
 *
 * Retention note: the linked conversation's deadline is appointment + 6h
 * (migration 0006), so a report found here is only ever surfaced inside that
 * window — the report/PDF access paths still enforce expiry independently.
 */
export async function findLinkedReport(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  appointmentId: string,
): Promise<AppointmentReport | null> {
  const { data: conversation, error: conversationError } = await supabase
    .from('conversations')
    .select('id, created_at, expires_at, status, current_stage')
    .eq('appointment_id', appointmentId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (conversationError) return null;
  const linked = (conversation ?? null) as {
    id: string;
    created_at: string;
    expires_at: string;
    status: string;
    current_stage: string;
  } | null;

  const reachedReport =
    linked !== null &&
    (linked.current_stage === 'report_ready' || linked.status === 'completed');
  if (!linked || !reachedReport) return null;

  const { data: report } = await supabase
    .from('reports')
    .select('id')
    .eq('conversation_id', linked.id)
    .maybeSingle();
  if (!report) return null;

  return { conversationId: linked.id, createdAt: linked.created_at, expiresAt: linked.expires_at };
}

/** GET /api/appointments — the practice's bookings, newest visit first. */
appointmentsRouter.get('/appointments', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('appointments')
      .select('*')
      .eq('user_id', userId)
      // Older than a month → the maintenance job purges them; skip here too.
      .gte('scheduled_for', appointmentRetentionCutoff())
      .order('scheduled_for', { ascending: false })
      .limit(100);

    if (error) {
      logger.error('appointment_list_failed', { userId, reason: error.message });
      throw errors.internal();
    }

    const appointments = (data ?? []) as AppointmentRow[];
    // Booking-order number within each shared time slot (#1, #2, …).
    const numbered = withPriority(appointments);
    // Attach the linked assessment's report (once generated) so the booking
    // page can deep-link straight to it instead of the doctor hunting through
    // the dashboard. Null while the patient is still assessing.
    const withReport = await Promise.all(
      numbered.map(async (appointment) => ({
        ...appointment,
        report: await findLinkedReport(supabase, appointment.id),
      })),
    );

    res.json({
      appointments: withReport,
      emailConfigured: isSmtpConfigured(),
    });
  } catch (e) {
    next(e);
  }
});

/**
 * DELETE /api/appointments/:id — cancel a booking.
 *
 * The row owns the invite token, so deleting it also revokes the patient's
 * link (GET /api/invites/:token 404s from then on). A conversation already
 * linked to it keeps its data: the FK is ON DELETE SET NULL (migration
 * 0007) and its retention deadline was computed when the assessment began.
 */
appointmentsRouter.delete('/appointments/:id', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const appointment = await getOwnAppointment(userId, req.params.id);
    const supabase = getSupabaseAdmin();

    const { error } = await supabase.from('appointments').delete().eq('id', appointment.id);
    if (error) {
      logger.error('appointment_delete_failed', { userId, appointmentId: appointment.id, reason: error.message });
      throw errors.internal();
    }

    logger.info('appointment_cancelled', { userId, appointmentId: appointment.id });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

/**
 * POST /api/appointments/:id/preview — render the assessment email only.
 *
 * Nothing is delivered and no row is touched: this exists so the practice
 * can see exactly what the patient would receive (and copy the link) before
 * any SMTP relay is wired up.
 */
appointmentsRouter.post(
  '/appointments/:id/preview',
  requireAuth,
  rateLimit(60),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const appointment = await getOwnAppointment(userId, req.params.id);
      const practice = await getOwnPractice(userId, appointment.practice_id);

      const replyTo = req.user!.email;
      if (!replyTo) {
        throw errors.validation('Your account has no email address to use as the reply-to.');
      }

      const inviteUrl = inviteUrlFor(appointment.invite_token);
      const mail = renderAssessmentInvite({
        to: appointment.patient_email,
        replyTo,
        patientName: appointment.patient_name,
        practiceName: practice.name,
        // The booked doctor, falling back to the practice's primary doctor.
        doctorName:
          (await getDoctorName(userId, appointment.doctor_id)) ?? practice.doctor_name,
        scheduledFor: appointment.scheduled_for,
        timeZone: practice.timezone,
        url: inviteUrl,
      });

      logger.info('appointment_invite_previewed', {
        userId,
        appointmentId: appointment.id,
      });

      res.json({
        preview: mail,
        inviteUrl,
        emailConfigured: isSmtpConfigured(),
      });
    } catch (e) {
      next(e);
    }
  },
);

/**
 * GET /api/invites/:token — public preview for the emailed link.
 *
 * Unauthenticated on purpose: the patient has no account yet. It returns
 * appointment identity only — never the email address, address, or phone —
 * and the token is a 32-char capability, so it is rate limited by IP.
 */
appointmentsRouter.get('/invites/:token', rateLimit(30), async (req, res, next) => {
  try {
    const raw = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
    if (!raw || !INVITE_TOKEN_RE.test(raw)) throw errors.notFound('invitation');

    const supabase = getSupabaseAdmin();
    let { data, error } = await supabase
      .from('appointments')
      .select(
        'patient_name, scheduled_for, reason, practices ( name, doctor_name, timezone ), doctors ( name )',
      )
      .eq('invite_token', raw)
      .maybeSingle();

    // Migration 0007 not applied → the doctors embed does not resolve.
    // The invite still works; the primary doctor name is used instead.
    if (error && isMissingTable(error.code)) {
      logger.info('doctors_table_missing', { reason: error.message });
      ({ data, error } = await supabase
        .from('appointments')
        .select('patient_name, scheduled_for, reason, practices ( name, doctor_name, timezone )')
        .eq('invite_token', raw)
        .maybeSingle());
    }

    if (error) {
      logger.error('invite_lookup_failed', { reason: error.message });
      throw errors.internal();
    }
    if (!data) throw errors.notFound('invitation');

    // PostgREST returns the nested to-one relations as objects.
    const practice = data.practices as unknown as {
      name: string;
      doctor_name: string;
      timezone: string;
    } | null;
    if (!practice) throw errors.notFound('invitation');
    const doctor = (data as { doctors?: unknown }).doctors as { name: string } | null;

    res.json({
      invite: {
        patientName: data.patient_name,
        scheduledFor: data.scheduled_for,
        reason: data.reason,
        practiceName: practice.name,
        // The booked doctor, falling back to the practice's primary doctor.
        doctorName: doctor?.name ?? practice.doctor_name,
        // Not sensitive, and it lets the page show the visit at the same
        // wall-clock time the email quoted.
        timeZone: practice.timezone,
      },
    });
  } catch (e) {
    next(e);
  }
});
