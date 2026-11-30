import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  Brain,
  CalendarClock,
  Clock,
  FileText,
  HeartPulse,
  Lock,
  MessageSquareText,
  ShieldCheck,
  Stethoscope,
  TimerReset,
  TriangleAlert,
} from 'lucide-react'
import { Navbar } from '@/components/layout/Navbar'
import { Footer } from '@/components/layout/Footer'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/cn'

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

function Section({
  id,
  title,
  lead,
  children,
  tone = 'default',
}: {
  id: string
  title: string
  lead?: string
  children: React.ReactNode
  tone?: 'default' | 'muted'
}) {
  return (
    <section id={id} className={tone === 'muted' ? 'scroll-mt-20 bg-muted/40 py-16 sm:py-20' : 'scroll-mt-20 py-16 sm:py-20'}>
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{title}</h2>
          {lead && <p className="mt-4 text-lg text-muted-foreground">{lead}</p>}
        </div>
        <div className="mt-12">{children}</div>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Hero                                                                */
/* ------------------------------------------------------------------ */

function Hero() {
  return (
    <section
      id="home"
      className="relative overflow-hidden scroll-mt-20 border-b border-border bg-gradient-to-b from-primary-light/70 via-background to-background"
    >
      <div className="relative mx-auto grid max-w-6xl gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-2 lg:items-center">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Appointment management with prior assessment
          </p>
          <h1 className="mt-3 text-4xl font-bold tracking-tight text-foreground sm:text-5xl">
            Book the slot. <span className="text-primary">Arrive already assessed.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">
            MagicDoct is an appointment management system for practices: each doctor publishes their
            working days and time slots, patients book a date and slot and get a priority number in
            that slot, and every booking includes a structured prior assessment the doctor reads
            before the visit.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to={routes.signUp} className={buttonVariants({ size: 'lg' })}>
              Set up your practice <ArrowRight className="ml-1 size-4" aria-hidden="true" />
            </Link>
            <a href="#how-it-works" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
              See how it works
            </a>
          </div>

          <ul className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
            <li className="flex items-center gap-2">
              <Clock className="size-4 shrink-0 text-primary" aria-hidden="true" />
              Days &amp; time slots per doctor
            </li>
            <li className="flex items-center gap-2">
              <FileText className="size-4 shrink-0 text-primary" aria-hidden="true" />
              Prior assessment with every booking
            </li>
            <li className="flex items-center gap-2">
              <TimerReset className="size-4 shrink-0 text-primary" aria-hidden="true" />
              Data auto-expires
            </li>
          </ul>

          <p className="mt-6 max-w-xl text-sm text-muted-foreground">
            Informational guidance only — not a diagnosis and not a substitute for professional medical advice.
          </p>
        </div>

        {/* Illustrative booking preview (static, clearly decorative) */}
        <div aria-hidden="true" className="hidden lg:block">
          <Card className="mx-auto max-w-md">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Stethoscope className="size-4" />
                </span>
                <div>
                  <CardTitle className="text-base">Book an appointment</CardTitle>
                  <CardDescription>Example — Dr. Sharma, Tuesday</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-1.5 text-xs">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => (
                  <span
                    key={d}
                    className={
                      d === 'Tue'
                        ? 'rounded-md bg-primary px-2 py-1 font-medium text-primary-foreground'
                        : 'rounded-md border bg-background px-2 py-1 text-muted-foreground'
                    }
                  >
                    {d}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {['09:00', '09:30', '10:00', '10:30'].map((s) => (
                  <span
                    key={s}
                    className={
                      s === '09:30'
                        ? 'rounded-md bg-primary px-2 py-1 font-medium text-primary-foreground'
                        : 'rounded-md border bg-background px-2 py-1 text-muted-foreground'
                    }
                  >
                    {s}
                  </span>
                ))}
              </div>
              <div className="rounded-lg border bg-muted/60 px-3 py-2 text-sm">
                <span className="font-medium">Priority #2 of 3</span>
                <span className="text-muted-foreground"> — 09:30 slot, booked after 2 patients</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="inline-flex size-2 animate-pulse rounded-full bg-primary" />
                Prior assessment attached — the doctor reads it before you arrive…
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* About                                                               */
/* ------------------------------------------------------------------ */

function About() {
  const points = [
    {
      icon: <CalendarClock className="size-5" aria-hidden="true" />,
      title: 'Your schedule, your slots',
      body: 'Each doctor picks the days they work and the time slots for each day. Patients can only book what you have published — no more double-booked mornings.',
    },
    {
      icon: <MessageSquareText className="size-5" aria-hidden="true" />,
      title: 'Prior assessment with every booking',
      body: 'The invite link starts a structured assessment before the visit. The patient describes the problem in their own words and answers focused follow-up questions.',
    },
    {
      icon: <FileText className="size-5" aria-hidden="true" />,
      title: 'A report ready when they arrive',
      body: 'You get a structured summary — symptoms, timeline, possible explanations with honest uncertainty, safety notes, and suggested next steps — to read before the appointment.',
    },
  ]

  return (
    <Section
      id="about"
      title="What MagicDoct is"
      lead="An appointment management system with a prior assessment built into every booking. It organizes information for a better visit — it does not replace a qualified healthcare professional."
    >
      <div className="grid gap-6 sm:grid-cols-3">
        {points.map((p) => (
          <Card key={p.title}>
            <CardHeader>
              <span className="mb-2 inline-flex size-10 items-center justify-center rounded-lg bg-primary-light text-primary">
                {p.icon}
              </span>
              <CardTitle className="text-base">{p.title}</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">{p.body}</CardContent>
          </Card>
        ))}
      </div>
    </Section>
  )
}

/* ------------------------------------------------------------------ */
/* How it works                                                        */
/* ------------------------------------------------------------------ */

function HowItWorks() {
  const steps = [
    { n: 1, title: 'Doctors publish days & slots', body: 'In settings, each doctor selects the days they work and adds the time slots for each day — 09:00, 09:30, and so on.' },
    { n: 2, title: 'Patients book date, day and slot', body: 'The booking form shows the slots for the chosen weekday. Only published slots are available, so the schedule never overfills.' },
    { n: 3, title: 'Priority number in the slot', body: 'Appointments in the same time slot are numbered by booking order — #1, #2, #3 — so the first patient booked is seen first.' },
    { n: 4, title: 'Assessment before the visit', body: 'The patient completes the structured assessment through their invite link. The report is ready for the doctor to read at the appointment.' },
  ]
  return (
    <Section id="how-it-works" title="How it works" lead="Four simple steps, from published schedule to a prepared visit." tone="muted">
      <ol className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s) => (
          <li key={s.n}>
            <Card className="h-full">
              <CardHeader>
                <span className="mb-2 inline-flex size-9 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                  {s.n}
                </span>
                <CardTitle className="text-base">{s.title}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">{s.body}</CardContent>
            </Card>
          </li>
        ))}
      </ol>
    </Section>
  )
}

/* ------------------------------------------------------------------ */
/* Features                                                            */
/* ------------------------------------------------------------------ */

function Features() {
  const features = [
    { icon: <CalendarClock className="size-5" />, title: 'Days & time slots per doctor', body: 'Every doctor publishes working days and per-day time slots. Booking only offers what is actually available.' },
    { icon: <Clock className="size-5" />, title: 'Slot priority numbers', body: 'Appointments sharing a time slot are numbered by booking order, so the queue in each slot is unambiguous.' },
    { icon: <FileText className="size-5" />, title: 'Prior assessment & report', body: 'Each booking carries a structured assessment: symptoms, timeline, possible explanations, safety notes, and next steps.' },
    { icon: <Brain className="size-5" />, title: 'Adaptive interview', body: 'Questions are chosen based on the patient’s answers, so the assessment stays relevant and short.' },
    { icon: <HeartPulse className="size-5" />, title: 'Safety-first', body: 'Reported warning signs are checked continuously and can immediately redirect the assessment toward urgent care.' },
    { icon: <TimerReset className="size-5" />, title: 'Retention', body: 'Assessment data and reports are automatically removed after a booked visit’s 6-hour window — or 24 hours after creation if unbooked. Appointments older than a month are cleaned up too.' },
  ]
  return (
    <Section id="features" title="Features" lead="Built to run a real schedule — and to be honest about the medicine.">
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {features.map((f) => (
          <Card key={f.title}>
            <CardHeader>
              <span className="mb-2 inline-flex size-10 items-center justify-center rounded-lg bg-primary-light text-primary">
                {f.icon}
              </span>
              <CardTitle className="text-base">{f.title}</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">{f.body}</CardContent>
          </Card>
        ))}
      </div>
    </Section>
  )
}

/* ------------------------------------------------------------------ */
/* Safety & limitations                                                */
/* ------------------------------------------------------------------ */

function Safety() {
  return (
    <Section
      id="safety"
      title="Safety & limitations"
      lead="We would rather be honest about what this tool is — and is not."
      tone="muted"
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <Alert variant="destructive" live>
          <AlertTitle>Not for emergencies</AlertTitle>
          <AlertDescription>
            If you think you may be having a medical emergency — for example severe trouble breathing, chest pain, signs
            of stroke, a severe allergic reaction, or loss of consciousness — contact your local emergency services or
            have a trusted person help you get emergency care now. Do not wait for an app.
          </AlertDescription>
        </Alert>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <TriangleAlert className="size-5 text-warning" aria-hidden="true" /> What MagicDoct does not do
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
              <li>It does not diagnose. It offers possible explanations with uncertainty.</li>
              <li>It does not perform an examination, review your records, or order tests.</li>
              <li>It does not prescribe or advise you to start, stop, or change medication.</li>
              <li>It has not been approved or certified as a medical device, and no clinical validation is claimed.</li>
              <li>It cannot detect every emergency. Its warning-sign list is not a guarantee.</li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Stethoscope className="size-5 text-primary" aria-hidden="true" /> When to see a professional
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            If symptoms are severe, persistent, worsening, or simply unclear, seek advice from a qualified healthcare
            professional. MagicDoct is meant to help you organize information for that conversation — not to replace it.
          </CardContent>
        </Card>
      </div>
    </Section>
  )
}

/* ------------------------------------------------------------------ */
/* Privacy & data retention                                            */
/* ------------------------------------------------------------------ */

function Privacy() {
  return (
    <Section id="privacy" title="Privacy & data retention" lead="Your health information is temporary by design.">
      <div className="mx-auto max-w-3xl">
        <Card>
          <CardContent className="space-y-4 pt-6 text-sm text-muted-foreground">
            <div className="flex items-start gap-3">
              <Clock className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
              <p>
                <strong className="text-foreground">Retention window.</strong> Each assessment has a fixed maximum
                lifetime: <strong className="text-foreground">6 hours from the visit</strong> when tied to a booked
                appointment, or 24 hours from creation when unbooked. The deadline starts when the conversation is created
                and is <em>not</em> extended by continuing the chat, refreshing the page, or signing back in.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
              <p>
                <strong className="text-foreground">Access-controlled.</strong> Your data is visible only to your signed-in
                account. Reports and PDFs are stored in private storage and can only be downloaded by you, while they are
                still within their retention window.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <TimerReset className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
              <p>
                <strong className="text-foreground">Expired means inaccessible.</strong> As soon as the deadline passes,
                the data becomes inaccessible — it does not wait for a cleanup job to run. A scheduled process then
                permanently deletes the records and stored files.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
              <p>
                <strong className="text-foreground">Honest about limits.</strong> MagicDoct removes its own records and
                stored report files after the retention window — for a booked assessment, 6 hours after the visit. It
                cannot guarantee immediate removal from third-party provider logs, infrastructure backups, or systems
                outside its control.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <Activity className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
              <p>
                Please avoid sharing unnecessary personally identifying information during your assessment. See the full{' '}
                <Link className="font-medium text-primary underline-offset-4 hover:underline" to={routes.privacy}>
                  Privacy &amp; data retention notice
                </Link>
                .
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </Section>
  )
}

/* ------------------------------------------------------------------ */
/* FAQ                                                                 */
/* ------------------------------------------------------------------ */

const faqs = [
  {
    q: 'How does booking work?',
    a: 'Each doctor publishes the days they work and the time slots for each day. A patient picks a date — the slots for that weekday appear — then books one. Appointments in the same slot are numbered by booking order, so priority #1 is the first patient booked for that time.',
  },
  {
    q: 'What is the prior assessment?',
    a: 'Every booking includes an invite link to a structured assessment. The patient describes the problem in their own words and answers focused follow-up questions, and the resulting report — symptoms, timeline, possible explanations with uncertainty, and safety notes — is ready for the doctor to read before the visit.',
  },
  {
    q: 'Is MagicDoct a doctor?',
    a: 'No. MagicDoct is an informational tool. It organizes symptom information and offers possible explanations with uncertainty. It does not diagnose and does not replace a qualified healthcare professional.',
  },
  {
    q: 'How long is my data kept?',
    a: 'Each assessment has a fixed maximum lifetime: 6 hours from the visit when it is tied to a booked appointment, or 24 hours from creation when unbooked. After that it is automatically and permanently deleted — the deadline is never extended by activity. Appointments older than one month are removed as well.',
  },
  {
    q: 'Can I come back to an assessment later?',
    a: 'Yes, as long as it is still within its retention window. Open the invite link you were emailed again — it rejoins the same assessment. Once the deadline passes, you can start a fresh one.',
  },
  {
    q: 'What happens in an emergency?',
    a: 'MagicDoct checks your answers for warning signs that may need urgent care and will tell you to seek emergency help. But it cannot detect everything. In an emergency, contact your local emergency services or have someone help you get care immediately.',
  },
  {
    q: 'Can it prescribe medication?',
    a: 'No. MagicDoct does not provide individualized drug dosing and never advises you to start, stop, or change a prescribed medication. Always follow the guidance of a licensed prescriber.',
  },
  {
    q: 'Is my information private?',
    a: 'Your data is visible only to your account and is protected by database-level access rules. Reports and PDFs are stored privately. Remember that no system can promise absolute privacy, and third-party backups may retain data on their own schedules.',
  },
]

function Faq() {
  return (
    <Section id="faq" title="Frequently asked questions" tone="muted">
      <div className="mx-auto max-w-3xl divide-y divide-border rounded-lg border border-border bg-card">
        {faqs.map((f) => (
          <details key={f.q} className="group p-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-semibold text-foreground">
              {f.q}
              <span className="shrink-0 text-muted-foreground transition-transform group-open:rotate-45" aria-hidden="true">
                +
              </span>
            </summary>
            <p className="mt-3 text-sm text-muted-foreground">{f.a}</p>
          </details>
        ))}
      </div>
    </Section>
  )
}

/* ------------------------------------------------------------------ */
/* Final CTA                                                           */
/* ------------------------------------------------------------------ */

function FinalCta() {
  return (
    <section className="border-t border-border bg-navy text-navy-foreground">
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-6 px-4 py-16 text-center sm:px-6 sm:py-20">
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Run your schedule with the assessment built in</h2>
        <p className="max-w-xl text-navy-foreground/80">
          Publish your doctors’ days and time slots, take bookings with priority numbers, and read a
          structured prior assessment before every visit. Assessment data expires automatically — 6
          hours after a booked visit, 24 hours if unbooked.
        </p>
        <Link
          to={routes.signUp}
          className={cn(
            buttonVariants({ size: 'lg' }),
            'bg-primary-foreground text-navy shadow-xs hover:bg-primary-foreground/90 active:bg-primary-foreground/85',
          )}
        >
          Set up your practice <ArrowRight className="ml-1 size-4" aria-hidden="true" />
        </Link>
        <p className="text-xs text-navy-foreground/60">
          Informational guidance only — not a diagnosis or a substitute for professional medical advice.
        </p>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="flex-1">
        <Hero />
        <About />
        <HowItWorks />
        <Features />
        <Safety />
        <Privacy />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </div>
  )
}
