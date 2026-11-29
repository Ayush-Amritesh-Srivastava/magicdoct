import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js';
import { errors } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { addCredential } from '../services/doctorCredentials.js';

export const accountRouter = Router();

/** True when `tz` is an IANA zone Intl recognises (throws otherwise). */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const optionalText = (max: number) => z.string().trim().max(max);

/**
 * One doctor in the organisation profile (migration 0007). At least one
 * is required: a practice with no doctor cannot be booked against.
 *
 * Sent as an object rather than a bare string so the field can grow
 * (specialty, role) without another wire-format break.
 */
export const doctorSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

/**
 * POST /api/account/practice body.
 *
 * Length caps mirror the CHECK constraints in migration 0004 (and 0007 for
 * the doctor names) so bad input fails here as a friendly 400 instead of a
 * 500 from Postgres. `.trim()` runs before `.min()`, so whitespace-only
 * values are rejected too.
 *
 * `doctors` is the organisation's doctor list; the first name is also
 * denormalised onto `practices.doctor_name` so existing displays and the
 * invite-email fallback keep working.
 */
export const practiceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  doctors: z.array(doctorSchema).min(1).max(50),
  addressLine1: z.string().trim().min(1).max(160),
  addressLine2: optionalText(160).optional(),
  city: z.string().trim().min(1).max(80),
  postalCode: z.string().trim().min(1).max(20),
  country: z.string().trim().min(1).max(80),
  phone: optionalText(40).optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .refine(isValidTimeZone, { message: 'Unknown timezone.' })
    .optional(),
});

export type PracticeInput = z.infer<typeof practiceSchema>;

/**
 * PUT /api/account/practice/doctors body — the editable doctor list.
 *
 * Same shape as `practiceSchema.doctors` so the settings form and the setup
 * form share one wire format and one set of length caps.
 */
export const doctorsUpdateSchema = z.object({
  doctors: z.array(doctorSchema).min(1).max(50),
});

export type DoctorsUpdateInput = z.infer<typeof doctorsUpdateSchema>;

/** PostgREST/Postgres codes that mean the `practices` table is not there yet. */
export function isMissingTable(code: string | undefined): boolean {
  return code === 'PGRST205' || code === '42P01';
}

/**
 * Codes that mean a COLUMN does not exist yet (a later migration adds it).
 * PGRST202: PostgREST cannot find the column in the schema cache;
 * 42703: Postgres `undefined_column`.
 */
export function isMissingColumn(code: string | undefined): boolean {
  return code === 'PGRST202' || code === '42703';
}

/** camelCase form input → the snake_case `practices` row (migration 0004). */
export function practiceRow(userId: string, input: PracticeInput) {
  return {
    user_id: userId,
    name: input.name,
    // Primary doctor: the first of the organisation's doctor list. The
    // full list lives in `doctors` (migration 0007).
    doctor_name: input.doctors[0].name,
    address_line1: input.addressLine1,
    address_line2: input.addressLine2 || null,
    city: input.city,
    postal_code: input.postalCode,
    country: input.country,
    phone: input.phone || null,
    timezone: input.timezone || 'UTC',
  };
}

/**
 * The doctor rows for a freshly created practice (migration 0007).
 * `practiceId` comes from the inserted practice, never from the body.
 *
 * Takes just the `doctors` slice of either wire shape (setup or settings).
 */
export function doctorRows(userId: string, practiceId: string, input: { doctors: { name: string }[] }) {
  return input.doctors.map((doctor) => ({
    user_id: userId,
    practice_id: practiceId,
    name: doctor.name,
  }));
}

/**
 * POST /api/account/practice — create the practice (organisation) account.
 *
 * This is what unlocks the practice-scoped sections of the app, so it is a
 * write and therefore goes through the backend: `requireAuth` re-verifies
 * the JWT and the user id comes from the token, never from the body.
 *
 * One practice per account is enforced by the UNIQUE index on user_id; a
 * second attempt is reported as 409 rather than a 500.
 */
accountRouter.post(
  '/account/practice',
  requireAuth,
  validateBody(practiceSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const input = req.body as PracticeInput;
      const supabase = getSupabaseAdmin();

      const { data, error } = await supabase
        .from('practices')
        .insert(practiceRow(userId, input))
        .select()
        .single();

      if (error) {
        if (isMissingTable(error.code)) {
          // Migration 0004 has not been applied to this deployment.
          logger.error('practice_table_missing', { userId, reason: error.message });
          throw errors.migrationPending();
        }
        if (error.code === '23505') {
          throw errors.conflict('An account already exists for this practice.');
        }
        if (error.code === '23514') {
          // CHECK constraint — length caps above should have caught it.
          throw errors.validation('One of the fields was outside the allowed length.');
        }
        logger.error('practice_create_failed', { userId, reason: error.message });
        throw errors.internal();
      }

      const practice = data as { id: string };

      // The organisation profile is incomplete without its doctors, so a
      // failed doctors insert must not leave a doctorless practice behind.
      const { data: insertedDoctors, error: doctorsError } = await supabase
        .from('doctors')
        .insert(doctorRows(userId, practice.id, input))
        .select('id, name');

      if (doctorsError) {
        await supabase.from('practices').delete().eq('id', practice.id);
        if (isMissingTable(doctorsError.code)) {
          // Migration 0007 has not been applied to this deployment.
          logger.error('doctors_table_missing', { userId, reason: doctorsError.message });
          throw errors.migrationPending();
        }
        if (doctorsError.code === '23514') {
          throw errors.validation('One of the doctor names was outside the allowed length.');
        }
        logger.error('doctors_create_failed', { userId, reason: doctorsError.message });
        throw errors.internal();
      }

      // Every doctor added at setup also gets a generated id + password in
      // the credentials CSV — best effort, so a storage hiccup never blocks
      // creating the practice (the org can re-add and the row stays valid).
      for (const row of (insertedDoctors ?? []) as { id: string; name: string }[]) {
        try {
          await addCredential({ practiceId: practice.id, rowId: row.id, name: row.name });
        } catch (credentialError) {
          logger.warn('doctor_credentials_create_failed', {
            userId,
            rowId: row.id,
            reason: credentialError instanceof Error ? credentialError.message : String(credentialError),
          });
        }
      }

      logger.info('practice_created', { userId, practiceId: practice.id, doctors: input.doctors.length });
      res.status(201).json({ practice: data });
    } catch (e) {
      next(e);
    }
  },
);

/**
 * PUT /api/account/practice/doctors — update the organisation's doctor list.
 *
 * The settings page owns this after account creation: the setup form only
 * runs once (it redirects to the dashboard when a practice already exists),
 * so without this endpoint there would be no way to add or remove a doctor.
 *
 * The update is a DIFF, not a wipe: a doctor whose name is unchanged keeps
 * its row (and its id), so `appointments.doctor_id` — which points at these
 * rows with ON DELETE SET NULL — keeps resolving for past bookings. Only
 * genuinely new names are inserted and only removed names are deleted.
 *
 * Order matters: fetch first (a missing `doctors` table — migration 0007 —
 * fails before anything is changed), then insert, then delete.
 */
accountRouter.put(
  '/account/practice/doctors',
  requireAuth,
  validateBody(doctorsUpdateSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const input = req.body as DoctorsUpdateInput;
      const supabase = getSupabaseAdmin();

      const { data: practice, error: practiceError } = await supabase
        .from('practices')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle();

      if (practiceError) {
        if (isMissingTable(practiceError.code)) {
          logger.error('practice_table_missing', { userId, reason: practiceError.message });
          throw errors.migrationPending();
        }
        logger.error('practice_lookup_failed', { userId, reason: practiceError.message });
        throw errors.internal();
      }
      if (!practice) {
        throw errors.validation('Create your organisation profile before editing its doctors.');
      }

      // Existing rows, oldest first — the first row with a given name is the
      // one kept when that name appears again in the submitted list.
      const { data: existing, error: listError } = await supabase
        .from('doctors')
        .select('id, name')
        .eq('practice_id', practice.id)
        .order('created_at', { ascending: true });

      if (listError) {
        if (isMissingTable(listError.code)) {
          logger.error('doctors_table_missing', { userId, reason: listError.message });
          throw errors.migrationPending();
        }
        logger.error('doctors_list_failed', { userId, reason: listError.message });
        throw errors.internal();
      }

      const rows = (existing ?? []) as { id: string; name: string }[];
      const keepIds = new Set<string>();
      const toInsert: { user_id: string; practice_id: string; name: string }[] = [];

      for (const doctor of input.doctors) {
        const match = rows.find((row) => row.name === doctor.name && !keepIds.has(row.id));
        if (match) keepIds.add(match.id);
        else toInsert.push({ user_id: userId, practice_id: practice.id, name: doctor.name });
      }

      const toDelete = rows.filter((row) => !keepIds.has(row.id)).map((row) => row.id);

      if (toInsert.length > 0) {
        const { error: insertError } = await supabase.from('doctors').insert(toInsert);

        if (insertError) {
          if (isMissingTable(insertError.code)) {
            logger.error('doctors_table_missing', { userId, reason: insertError.message });
            throw errors.migrationPending();
          }
          if (insertError.code === '23514') {
            throw errors.validation('One of the doctor names was outside the allowed length.');
          }
          logger.error('doctors_insert_failed', { userId, reason: insertError.message });
          throw errors.internal();
        }
      }

      if (toDelete.length > 0) {
        const { error: deleteError } = await supabase.from('doctors').delete().in('id', toDelete);

        if (deleteError) {
          // The list was fetched a moment ago, so the table exists: this is a
          // real failure. The extra rows are harmless — retrying converges.
          logger.error('doctors_delete_failed', { userId, reason: deleteError.message });
          throw errors.internal();
        }
      }

      // Keep the denormalised primary doctor in step with the new list.
      const { error: renameError } = await supabase
        .from('practices')
        .update({
          doctor_name: input.doctors[0].name,
          updated_at: new Date().toISOString(),
        })
        .eq('id', practice.id);

      if (renameError) {
        logger.error('practice_rename_failed', { userId, reason: renameError.message });
        throw errors.internal();
      }

      logger.info('doctors_updated', {
        userId,
        practiceId: practice.id,
        doctors: input.doctors.length,
        inserted: toInsert.length,
        deleted: toDelete.length,
      });
      res.json({ doctors: input.doctors });
    } catch (e) {
      next(e);
    }
  },
);

/**
 * DELETE /api/account — full account deletion.
 *
 * Deletes the Supabase Auth user. All application rows (profiles,
 * conversations, messages, reports, practices) are removed automatically
 * through ON DELETE CASCADE foreign keys. Verified by re-checking the JWT
 * first.
 */
accountRouter.delete('/account', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const supabase = getSupabaseAdmin();

    const { error } = await supabase.auth.admin.deleteUser(userId);
    if (error) {
      logger.error('account_delete_failed', { userId, reason: error.message });
      throw errors.internal();
    }

    logger.info('account_deleted', { userId });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});
