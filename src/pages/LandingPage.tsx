import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  Brain,
  Clock,
  Download,
  FileText,
  HeartPulse,
  Lock,
  MessageSquareText,
  Mic,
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
            Structured symptom assessment
          </p>
          <h1 className="mt-3 text-4xl font-bold tracking-tight text-foreground sm:text-5xl">
            Understand your symptoms, <span className="text-primary">one clear step at a time.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">
            Describe what you&apos;re feeling in your own words. MagicDoct asks focused follow-up questions, organizes your
            information, and gives you a structured report you can share with a doctor — in plain language, with honest
            uncertainty.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to={routes.signUp} className={buttonVariants({ size: 'lg' })}>
              Start an assessment <ArrowRight className="ml-1 size-4" aria-hidden="true" />
            </Link>
            <a href="#how-it-works" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
              See how it works
            </a>
          </div>

          <ul className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
            <li className="flex items-center gap-2">
              <Lock className="size-4 shrink-0 text-primary" aria-hidden="true" />
              Private by design
            </li>
            <li className="flex items-center gap-2">
              <TimerReset className="size-4 shrink-0 text-primary" aria-hidden="true" />
              Data auto-expires
            </li>
            <li className="flex items-center gap-2">
              <Download className="size-4 shrink-0 text-primary" aria-hidden="true" />
              PDF report included
            </li>
          </ul>

          <p className="mt-6 max-w-xl text-sm text-muted-foreground">
            Informational guidance only — not a diagnosis and not a substitute for professional medical advice.
          </p>
        </div>

        {/* Illustrative chat preview (static, clearly decorative) */}
        <div aria-hidden="true" className="hidden lg:block">
          <Card className="mx-auto max-w-md">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Stethoscope className="size-4" />
                </span>
                <div>
                  <CardTitle className="text-base">Health assessment</CardTitle>
                  <CardDescription>Example conversation</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="max-w-[85%] rounded-lg rounded-bl-sm bg-muted px-4 py-2 text-sm">
                I&apos;ve had a dull headache since this morning.
              </div>
              <div className="ml-auto max-w-[85%] rounded-lg rounded-br-sm bg-primary px-4 py-2 text-sm text-primary-foreground">
                Thank you. Is the headache on one side or both, and have you had any nausea or light sensitivity?
              </div>
              <div className="max-w-[85%] rounded-lg rounded-bl-sm bg-muted px-4 py-2 text-sm">
                Mostly on the right side. A little sensitive to bright light.
              </div>
              <div className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
                <span className="inline-flex size-2 animate-pulse rounded-full bg-primary" />
                MagicDoct is asking one focused question at a time…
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
      icon: <MessageSquareText className="size-5" aria-hidden="true" />,
      title: 'Start in your own words',
      body: 'No forms to fill in first. Describe the problem however makes sense to you — even if you are not sure how to describe it.',
    },
    {
      icon: <Brain className="size-5" aria-hidden="true" />,
      title: 'Adaptive, not a checklist',
      body: 'MagicDoct asks the most useful missing question next, based on what you have already said — not the same fixed list for everyone.',
    },
    {
      icon: <FileText className="size-5" aria-hidden="true" />,
      title: 'A report you can act on',
      body: 'You get a structured summary of what you reported, possible explanations with appropriate uncertainty, safety notes, and suggested next steps.',
    },
  ]

  return (
    <Section
      id="about"
      title="What MagicDoct is"
      lead="MagicDoct helps you organize symptom information and understand possible explanations. It does not replace a qualified healthcare professional."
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
    { n: 1, title: 'Describe your concern', body: 'Tell MagicDoct what is bothering you, when it started, and anything else that seems relevant.' },
    { n: 2, title: 'Answer focused questions', body: 'MagicDoct asks one clear follow-up question at a time, chosen from your answers so far.' },
    { n: 3, title: 'Review your report', body: 'When enough information is gathered, you receive a structured report with safety guidance and next steps.' },
    { n: 4, title: 'Share with a professional', body: 'Download the report as a PDF to bring to a doctor or nurse — it is designed to speed up that conversation.' },
  ]
  return (
    <Section id="how-it-works" title="How it works" lead="Four simple steps, at your pace." tone="muted">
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
    { icon: <Brain className="size-5" />, title: 'Adaptive interview', body: 'Questions are chosen based on your answers, so the conversation stays relevant and short.' },
    { icon: <HeartPulse className="size-5" />, title: 'Safety-first', body: 'Reported warning signs are checked continuously and can immediately redirect the assessment toward urgent care.' },
    { icon: <FileText className="size-5" />, title: 'Structured report', body: 'Symptoms, timeline, possible explanations, missing information, and next steps — clearly separated.' },
    { icon: <Download className="size-5" />, title: 'PDF export', body: 'Download a clean, readable PDF of your report to share with a healthcare professional.' },
    { icon: <Mic className="size-5" />, title: 'Voice input', body: 'Prefer to talk? Use your browser’s speech input where supported. You review the text before it is sent.' },
    { icon: <TimerReset className="size-5" />, title: 'Retention', body: 'Your assessment data and reports are automatically removed after a booked visit’s 6-hour window — or 24 hours after creation if unbooked. The deadline never resets.' },
  ]
  return (
    <Section id="features" title="Features" lead="Built to be genuinely useful, honest, and respectful of your data.">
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
    q: 'Is MagicDoct a doctor?',
    a: 'No. MagicDoct is an informational tool. It organizes your symptom information and offers possible explanations with uncertainty. It does not diagnose and does not replace a qualified healthcare professional.',
  },
  {
    q: 'How long is my data kept?',
    a: 'Each assessment has a fixed maximum lifetime: 6 hours from the visit when it is tied to a booked appointment, or 24 hours from creation when unbooked. After that it is automatically and permanently deleted — the deadline is never extended by activity.',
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
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Ready to organize your symptoms?</h2>
        <p className="max-w-xl text-navy-foreground/80">
          Start a free assessment. It takes a few minutes, and your data is automatically removed after a booked
          visit’s 6-hour window — or 24 hours after creation if unbooked.
        </p>
        <Link
          to={routes.signUp}
          className={cn(
            buttonVariants({ size: 'lg' }),
            'bg-primary-foreground text-navy shadow-xs hover:bg-primary-foreground/90 active:bg-primary-foreground/85',
          )}
        >
          Start an assessment <ArrowRight className="ml-1 size-4" aria-hidden="true" />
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
