# MagicDoct

An AI-powered **health assessment** web application. A user describes their symptoms in their own words, answers an **adaptive** set of follow-up questions, and receives a structured, safety-conscious assessment report they can download as a PDF.

**MagicDoct is an informational tool. It is not a diagnosis, not a medical device, and not a substitute for a licensed healthcare professional.**

---

## 1. What this project does

- Lets a signed-in user describe a symptom naturally ("a headache that started this morning").
- Runs an **adaptive interview** — the AI asks the most useful missing question next, not a fixed questionnaire.
- Enforces a **fixed 24-hour retention window**: every conversation, message, report, and PDF expires exactly 24 hours after the conversation is created. Activity never extends the deadline.
- Generates a **structured report** (summary, reported symptoms, timeline, possible explanations with uncertainty, safety/urgency, next steps, limitations).
- Exports the report as a **PDF** from private storage.

## 2. Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite, TypeScript, Tailwind CSS v4, shadcn-style components, Lucide icons |
| Routing | React Router |
| Validation | Zod (client + server + AI-output schemas) |
| Auth & Database | Supabase Auth + PostgreSQL with Row Level Security |
| Backend | Node + Express (TypeScript) — the only place secrets live |
| AI | Groq API (configurable model), called server-side only |
| PDF | jsPDF (+ jspdf-autotable) |
| Voice input | Browser Web Speech API (progressive enhancement) |
| Testing | Vitest, React Testing Library, supertest |

## 3. Architecture & data flow

```
User → React Frontend
        │  (Supabase session JWT)
        ├────────────► Supabase Postgres   ← RLS restricts every row to its owner
        │
        │  (Bearer access token)
        └────────────► Local Express backend (server/)
                          ├─ verifies JWT, ownership, and 24h expiry on EVERY request
                          ├─ adaptive interview engine + safety guardrails
                          ├─ Groq API (key stays here, never in the browser)
                          ├─ report generation + Zod validation
                          ├─ PDF generation / authorized download
                          └─ idempotent cleanup of expired data + private files
```

- **Reads** (dashboard, chat history, report) go **directly** to Supabase from the browser using the user's own session. RLS guarantees a user can only ever see their own, unexpired rows.
- **Writes & AI** (send message, generate report, download PDF, cleanup) go **through the backend**, which re-verifies everything with the service-role key.

## 4. Prerequisites

- Node.js ≥ 20 and npm
- A free [Supabase](https://supabase.com) account (for auth + database)
- A free [Groq](https://console.groq.com) API key (for the AI)

> The app starts and the landing page renders **without** any of these, and will tell you plainly that the services are not configured. Auth, chat, and reports need the keys.

## 5. Installation

```bash
npm install
cp .env.example .env      # then edit .env (see §6)
```

## 6. Environment variables

All variable **names** are documented in [`.env.example`](.env.example). Copy it to `.env` and fill in your own values. **Never commit `.env`** (it is git-ignored) and **never paste a real secret into source code.**

| Variable | Where used | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Browser | Public project URL + **anon** key (safe by design; RLS protects the data) |
| `VITE_API_BASE_URL` | Browser | Backend base URL (defaults to same-origin `/api` via the Vite proxy) |
| `VITE_GEOAPIFY_KEY` | Browser | **Optional.** Geoapify Places key (free, 3,000 searches/day, no card) for faster nearby-care search — falls back to the public Overpass API when empty |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Backend | **Secret.** Server-only; bypasses RLS, so every query filters by `user_id` explicitly |
| `GROQ_API_KEY` | Backend | **Secret.** Server-only. Create at <https://console.groq.com/keys> |
| `GROQ_MODEL` | Backend | Model name — change freely if the default is retired |
| `CLEANUP_SECRET` | Backend | Authorizes the manual cleanup endpoint |
| others (`SERVER_PORT`, `AI_TIMEOUT_MS`, rate-limit settings) | Backend | Tuning — see `.env.example` |

## 7. Running locally

```bash
npm run dev        # starts backend (:3001) and frontend (:5173) together
```

or separately:

```bash
npm run server     # backend only
npm run dev:web    # frontend only
```

Open <http://localhost:5173>.

## 8. Configuring Supabase

1. Create a project at <https://supabase.com> (free tier is fine).
2. In **Project Settings → API**, copy the Project URL and the **anon** key into `.env`.
3. Copy the **service_role** key into `.env` (backend only — keep it secret).
4. Apply the migrations (next section).
5. In **Authentication → Providers → Email**, ensure Email is enabled. For a smooth local flow you can disable "Confirm email" during development (re-enable for production).
6. In **Authentication → URL Configuration**, set:
   - **Site URL**: your deployed URL (e.g. `https://magicdoct.vercel.app`).
   - **Redirect URLs** (confirmation + reset links may only land on these):
     - `http://localhost:5173/**` (local dev — the app runs on port **5173**, not Supabase's default 3000)
     - `https://magicdoct.vercel.app/**` (production — use your real domain if you have one)

   If a redirect target is missing from this list, Supabase falls back to the Site URL
   (default `http://localhost:3000`), so clicking the email link 404s or fails to connect.

> **Note:** the link inside the email always starts on `https://<project-ref>.supabase.co/auth/v1/verify`
> — that is Supabase's token-verification endpoint and cannot be changed on hosted Supabase.
> It immediately redirects to your app's `/auth/callback` route (configured above).

## 9. Applying database migrations

Migrations live in [`supabase/migrations/`](supabase/migrations). Apply them in filename order, either:

- **Supabase Dashboard → SQL Editor:** paste and run `0001_initial_schema.sql`, then `0002_cleanup_functions.sql`; **or**
- **Supabase CLI:** `supabase link --project-ref <ref>` then `supabase db push`.

The schema enables Row Level Security on every table, blocks access to expired rows at the policy level, and uses triggers to enforce the fixed 24h deadline and make `user_id` / `created_at` / `expires_at` immutable.

## 10. Configuring Groq

1. Create a key at <https://console.groq.com/keys>.
2. Put it in `.env` as `GROQ_API_KEY`.
3. Pick a model in `GROQ_MODEL` (any Groq-served chat model works).

The key is read **only** by `server/`. The frontend bundle never contains it.

## 11. Running tests

```bash
npm test           # run all tests once
npm run test:watch # watch mode
npm run typecheck  # typecheck frontend + backend
```

- **Local tests** (run anywhere, no keys needed) mock Supabase and Groq and cover the interview engine, safety guardrails, expiry math, validation, rate limiting, and API error conventions.
- **Integration tests** (need real Supabase + Groq credentials) cover live auth, cross-user denial, and real AI turns. They are clearly marked and skipped when credentials are absent.

## 12. How chat persistence works

- Every user message and every assistant reply is written to the `messages` table by the **backend** before the API reports success. Order is preserved with a per-conversation `sequence_number`; a client-supplied `client_message_id` makes retries idempotent.
- The structured interview state lives in `conversations.assessment_state` (JSONB), so the AI resumes from exactly where it left off.
- On page load the dashboard/chat read the conversation back from Supabase (RLS-scoped to the signed-in user). **The database is the source of truth** — React state and browser storage are caches only, never the sole copy.

## 13. The fixed 24-hour retention system

- `conversations.expires_at` is set to `created_at + 24h` by a **database trigger** at insert time. Clients cannot supply a longer deadline.
- The deadline is **immutable**: it is never updated when the user sends a message, refreshes, or resumes. A trigger rejects any attempt (from any role) to change `created_at` or `expires_at`.
- Messages and reports inherit the conversation's exact `expires_at` via trigger, so nothing outlives its parent.
- **Access is blocked the instant the deadline passes**, independently of physical cleanup: RLS policies require `expires_at > now()`, and the backend re-checks ownership + expiry on every AI, report, and PDF request.
- The backend uses the **database/server clock** as authoritative; a tampered browser clock has no effect.

## 14. Scheduled cleanup

Physical deletion is handled by `public.cleanup_expired_conversations()` (see `0002_cleanup_functions.sql`). It is **idempotent** and deletes expired conversations; their messages and reports disappear through `ON DELETE CASCADE`. The backend also deletes the associated PDF files from the private `report-pdfs` bucket.

- **Locally:** run it manually via `POST /api/admin/cleanup` (authorized with `CLEANUP_SECRET`). Verified locally.
- **On a hosted Supabase project:** schedule it with [Supabase Cron / `pg_cron`](https://supabase.com/docs/guides/database/cron) — see the comment at the bottom of `0002_cleanup_functions.sql`. Requires deployment; **not verified here** because no hosted project is connected.

## 15. Components that need a hosted environment

These are implemented and tested locally where possible, but full verification requires a real Supabase project (and, for scheduled jobs, a hosted setup):

- Live Supabase Auth (sign-up, sign-in, password reset, session restoration).
- Real RLS enforcement against the actual database (policies are written and unit-tested logically, but need a live DB to prove cross-user denial end-to-end).
- `pg_cron`-scheduled cleanup (the function + manual endpoint are tested; the schedule itself is hosted-only).
- Email confirmation flows.

## 16. Known limitations & troubleshooting

- **Rate limiting is in-memory** (per-process). Fine for local single-instance use; a multi-instance deployment needs a shared store (Redis/Postgres).
- **Web Speech API** voice input works only in Chrome/Edge (and some mobile browsers). Safari/Firefox fall back to text input. No audio is ever stored.
- **The AI can be wrong.** Reports are informational and expressed with uncertainty. They are not diagnoses. Always defer to a qualified professional.
- **Third-party retention:** MagicDoct deletes its own records and stored PDFs after 24h, but it cannot automatically purge data from provider logs, infrastructure backups, or systems outside its control. Do not promise (or expect) complete erasure from third-party backups.
- **Not a medical device.** No regulatory approval, clinical validation, or certification is claimed.
- *Supabase not configured?* → set `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` in `.env`.
- *AI says "not configured"?* → set `GROQ_API_KEY` in `.env` and restart the backend.
- *Port already in use?* → change `SERVER_PORT` or the Vite port.

## 17. Security & medical-safety posture

- **No secrets in the browser.** The Groq key and service-role key exist only in `server/`. The frontend uses the public anon key and relies on RLS.
- **Every backend request** re-verifies the JWT, the resource owner, and expiration. Nothing trusts a client-supplied user id.
- **Input is validated** with Zod on both client and server; bodies are size-limited; the AI's structured output is schema-validated and malformed responses are handled gracefully.
- **Prompt injection** is treated as a real threat: user text is untrusted data, and the system prompt is hardened against instruction-override attempts.
- **Medical safety guardrails** live in the backend, not just the UI: red-flag symptoms trigger urgent-care guidance that overrides routine questions; the system never asserts a confirmed diagnosis, never fabricates findings, and never gives individualized drug dosing.
- **PDFs** live in a private bucket and are downloadable only after the backend confirms the caller owns the report and it has not expired.

---

### Continued development

Work phase by phase; keep `DEV_CHECKLIST.md` updated. Everything runs locally — **do not deploy or expose publicly until you explicitly authorize it.** No secret should ever be committed; if you suspect one was, rotate it immediately at the provider.
