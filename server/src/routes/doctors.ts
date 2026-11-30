import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireDoctor } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js';
import { errors } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import {
  addCredential,
  listCredentials,
  removeCredential,
  signDoctorSession,
  verifyCredentials,
} from '../services/doctorCredentials.js';
import { findLinkedReport } from './appointments.js';
import { isMissingTable } from './account.js';

export const doctorsRouter = Router();

interface PracticeRow {
  id: string;
  name: string;
}

/** The organisation account's practice (one per user, UNIQUE index). */
async function getOwnPracticeRow(userId: string): Promise<PracticeRow> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('practices')
    .select('id, name')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    if (isMissingTable(error.code)) {
      logger.error('practice_table_missing', { userId, reason: error.message });
      throw errors.migrationPending();
    }
    logger.error('practice_lookup_failed', { userId, reason: error.message });
    throw errors.internal();
  }
  if (!data) throw errors.validation('Create your organisation profile before adding doctors.');
  return data as PracticeRow;
}

const nameSchema = z.object({ name: z.string().trim().min(1).max(120) });
const loginSchema = z.object({
  doctorId: z.string().trim().min(4).max(32),
  password: z.string().min(1).max(64),
});

/** A doctor row must still exist for the session to be worth anything. */
async function assertDoctorExists(rowId: string, practiceId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('doctors')
    .select('id')
    .eq('id', rowId)
    .eq('practice_id', practiceId)
    .maybeSingle();
  if (error && !isMissingTable(error.code)) {
    logger.error('doctor_lookup_failed', { reason: error.message });
    throw errors.internal();
  }
  if (!data) throw errors.unauthorized();
}

/* ---- Doctor sign-in (CSV credentials, no Supabase Auth) ---------------- */

doctorsRouter.post('/doctors/login', rateLimit(10), validateBody(loginSchema), async (req, res, next) => {
  try {
    const { doctorId, password } = req.body as z.infer<typeof loginSchema>;
    const credential = await verifyCredentials(doctorId, password);
    if (!credential) {
      logger.warn('doctor_login_failed', { doctorId });
      // One message for both failure kinds — never reveal which half was off.
      throw errors.unauthorized();
    }

    const supabase = getSupabaseAdmin();
    const { data: practice } = await supabase
      .from('practices')
      .select('name')
      .eq('id', credential.practiceId)
      .maybeSingle();

    const token = signDoctorSession({
      practiceId: credential.practiceId,
      doctorId: credential.doctorId,
      name: credential.name,
      practiceName: (practice as { name: string } | null)?.name ?? 'your organisation',
    });

    logger.info('doctor_login_succeeded', { practiceId: credential.practiceId, doctorId: credential.doctorId });
    res.json({
      token,
      doctor: {
        doctorId: credential.doctorId,
        name: credential.name,
        practiceName: (practice as { name: string } | null)?.name ?? 'your organisation',
      },
    });
  } catch (e) {
    next(e);
  }
});

doctorsRouter.get('/doctors/me', requireDoctor, async (req, res, next) => {
  try {
    const session = req.doctor!;
    // The credential row is what the session was minted from; if the doctor
    // was removed from the organisation, the login is dead immediately.
    const rows = await listCredentials();
    const credential = rows.find((row) => row.doctorId === session.doctorId);
    if (!credential) throw errors.unauthorized();
    await assertDoctorExists(credential.rowId, session.practiceId);

    res.json({
      doctor: {
        doctorId: session.doctorId,
        name: session.name,
        practiceName: session.practiceName,
      },
    });
  } catch (e) {
    next(e);
  }
});

/**
 * GET /api/doctors/appointments — a signed-in doctor's schedule.
 *
 * NEAREST first: upcoming visits ascending from soonest to farthest, then
 * past visits (most recent first) so nothing disappears off the top.
 */

/** Columns the schedule endpoint needs (a full `appointments` row). */
export interface ScheduleRow {
  id: string;
  user_id: string;
  practice_id: string;
  doctor_id: string | null;
  patient_name: string;
  patient_email: string;
  scheduled_for: string;
  reason: string | null;
  invite_status: string;
  /** Patient invite token — lets the doctor re-share the link in person. */
  invite_token?: string | null;
}

/**
 * Sort a schedule the way a doctor reads it: the visit happening NEXT is at
 * the top (soonest first among upcoming), and finished visits below it run
 * most-recent-first. Pure — exported so tests can pin the ordering down.
 */
export function sortSchedule<T extends { scheduled_for: string }>(rows: T[], now: number): T[] {
  return [...rows].sort((a, b) => {
    const aAhead = Date.parse(a.scheduled_for) >= now;
    const bAhead = Date.parse(b.scheduled_for) >= now;
    if (aAhead !== bAhead) return aAhead ? -1 : 1;
    return aAhead
      ? a.scheduled_for.localeCompare(b.scheduled_for) // nearest → farthest
      : b.scheduled_for.localeCompare(a.scheduled_for); // recent → old
  });
}

doctorsRouter.get('/doctors/appointments', requireDoctor, async (req, res, next) => {
  try {
    const session = req.doctor!;
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('appointments')
      .select('*')
      .eq('practice_id', session.practiceId)
      .order('scheduled_for', { ascending: true })
      .limit(100);

    if (error) {
      if (isMissingTable(error.code)) throw errors.migrationPending();
      logger.error('doctor_appointments_failed', { practiceId: session.practiceId, reason: error.message });
      throw errors.internal();
    }

    const rows = (data ?? []) as ScheduleRow[];

    // Doctor names for the "with …" column come from the practice's own list.
    const { data: doctorRows } = await supabase
      .from('doctors')
      .select('id, name')
      .eq('practice_id', session.practiceId);
    const doctorNames = new Map(
      ((doctorRows ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]),
    );

    const now = Date.now();
    // Order FIRST (pure, unit-tested), then enrich in parallel — Promise.all
    // keeps the sorted order.
    const ordered = sortSchedule(rows, now);
    const withReport = await Promise.all(
      ordered.map(async (row) => ({
        ...row,
        doctorName: (row.doctor_id && doctorNames.get(row.doctor_id)) || session.name,
        upcoming: Date.parse(row.scheduled_for) >= now,
        report: await findLinkedReport(supabase, row.user_id, row.id),
      })),
    );

    res.json({ appointments: withReport });
  } catch (e) {
    next(e);
  }
});

/* ---- Organisation side: manage doctors (name in → id + password out) -- */

doctorsRouter.get('/account/doctors', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const practice = await getOwnPracticeRow(userId);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('doctors')
      .select('id, name, created_at')
      .eq('practice_id', practice.id)
      .order('created_at', { ascending: true });

    if (error) {
      if (isMissingTable(error.code)) throw errors.migrationPending();
      logger.error('doctors_list_failed', { userId, reason: error.message });
      throw errors.internal();
    }

    const credentials = (await listCredentials()).filter((row) => row.practiceId === practice.id);
    const byRowId = new Map(credentials.map((row) => [row.rowId, row]));

    res.json({
      doctors: ((data ?? []) as { id: string; name: string; created_at: string }[]).map((row) => {
        const credential = byRowId.get(row.id);
        return {
          id: row.id,
          name: row.name,
          doctorId: credential?.doctorId ?? null,
          password: credential?.password ?? null,
          createdAt: credential?.createdAt ?? row.created_at,
        };
      }),
    });
  } catch (e) {
    next(e);
  }
});

/**
 * POST /api/account/doctors — add a doctor from its NAME alone.
 *
 * The id and password are generated here and stored in the credentials CSV;
 * the organisation reads them back through GET /api/account/doctors (and
 * hands them to the doctor in person). No Supabase Auth account is created.
 */
doctorsRouter.post('/account/doctors', requireAuth, validateBody(nameSchema), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const { name } = req.body as z.infer<typeof nameSchema>;
    const practice = await getOwnPracticeRow(userId);
    const supabase = getSupabaseAdmin();

    const { data: existing, error: listError } = await supabase
      .from('doctors')
      .select('id')
      .eq('practice_id', practice.id);
    if (listError) {
      if (isMissingTable(listError.code)) throw errors.migrationPending();
      logger.error('doctors_list_failed', { userId, reason: listError.message });
      throw errors.internal();
    }
    if ((existing ?? []).length >= 50) {
      throw errors.validation('An organisation can have at most 50 doctors.');
    }

    const { data: row, error: insertError } = await supabase
      .from('doctors')
      .insert({ user_id: userId, practice_id: practice.id, name })
      .select('id, name')
      .single();

    if (insertError) {
      if (isMissingTable(insertError.code)) throw errors.migrationPending();
      if (insertError.code === '23514') throw errors.validation('That name is outside the allowed length.');
      logger.error('doctor_insert_failed', { userId, reason: insertError.message });
      throw errors.internal();
    }

    try {
      const credential = await addCredential({ practiceId: practice.id, rowId: row.id, name: row.name });
      res.status(201).json({
        doctor: {
          id: row.id,
          name: row.name,
          doctorId: credential.doctorId,
          password: credential.password,
          createdAt: credential.createdAt,
        },
      });
    } catch (credentialError) {
      // No credentials → no login: roll the row back rather than half-add.
      await supabase.from('doctors').delete().eq('id', row.id);
      logger.error('doctor_credentials_failed', {
        userId,
        reason: credentialError instanceof Error ? credentialError.message : String(credentialError),
      });
      throw errors.internal();
    }
  } catch (e) {
    next(e);
  }
});

doctorsRouter.delete('/account/doctors/:id', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const practice = await getOwnPracticeRow(userId);
    const supabase = getSupabaseAdmin();
    const rowId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    const { data: row, error } = await supabase
      .from('doctors')
      .select('id')
      .eq('id', rowId ?? '')
      .eq('practice_id', practice.id)
      .maybeSingle();
    if (error) {
      if (isMissingTable(error.code)) throw errors.migrationPending();
      logger.error('doctor_lookup_failed', { userId, reason: error.message });
      throw errors.internal();
    }
    if (!row) throw errors.notFound('doctor');

    const { error: deleteError } = await supabase.from('doctors').delete().eq('id', row.id);
    if (deleteError) {
      logger.error('doctor_delete_failed', { userId, reason: deleteError.message });
      throw errors.internal();
    }

    try {
      await removeCredential(row.id);
    } catch (credentialError) {
      // The row is gone; a stale CSV line cannot log in (me/ appointments
      // check the doctors row). Never fail the user's delete over it.
      logger.warn('doctor_credentials_remove_failed', {
        userId,
        rowId: row.id,
        reason: credentialError instanceof Error ? credentialError.message : String(credentialError),
      });
    }

    res.status(204).end();
  } catch (e) {
    next(e);
  }
});
