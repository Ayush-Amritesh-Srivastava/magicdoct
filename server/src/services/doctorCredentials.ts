/**
 * Organisation doctor credentials (CSV in Supabase Storage).
 *
 * Doctors do NOT get a Supabase Auth account. When the organisation adds a
 * doctor it sends only the name; this service generates a machine id
 * (`DOC-XXXXXX`) and a password, and appends them to ONE CSV file in a
 * private bucket — `doctor-credentials.csv`:
 *
 *   practice_id,row_id,doctor_id,name,password,created_at
 *
 * The file is readable/writable only through the service role (no client
 * storage policies exist for the bucket), so credentials never leave the
 * backend: the org sees its own doctors' ids/passwords through authenticated
 * endpoints, and a doctor signs in by posting the pair for verification.
 *
 * Writes are read-modify-write, so they are serialised through an in-process
 * lock; the API surface is small (a practice adds/removes a doctor rarely).
 */
import { randomInt, createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js';
import { logger } from '../lib/logger.js';

export interface DoctorCredential {
  /** Owner practice (`practices.id`). */
  practiceId: string;
  /** `doctors.id` row this credential belongs to (exact join key). */
  rowId: string;
  /** Generated login id the doctor types, e.g. `DOC-A7K2M9`. */
  doctorId: string;
  name: string;
  password: string;
  createdAt: string;
}

const CSV_OBJECT = 'doctor-credentials.csv';
const CSV_HEADER = ['practice_id', 'row_id', 'doctor_id', 'name', 'password', 'created_at'] as const;

/** No confusable characters (0/O, 1/I/l) — doctors type this by hand. */
const ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PASSWORD_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DOCTOR_ID_PREFIX = 'DOC-';
const DOCTOR_ID_LENGTH = 6;
const PASSWORD_LENGTH = 8;

/** Unbiased random string from an alphabet (crypto-backed). */
function randomFrom(alphabet: string, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

export function generateDoctorId(): string {
  return `${DOCTOR_ID_PREFIX}${randomFrom(ID_ALPHABET, DOCTOR_ID_LENGTH)}`;
}

export function generatePassword(): string {
  const password = randomFrom(PASSWORD_ALPHABET, PASSWORD_LENGTH);
  // Always usable as a password: at least one digit and one case mix.
  if (!/[0-9]/.test(password)) {
    const idx = randomInt(password.length);
    const digit = '23456789'[randomInt(8)];
    return password.slice(0, idx) + digit + password.slice(idx + 1);
  }
  return password;
}

/* ---- CSV primitives --------------------------------------------------- */

export function csvEscape(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** RFC-4180-ish reader: quoted fields, "" escapes, CR/LF terminated rows. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\n') {
      endRow();
    } else if (ch === '\r') {
      // ignore; the following \n ends the row
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

function rowsToCredentials(rows: string[][]): DoctorCredential[] {
  const out: DoctorCredential[] = [];
  for (const row of rows) {
    // Skip the header and any malformed line (never trust the file's shape).
    if (row.length < 6) continue;
    const [practiceId, rowId, doctorId, name, password, createdAt] = row;
    if (!practiceId || !rowId || !doctorId) continue;
    if (practiceId === CSV_HEADER[0]) continue;
    out.push({ practiceId, rowId, doctorId, name, password, createdAt });
  }
  return out;
}

function serialize(credentials: DoctorCredential[]): string {
  const lines = [
    CSV_HEADER.join(','),
    ...credentials.map((c) =>
      [c.practiceId, c.rowId, c.doctorId, c.name, c.password, c.createdAt]
        .map(csvEscape)
        .join(','),
    ),
  ];
  return `${lines.join('\n')}\n`;
}

/* ---- Storage access (serialised) --------------------------------------- */

let lock: Promise<unknown> = Promise.resolve();

/** Run `fn` exclusively — read-modify-write on one shared file. */
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn, fn);
  lock = run.catch(() => undefined);
  return run;
}

async function downloadCsv(): Promise<string> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.storage.from(config.doctors.bucket).download(CSV_OBJECT);
  if (error) {
    // A missing file simply means no doctor has credentials yet.
    const message = (error.message ?? '').toLowerCase();
    if (message.includes('not found') || message.includes('404') || message.includes('no rows')) {
      return '';
    }
    logger.error('doctor_credentials_read_failed', { reason: error.message });
    throw new Error('Could not read the doctor credentials file.');
  }
  return data ? await data.text() : '';
}

async function uploadCsv(text: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.storage
    .from(config.doctors.bucket)
    .upload(CSV_OBJECT, text, { contentType: 'text/csv', upsert: true });
  if (error) {
    logger.error('doctor_credentials_write_failed', { reason: error.message });
    throw new Error('Could not save the doctor credentials file.');
  }
}

async function mutate(fn: (rows: DoctorCredential[]) => DoctorCredential[]): Promise<void> {
  await withLock(async () => {
    const rows = await downloadCsv();
    const next = fn(rowsToCredentials(parseCsv(rows)));
    await uploadCsv(serialize(next));
  });
}

/* ---- Public API -------------------------------------------------------- */

/** Every credential in the file (org endpoints filter by practice id). */
export function listCredentials(): Promise<DoctorCredential[]> {
  return withLock(async () => rowsToCredentials(parseCsv(await downloadCsv())));
}

export async function addCredential(input: {
  practiceId: string;
  rowId: string;
  name: string;
}): Promise<DoctorCredential> {
  return withLock(async () => {
    const rows = rowsToCredentials(parseCsv(await downloadCsv()));

    // Collision guard — 6 chars over a 31-symbol alphabet, but never assume.
    let doctorId = generateDoctorId();
    for (let attempt = 0; attempt < 5 && rows.some((r) => r.doctorId === doctorId); attempt++) {
      doctorId = generateDoctorId();
    }
    if (rows.some((r) => r.doctorId === doctorId)) {
      throw new Error('Could not generate a unique doctor id.');
    }

    const credential: DoctorCredential = {
      practiceId: input.practiceId,
      rowId: input.rowId,
      doctorId,
      name: input.name,
      password: generatePassword(),
      createdAt: new Date().toISOString(),
    };
    await uploadCsv(serialize([...rows, credential]));
    logger.info('doctor_credentials_created', { practiceId: input.practiceId, doctorId });
    return credential;
  });
}

export async function removeCredential(rowId: string): Promise<void> {
  return mutate((rows) => rows.filter((r) => r.rowId !== rowId));
}

export async function removeCredentialsForPractice(practiceId: string): Promise<void> {
  return mutate((rows) => rows.filter((r) => r.practiceId !== practiceId));
}

/**
 * Verify a login pair. Constant-time on the password (hashed comparison),
 * case-insensitive on the typed id, and deliberately identical for
 * "unknown id" and "wrong password".
 */
export async function verifyCredentials(doctorId: string, password: string): Promise<DoctorCredential | null> {
  const rows = await listCredentials();
  const wantedId = doctorId.trim().toUpperCase();
  const match = rows.find((row) => row.doctorId.toUpperCase() === wantedId);
  if (!match) {
    // Spend comparable time so a miss is not distinguishable by timing.
    comparePassword(password, password);
    return null;
  }
  return comparePassword(match.password, password) ? match : null;
}

function comparePassword(expected: string, provided: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/* ---- Stateless doctor session ------------------------------------------ */

export interface DoctorSession {
  practiceId: string;
  doctorId: string;
  /** `doctors.id` row — scopes the schedule to THIS doctor, not the practice. */
  rowId?: string;
  name: string;
  practiceName: string;
  /** Unix seconds. */
  exp: number;
}

function sessionSecret(): string {
  // Explicit secret first; the service-role key is server-only entropy and
  // a fine fallback (it is never sent to a browser).
  return config.doctors.sessionSecret || config.supabase.serviceRoleKey || 'magicdoct-doctor-session-dev-secret';
}

export function signDoctorSession(payload: Omit<DoctorSession, 'exp'>, now = Date.now()): string {
  const session: DoctorSession = {
    ...payload,
    exp: Math.floor(now / 1000) + Math.round(config.doctors.sessionTtlMs / 1000),
  };
  const body = Buffer.from(JSON.stringify(session)).toString('base64url');
  const sig = createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyDoctorSession(token: string): DoctorSession | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const session = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as DoctorSession;
    if (!session.practiceId || !session.doctorId || typeof session.exp !== 'number') return null;
    if (session.exp * 1000 < Date.now()) return null;
    return session;
  } catch {
    return null;
  }
}
