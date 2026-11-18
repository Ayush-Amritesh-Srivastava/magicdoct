import { useState } from 'react'
import { Check, Copy, Database } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * "Connect database" panel.
 *
 * One snippet per database provider — each connects once, then fetches the
 * appointment list and adds new appointments. Pick your provider from the
 * tabs. Every secret is a `________` placeholder; nothing real is embedded.
 */

const providers = [
  {
    id: 'postgres',
    label: 'PostgreSQL',
    driver: 'npm install pg',
    source: 'Supabase: Dashboard → Settings → Database → Connection string. Any Postgres: your host/port/db/user/password.',
    code: `// ============================================================
// PostgreSQL — connect once, then fetch and add appointments.
// npm install pg
// ============================================================
import pg from 'pg'
import { randomBytes } from 'node:crypto'

// ---- 1. Connection — replace every ________ ----
const pool = new pg.Pool({
  host: '________',          // e.g. db.xxxxx.supabase.co
  port: 5432,
  database: '________',      // e.g. postgres
  user: '________',          // e.g. postgres
  password: '________',
  ssl: { rejectUnauthorized: false },
})

// ---- 2. Fetch appointments automatically ----
export async function fetchAppointments(userId) {
  const { rows } = await pool.query(
    \`select id, patient_name, patient_email, scheduled_for, reason,
            doctor_id, invite_token, invite_status, invite_sent_at
     from public.appointments
     where user_id = $1
     order by scheduled_for desc
     limit 100\`,
    [userId],
  )
  return rows
}

// ---- 3. Add an appointment ----
export async function addAppointment({
  userId, practiceId, patientName, patientEmail, scheduledFor, reason, doctorId,
}) {
  const inviteToken = randomBytes(24).toString('base64url')  // 32 URL-safe chars
  const { rows } = await pool.query(
    \`insert into public.appointments
       (practice_id, user_id, doctor_id, patient_name, patient_email,
        scheduled_for, reason, invite_token)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning *\`,
    [practiceId, userId, doctorId ?? null, patientName, patientEmail, scheduledFor, reason ?? null, inviteToken],
  )
  return rows[0]
}

// ---- 4. Use them ----
// const list   = await fetchAppointments('________')   // user uuid
// const booked = await addAppointment({
//   userId: '________', practiceId: '________',
//   patientName: '________', patientEmail: '________',
//   scheduledFor: '________',   // ISO-8601, e.g. 2026-11-07T10:00:00.000Z
//   reason: '________',         // optional
//   doctorId: '________',       // optional — a row from public.doctors
// })
// await pool.end()`,
  },
  {
    id: 'mysql',
    label: 'MySQL',
    driver: 'npm install mysql2',
    source: 'MySQL Workbench / phpMyAdmin / your host panel: host, port 3306, database name, user, password.',
    code: `// ============================================================
// MySQL — connect once, then fetch and add appointments.
// npm install mysql2
// ============================================================
import mysql from 'mysql2/promise'
import { randomBytes } from 'node:crypto'

// ---- 1. Connection — replace every ________ ----
const pool = mysql.createPool({
  host: '________',
  port: 3306,
  database: '________',
  user: '________',
  password: '________',
  waitForConnections: true,
  connectionLimit: 10,
})

// ---- 2. Fetch appointments automatically ----
export async function fetchAppointments(userId) {
  const [rows] = await pool.query(
    \`select id, patient_name, patient_email, scheduled_for, reason,
            doctor_id, invite_token, invite_status, invite_sent_at
     from appointments
     where user_id = ?
     order by scheduled_for desc
     limit 100\`,
    [userId],
  )
  return rows
}

// ---- 3. Add an appointment ----
export async function addAppointment({
  userId, practiceId, patientName, patientEmail, scheduledFor, reason, doctorId,
}) {
  const inviteToken = randomBytes(24).toString('base64url')  // 32 URL-safe chars
  const [result] = await pool.query(
    \`insert into appointments
       (practice_id, user_id, doctor_id, patient_name, patient_email,
        scheduled_for, reason, invite_token)
     values (?, ?, ?, ?, ?, ?, ?, ?)\`,
    [practiceId, userId, doctorId ?? null, patientName, patientEmail, scheduledFor, reason ?? null, inviteToken],
  )
  const [rows] = await pool.query('select * from appointments where id = ?', [result.insertId])
  return rows[0]
}

// ---- 4. Use them ----
// const list   = await fetchAppointments('________')   // user uuid
// const booked = await addAppointment({
//   userId: '________', practiceId: '________',
//   patientName: '________', patientEmail: '________',
//   scheduledFor: '________',   // ISO-8601, e.g. 2026-11-07T10:00:00.000Z
//   reason: '________',         // optional
//   doctorId: '________',       // optional — a row from doctors
// })
// await pool.end()`,
  },
  {
    id: 'mongodb',
    label: 'MongoDB',
    driver: 'npm install mongodb',
    source: 'MongoDB Atlas: → Database → Connect → Drivers, or your own mongod host/port/auth.',
    code: `// ============================================================
// MongoDB — connect once, then fetch and add appointments.
// npm install mongodb
// ============================================================
import { MongoClient } from 'mongodb'
import { randomBytes } from 'node:crypto'

// ---- 1. Connection — replace every ________ ----
const client = new MongoClient('________')  // e.g. mongodb+srv://user:pass@cluster/
await client.connect()
const appointments = client.db('________').collection('appointments')

// ---- 2. Fetch appointments automatically ----
export async function fetchAppointments(userId) {
  return appointments
    .find({ user_id: userId })
    .sort({ scheduled_for: -1 })
    .limit(100)
    .project({ id: 1, patient_name: 1, patient_email: 1, scheduled_for: 1,
               reason: 1, doctor_id: 1, invite_token: 1, invite_status: 1, invite_sent_at: 1 })
    .toArray()
}

// ---- 3. Add an appointment ----
export async function addAppointment({
  userId, practiceId, patientName, patientEmail, scheduledFor, reason, doctorId,
}) {
  const inviteToken = randomBytes(24).toString('base64url')  // 32 URL-safe chars
  const doc = {
    practice_id: practiceId,
    user_id: userId,
    doctor_id: doctorId ?? null,
    patient_name: patientName,
    patient_email: patientEmail,
    scheduled_for: new Date(scheduledFor),
    reason: reason ?? null,
    invite_token: inviteToken,
    invite_status: 'pending',
    invite_sent_at: null,
    invite_error: null,
    created_at: new Date(),
    updated_at: new Date(),
  }
  const res = await appointments.insertOne(doc)
  return { id: res.insertedId, ...doc }
}

// ---- 4. Use them ----
// const list   = await fetchAppointments('________')   // user uuid
// const booked = await addAppointment({
//   userId: '________', practiceId: '________',
//   patientName: '________', patientEmail: '________',
//   scheduledFor: '________',   // ISO-8601, e.g. 2026-11-07T10:00:00.000Z
//   reason: '________',         // optional
//   doctorId: '________',       // optional — a row from doctors
// })
// await client.close()`,
  },
  {
    id: 'rest',
    label: 'REST API',
    driver: 'no install — built-in fetch',
    source: 'Your API base URL (local: http://localhost:3001) plus a signed-in user access token.',
    code: `// ============================================================
// REST API — talk to the app's own backend (no database driver).
// Built-in fetch; works in Node 18+ and the browser.
// ============================================================

// ---- 1. Connection — replace every ________ ----
const API_BASE = '________'   // e.g. http://localhost:3001
const TOKEN = '________'      // signed-in user's access token

// ---- 2. Fetch appointments automatically ----
export async function fetchAppointments() {
  const res = await fetch(\`\${API_BASE}/api/appointments\`, {
    headers: { Authorization: \`Bearer \${TOKEN}\` },
  })
  if (!res.ok) throw new Error((await res.json()).error?.message ?? 'Request failed')
  const { appointments } = await res.json()
  return appointments   // id, patient_name, patient_email, scheduled_for, ...
}

// ---- 3. Add an appointment ----
export async function addAppointment({
  patientName, patientEmail, scheduledFor, reason, doctorId,
}) {
  const res = await fetch(\`\${API_BASE}/api/appointments\`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: \`Bearer \${TOKEN}\`,
    },
    body: JSON.stringify({ patientName, patientEmail, scheduledFor, reason, doctorId }),
  })
  if (!res.ok) throw new Error((await res.json()).error?.message ?? 'Could not book')
  const { appointment, inviteUrl } = await res.json()
  return { appointment, inviteUrl }   // inviteUrl = patient's assessment link
}

// ---- 4. Use them ----
// const list   = await fetchAppointments()
// const booked = await addAppointment({
//   patientName: '________', patientEmail: '________',
//   scheduledFor: '________',   // ISO-8601, e.g. 2026-11-07T10:00:00.000Z
//   reason: '________',         // optional
//   doctorId: '________',       // optional — a doctor id from the practice
// })
// console.log('Assessment link:', booked.inviteUrl)`,
  },
] as const

type ProviderId = (typeof providers)[number]['id']

const steps: { title: string; body: React.ReactNode }[] = [
  {
    title: 'Pick your database',
    body: (
      <>
        Choose your provider tab above (<strong>PostgreSQL</strong>, <strong>MySQL</strong>,{' '}
        <strong>MongoDB</strong> or <strong>REST API</strong>). Each tab shows one complete snippet
        that connects, fetches appointments, and adds new ones — nothing else to assemble.
      </>
    ),
  },
  {
    title: 'Get your connection details',
    body: (
      <>
        Open your provider&apos;s dashboard and copy the connection values — see the hint under the
        snippet for where each provider keeps them. Then replace every{' '}
        <code className="rounded bg-muted px-1">________</code> in the connection block: host,
        database, user and password (or the full connection string).
      </>
    ),
  },
  {
    title: 'Install the driver',
    body: (
      <>
        Run the install command shown under the snippet (e.g.{' '}
        <code className="rounded bg-muted px-1">npm install pg</code>). The{' '}
        <strong>REST API</strong> tab needs no install — it uses built-in <code>fetch</code>. Keep
        this file <strong>server-side only</strong>: credentials must never reach the browser.
      </>
    ),
  },
  {
    title: 'Fetch appointment data automatically',
    body: (
      <>
        Call <code className="rounded bg-muted px-1">fetchAppointments(userId)</code> to get every
        appointment for that user — name, email, visit time, reason, invite link and status — sorted
        newest visit first (max 100). Call it on page load or on an interval to keep your view in
        sync with the database.
      </>
    ),
  },
  {
    title: 'Add an appointment',
    body: (
      <>
        Call <code className="rounded bg-muted px-1">addAppointment({'{ … }'})</code> with{' '}
        <code className="rounded bg-muted px-1">patientName</code>,{' '}
        <code className="rounded bg-muted px-1">patientEmail</code>,{' '}
        <code className="rounded bg-muted px-1">scheduledFor</code> (ISO-8601), an optional{' '}
        <code className="rounded bg-muted px-1">reason</code> and an optional{' '}
        <code className="rounded bg-muted px-1">doctorId</code> (a row from{' '}
        <code className="rounded bg-muted px-1">doctors</code> — pick one during booking). It mints a
        unique <code className="rounded bg-muted px-1">invite_token</code> and returns the stored row
        — build the patient&apos;s assessment link from that token.
      </>
    ),
  },
  {
    title: 'Respect the rules',
    body: (
      <>
        <code className="rounded bg-muted px-1">patient_name</code> is 1–120 chars,{' '}
        <code className="rounded bg-muted px-1">patient_email</code> a valid address ≤ 254 chars,{' '}
        <code className="rounded bg-muted px-1">reason</code> ≤ 500, and{' '}
        <code className="rounded bg-muted px-1">invite_token</code> a unique 20–64 URL-safe string.
        Every row also needs <code className="rounded bg-muted px-1">user_id</code> and{' '}
        <code className="rounded bg-muted px-1">practice_id</code> (RLS scopes rows to their owner).
        Invalid rows are rejected by the database or the API.
      </>
    ),
  },
]

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Non-secure origins (plain http) have no async clipboard — fall back.
    try {
      const el = document.createElement('textarea')
      el.value = text
      el.setAttribute('readonly', '')
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(el)
      return ok
    } catch {
      return false
    }
  }
}

/**
 * @param embedded Renders on the standalone "/connect" page, where the
 *   section is the whole page rather than something appended below the
 *   appointment list (so no top spacing, and no duplicate heading).
 */
export function ConnectDatabaseSection({ embedded = false }: { embedded?: boolean } = {}) {
  const [activeId, setActiveId] = useState<ProviderId>('postgres')
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)

  const active = providers.find((p) => p.id === activeId) ?? providers[0]

  async function onCopy() {
    const ok = await copyText(active.code)
    setCopyFailed(!ok)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <section
      aria-labelledby="connect-database-heading"
      className={embedded ? undefined : 'mt-10'}
    >
      <Card>
        <CardHeader>
          <span className="flex size-10 items-center justify-center rounded-full bg-primary-light text-primary">
            <Database className="size-5" aria-hidden="true" />
          </span>
          <CardTitle id="connect-database-heading">Connect database</CardTitle>
          <CardDescription>
            Pick your database, then use the snippet to connect and automatically fetch appointment
            data — or add appointments. Replace every{' '}
            <code className="rounded bg-muted px-1">________</code> with your value.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Database provider">
            {providers.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={p.id === activeId ? 'default' : 'outline'}
                role="tab"
                aria-selected={p.id === activeId}
                onClick={() => {
                  setActiveId(p.id)
                  setCopied(false)
                  setCopyFailed(false)
                }}
              >
                {p.label}
              </Button>
            ))}
          </div>

          <p className="mb-3 text-xs text-muted-foreground">
            Where to get it: {active.source}
          </p>

          <div className="rounded-md border border-border bg-muted/40">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
              <span className="text-xs font-medium text-muted-foreground">
                {active.label} — connect · fetch · add
              </span>
              <div className="flex items-center gap-3">
                <code className="hidden text-xs text-muted-foreground sm:inline">
                  {active.driver}
                </code>
                <Button size="sm" variant="ghost" onClick={() => void onCopy()}>
                  {copied ? (
                    <Check className="size-4" aria-hidden="true" />
                  ) : (
                    <Copy className="size-4" aria-hidden="true" />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>
            <pre className="max-h-[28rem] overflow-auto p-4 text-xs leading-relaxed">
              <code>{active.code}</code>
            </pre>
          </div>

          {copyFailed && (
            <p className="mt-2 text-xs text-destructive">
              Could not copy automatically — select the code and copy it manually.
            </p>
          )}

          <h3 className="mt-6 mb-3 text-sm font-semibold">How to connect — step by step</h3>
          <ol className="space-y-4">
            {steps.map((step, i) => (
              <li key={step.title} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-light text-xs font-semibold text-primary"
                >
                  {i + 1}
                </span>
                <div className="text-sm">
                  <p className="font-medium">{step.title}</p>
                  <p className="mt-1 text-muted-foreground">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className="mt-6 rounded-md border border-border bg-muted/40 p-4 text-xs text-muted-foreground">
            <p className="mb-2 font-medium text-foreground">Field reference — appointments</p>
            <ul className="space-y-1">
              <li>
                <code>user_id</code> — required, the practice owner (RLS scopes every row to it)
              </li>
              <li>
                <code>practice_id</code> — required, the owning practice
              </li>
              <li>
                <code>doctor_id</code> — optional, the doctor the patient is seeing (a row from{' '}
                <code>doctors</code>; null keeps working)
              </li>
              <li>
                <code>patient_name</code> — required, 1–120 chars
              </li>
              <li>
                <code>patient_email</code> — required, valid email, ≤ 254 chars
              </li>
              <li>
                <code>scheduled_for</code> — required, date-time / ISO-8601
              </li>
              <li>
                <code>reason</code> — optional, ≤ 500 chars
              </li>
              <li>
                <code>invite_token</code> — unique, 20–64 URL-safe chars
              </li>
              <li>
                <code>invite_status</code> — <code>pending</code> | <code>sent</code> |{' '}
                <code>failed</code>
              </li>
            </ul>
          </div>
        </CardContent>
      </Card>
    </section>
  )
}
