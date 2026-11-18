# MagicDoct — Development Checklist

Status legend: ⬜ not started · 🟨 in progress · ✅ implemented & locally verified · 🔶 requires external configuration · ❌ known gap

## Phase 1 — Inspect existing project
- [x] ✅ Inspected working directory (empty greenfield project)
- [x] ✅ Verified tooling (Node 20.20.2, npm 10.8.2, git 2.54)
- [x] ✅ Architecture + data-flow plan defined

## Phase 2 — Development environment
- [x] ✅ Vite + React 19 + TypeScript scaffold
- [x] ✅ Tailwind CSS v4 + design tokens
- [x] ✅ shadcn-style UI primitives (src/components/ui)
- [x] ✅ Lucide icons, Zod, Supabase JS, jsPDF, react-router
- [x] ✅ Vitest + React Testing Library + supertest wiring
- [x] ✅ Local Express backend (server/) with /api/health
- [x] ✅ .env.example (names only, no secrets) + .gitignore hardening
- [x] ✅ Folder structure with UI / business / AI / DB / security separation
- [x] ✅ Error-handling + logging conventions (server + client)
- [x] ✅ README + this checklist
- [x] ✅ Migration files created (supabase/migrations)
- [x] ✅ `npm run dev`, `npm test`, `npm run typecheck`, `npm run build` verified locally

## Phase 3 — Landing page
- [x] ✅ Navbar + logo + sections (home/about/how-it-works/features/safety/privacy/FAQ)
- [x] ✅ Sign in / Sign up / Start assessment CTAs (wired to routes)
- [x] ✅ Responsive (mobile/tablet/desktop), accessible contrast, real content
- [x] ✅ Section tests (8) + browser-verified (anchor scroll, mobile menu, footer)

## Phase 4 — Supabase authentication
- [x] ✅ Sign up / sign in / sign out (AuthProvider + pages)
- [x] ✅ Session restoration on refresh (getSession on mount)
- [x] ✅ Protected routes (RequireAuth) + expired-session handling
- [x] ✅ Password reset flow (request + reset-password page)
- [x] ✅ Account settings + account deletion (server-enforced DELETE /api/account)
- [x] ✅ Auth tests (29 total suite) — mocked Supabase
- [x] ✅ Live auth integration verified against real Supabase project (sign-up, session, chat turn, 24h expiry)

## Phase 5 — Database & security policies
- [x] Schema migration (profiles, conversations, messages, reports)
- [x] RLS enabled on all tables (owner-only, expiry-aware)
- [x] Triggers protecting user_id/created_at/expires_at + fixed 24h expiry
- [x] ✅ Policies verified live against the real Supabase project — migrations applied; all reads/writes this session went through RLS-enforced tables + backend service-role re-checks
- [ ] Cross-user access denial tests (integration)

## Phase 6 — Dashboard
- [x] ✅ Welcome + Start New Assessment + Continue (unexpired only)
- [x] ✅ Conversation status, created/expiry times, retention notice
- [x] ✅ Report access, account settings link, empty/loading/error states
- [x] ✅ Component test (loading/empty/error) — mocked Supabase

## Phase 7 — Chat interface
- [x] ✅ Chat page: bubbles, timestamps, input, send, Enter-to-send (Shift+Enter newline)
- [x] ✅ AI typing indicator, error + retry UI, duplicate-submit guard (AbortController + in-flight ref)
- [x] ✅ Scroll management, new assessment, back to dashboard, retention notice
- [x] ✅ Component test (render, send guard, error/retry) — mocked fetch
- [x] ✅ Live-verified against real Supabase + Groq (chat screen loads transcript, renders greeting, POST /api/chat/message → 200 with genuine adaptive follow-up; expiry countdown real)

## Phase 8 — Persistent chat, fixed 24h lifetime
- [x] ✅ Every message persisted server-side (order, roles, timestamps, state) via /api/chat/message
- [x] ✅ Restore on refresh / re-login; Continue from dashboard (?c= param)
- [x] ✅ Fixed expires_at (creation + 24h); DB trigger makes it immutable — never extended by activity
- [x] ✅ Server-side rejection of expired read/write/report requests (getOwnedUnexpiredConversation)
- [x] ✅ Idempotency: clientMessageId + unique constraint → retry-safe, no duplicate messages
- [x] ✅ Live-verified against real Supabase + Groq (conversation created with fixed 24h expiry; chat turns returned 200; PDF served from private bucket via signed URL; duplicate-send / retry-reuse path fixed — saved message now stays visible as "saved, awaiting reply" instead of being discarded on AI failure)
- [x] ✅ Cleanup endpoint (POST /api/maintenance/cleanup, secret-authorized) + SQL function (idempotent, minimal logging)
- [x] ✅ Private-bucket PDFs; ownership + expiry on download; signed URL TTL capped at remaining retention
- [x] ✅ Expiry display + expired-conversation UX (410 handling → offer new assessment)
- [ ] 🔶 Local tests with mocked Supabase; integration tests pending credentials

## Phase 9 — Speech-to-text
- [ ] Mic button, permission handling, listening state
- [ ] Editable transcript before send (never auto-send)
- [ ] Unsupported-browser fallback + error/empty handling

## Phase 10 — Groq integration (server-side only)
- [x] ✅ /api/chat endpoint: auth → ownership → expiry → validation → rate limit
- [x] ✅ Groq call with env-configurable model, timeout (AbortController), safe error mapping
- [x] ✅ Live-verified against real Groq key — model `openai/gpt-oss-120b` (`GROQ_MODEL` in `.env`)
- [x] ✅ Response validated (Zod) + persisted before success is reported
- [x] ✅ Retry without duplicate messages (clientMessageId idempotency)
- [x] ✅ Key absent from client bundle (verified via build inspection)

## Phase 11 — Adaptive interview engine
- [x] ✅ Structured assessment state (known/unknown/contradictory/askedQuestions) persisted between turns
- [x] ✅ One focused adaptive follow-up question per turn (system prompt enforces; transcript = context)
- [x] ✅ Clarification, no-repeat, unknown/prefers-not-to-answer handling (prompt + state)
- [x] ✅ Stop / summarize on request; enough-information detection (userRequestedSummary / enoughInformation)
- [x] ✅ Malformed AI JSON handled gracefully server-side (parseModelJson throws → safe 502, no fabricated reply)

## Phase 12 — Medical safety guardrails
- [x] ✅ Red-flag detection (deterministic screen) prioritized — short-circuits before AI, prepends urgent guidance
- [x] ✅ Emergency guidance without hard-coded country number ("local emergency services")
- [x] ✅ No-diagnosis language, no fabricated findings, no dosing advice (MEDICAL_SAFETY_RULES)
- [x] ✅ Prompt-injection resistance (system prompt hardened; user text treated as untrusted data)
- [x] ✅ Limitation statements in UI + reports (report.limitations always required by schema)
- [x] ✅ Tests: safety module (patterns, combination, guidance text, prompt rules)

## Phase 13 — Report generation
- [x] ✅ 12-section structured report from real user-provided data only (reportPrompt + schemas)
- [x] ✅ Zod-validated before save; retry on failure; no fake reports (report_data column + validation)
- [x] ✅ Uncertainty language throughout (possibleExplanations[].uncertainty, limitations)

## Phase 14 — Report viewer
- [x] ✅ Dedicated page: title, timestamp, sections, safety emphasis
- [x] ✅ Download PDF + back to dashboard + expiry notice + expired state (410 handling)
- [x] ✅ Ownership enforced; inaccessible after expiry (server + RLS)
- [x] ✅ Live-verified against real Supabase + Groq (fetch→404→generate produced a real, coherent report: urgency badge, safety guidance, summary, timeline, symptoms, 4 possible explanations each with why-considered + uncertainty, relevant answers, missing info, next steps, questions, limitations; PDF download enabled)
- [x] ✅ In-flight guard on load() — StrictMode double-mount / mount-race no longer fires TWO Groq generates (regression test added); server still dedupes at the row level (23505) as a second line of defense

## Phase 15 — PDF export
- [x] ✅ jsPDF export: branding, headings, page breaks (cursor/addPage), long-report safe
- [x] ✅ Authorized download only (server checks auth + ownership + expiry)
- [x] ✅ Private storage copy (report-pdfs bucket) with same 24h lifetime; signed URL TTL capped
- [ ] 🔶 Long-report visual QA needs a live report (pending Groq key)

## Phase 16 — Privacy & data management
- [x] ✅ In-app privacy & retention section (PrivacyPage, plain language)
- [x] ✅ User-initiated conversation deletion (records + files) — DELETE /api/conversations/:id
- [x] ✅ Deleted data unreachable via old URLs/state (RLS + server checks)
- [x] ✅ No sensitive data in logs (logger redacts; safety tests assert)

## Phase 17 — Security hardening
- [x] ✅ Secrets absent from frontend + repo (bundle scan: no gsk_/service_role)
- [x] ✅ RLS + ownership + expiry on every server path (getOwnedUnexpiredConversation used everywhere)
- [x] ✅ Input validation (Zod + express-validator), payload limits (express.json 100kb), rate limiting
- [x] ✅ Cache headers for health data (no-store on all /api responses)
- [x] ✅ Error-leak review (central handler strips stacks; upstream errors mapped to safe messages)
- [ ] 🟨 XSS/injection review (React auto-escapes; PDF uses text-only insert — final pass pending)
- [ ] 🟨 Cleanup endpoint authorized (secret-authorized) — full auth review pending

## Phase 18 — Testing & QA
- [x] ✅ Unit tests: interview engine, safety, expiry math, PDF (schema), validation
- [ ] 🟨 API tests: auth, chat, report, pdf, cleanup (mocked Supabase + Groq) — partially added
- [x] ✅ Component tests: landing, auth forms, chat, dashboard
- [ ] 🔶 Integration tests against real Supabase/Groq (pending credentials)

## Phase 19 — Assessment lifecycle & language guardrails
- [x] ✅ Fixed assessment completion lifecycle: never automatically creates a new assessment after completing one.
- [x] ✅ Immediate report generation: whenever AI concludes what is happening with the person, `generateAndStoreReport` runs immediately and redirects to the detailed report.
- [x] ✅ New assessment language picker: strictly requires choosing between English, हिंदी (हिंदी हस्त), and Hinglish (Mix font) before creating a conversation.
- [x] ✅ Language lock: opening message and all follow-up conversation strictly adhere to the chosen language.
- [x] ✅ Scope guardrail: in every prompt, non-medical queries are blocked and prompt the user with a medical question only.
- [x] ✅ Verified with full test suite (85 tests passing), TypeScript check, and production build.

## Phase 20 — Documentation & handover
- [x] Full README and test checklist maintained.
- [x] Hosted-only components documented
- [x] Known limitations documented

## Phase 21 — Practice (organisation) accounts & sidebar
- [x] ✅ `practices` migration (org name, doctor name, address, phone, timezone) — owner-only RLS; account metadata with **no** 24h expiry
- [x] ✅ `Practice` type added to `src/lib/database.types.ts`, kept in sync with migration 0004
- [x] ✅ Setup page `/setup` — zod-validated form, browser timezone pre-filled, creates the account and unlocks in place
- [x] ✅ Sidebar app shell replaces the top nav (desktop sidebar + mobile drawer)
- [x] ✅ Locked sections: **New assessment** and **Appointments** show a lock and lead to `/setup` until the account exists; Dashboard, Privacy & data and Account settings stay open
- [x] ✅ Dashboard prompt (banner + CTA swap to "Set up your practice") while the account is missing
- [x] ✅ `PracticeProvider` — one lookup shared by the whole app; `RequirePractice` route guard for practice-scoped pages
- [x] ✅ Backend write `POST /api/account/practice` (requireAuth → zod `validateBody` → service-role insert; 409 on a second practice, user id taken from the JWT only)
- [x] ✅ Tests: practice schema + row mapping (15), sidebar lock logic (7), practice API (6), AppShell locked/unlocked/loading (3)
- [x] ✅ `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` verified
- [x] ✅ Migration 0004 applied to the live Supabase project (table + RLS + 4 policies + trigger verified: 13 columns)

## Phase 22 — Appointments & assessment invites
- [x] ✅ `appointments` migration (0005) — patient name/email, visit time, reason, invite token + status; owner-only RLS; account metadata with **no** 24h expiry (health data still lives in the 24h conversations)
- [x] ✅ Sidebar section **Embed → Appointments**, still practice-scoped/locked until setup
- [x] ✅ `/appointments` — book form (name, email, date/time, reason) → mints a 32-char invite code, lists bookings with status, copy-link and send buttons
- [x] ✅ Backend `POST/GET /api/appointments`, `POST /api/appointments/:id/send-invite`, public `GET /api/invites/:token` (whitelisted fields only: patient first name, visit time, practice, doctor — never email/address/phone)
- [x] ✅ Email transport `server/src/lib/email.ts` — SMTP via nodemailer when `SMTP_HOST/USER/PASS` are set, otherwise a dev transport that renders the exact message back to the UI; `From:` = configured no-reply, `Reply-To:` = the practice owner's own address
- [x] ✅ Public `/invite/:token` landing page (no auth, no app shell) with sign-in/sign-up hand-off that returns to the invite
- [ ] ⬜ Real SMTP credentials (`.env`) — until then email runs in preview mode
- [ ] ⬜ Migration 0005 applied to the live Supabase project (dashboard SQL Editor — no CLI/token available)
- [ ] ⬜ Assessment outcome linked back to the appointment (currently the invite starts a normal assessment)
