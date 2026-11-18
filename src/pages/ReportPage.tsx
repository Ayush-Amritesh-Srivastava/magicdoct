import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Lightbulb,
  ListChecks,
  RefreshCw,
  ShieldAlert,
  Stethoscope,
  TimerReset,
  TriangleAlert,
} from 'lucide-react'
import { fetchReport, generateReport, getPdfSignedUrl } from '@/features/report/reportApi'
import type { ReportFetched, ReportGenerated } from '@/features/report/reportApi'
import { NearbyCareSection } from '@/features/nearby/NearbyCareSection'
import type { HealthReport } from '@/lib/database.types'
import { formatDateTime, formatRemaining, isExpired } from '@/lib/expiry'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { isPatientAssessment } from '@/lib/patientAssessment'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; report: HealthReport; createdAt: string; expiresAt: string }
  | { kind: 'error'; message: string }
  | { kind: 'expired' }

/** Color/label mapping for the safety-urgency level badge. */
const URGENCY: Record<HealthReport['safetyUrgency']['level'], { badge: string; label: string }> = {
  emergency: { badge: 'destructive', label: 'Emergency' },
  prompt: { badge: 'warning', label: 'Seek prompt care' },
  routine: { badge: 'default', label: 'Routine' },
  monitor: { badge: 'muted', label: 'Monitor' },
}

export default function ReportPage() {
  const { id: conversationId } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  // A patient (invite-started) report never offers a route into the
  // organisation's dashboard — see lib/patientAssessment.ts.
  const isPatient = isPatientAssessment(searchParams)
  const [loadState, setLoadState] = useState<LoadState>({ kind: 'loading' })
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  // Guards against concurrent loads (React StrictMode double-mount, or a
  // mount racing a retry) so we never fire TWO expensive generate calls for
  // the same conversation. Resets when a load settles, so Retry still works.
  const loadingRef = useRef(false)

  const load = useCallback(async () => {
    if (!conversationId || loadingRef.current) return
    loadingRef.current = true
    setLoadState({ kind: 'loading' })
    setDownloadError(null)
    try {
      // Report may already exist (fetch) or not (generate). The server is
      // idempotent, so generate returns the existing one rather than a dupe.
      let result: ReportFetched | ReportGenerated
      try {
        result = await fetchReport(conversationId)
      } catch (e) {
        const status = (e as { status?: number })?.status
        if (status === 404) result = await generateReport(conversationId)
        else throw e
      }
      setLoadState({
        kind: 'ready',
        report: result.report,
        createdAt: 'createdAt' in result ? result.createdAt : new Date().toISOString(),
        expiresAt: result.expiresAt,
      })
    } catch (e) {
      const status = (e as { status?: number })?.status
      if (status === 410 || status === 404) {
        setLoadState({ kind: 'expired' })
        return
      }
      setLoadState({ kind: 'error', message: getErrorMessage(e) })
    } finally {
      // Release the in-flight guard so a manual Retry can run a fresh load.
      loadingRef.current = false
    }
  }, [conversationId])

  useEffect(() => {
    void load()
  }, [load])

  async function onDownload() {
    if (!conversationId || downloading) return
    setDownloading(true)
    setDownloadError(null)
    try {
      const { url } = await getPdfSignedUrl(conversationId)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (e) {
      setDownloadError(getErrorMessage(e))
    } finally {
      setDownloading(false)
    }
  }

  if (loadState.kind === 'loading') {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  if (loadState.kind === 'expired') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TimerReset className="size-5 text-warning" aria-hidden="true" /> This report is no longer available
            </CardTitle>
            <CardDescription>
              For an assessment tied to a booked visit, the conversation, its messages, and any report are
              permanently deleted 6 hours after the visit. For an unbooked assessment, the window is 24 hours
              from creation. You can start a fresh assessment.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isPatient ? (
              <Link to={routes.home} className={buttonVariants()}>
                <ArrowLeft className="size-4" aria-hidden="true" /> Back to home
              </Link>
            ) : (
              <Link to={routes.dashboard} className={buttonVariants()}>
                <ArrowLeft className="size-4" aria-hidden="true" /> Back to dashboard
              </Link>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }

  if (loadState.kind === 'error') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <Alert variant="destructive" live>
          <AlertTitle>Could not load this report</AlertTitle>
          <AlertDescription className="flex items-center gap-3">
            <span>{loadState.message}</span>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="size-4" aria-hidden="true" /> Retry
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  const { report, createdAt, expiresAt } = loadState
  const urgency = URGENCY[report.safetyUrgency.level]
  const urgent = report.safetyUrgency.level === 'emergency' || report.safetyUrgency.level === 'prompt'
  const expired = isExpired(expiresAt)

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      {/* Patient confirmation — this is all the patient should see: their
          assessment, submitted and linked back to their appointment. */}
      {isPatient && (
        <Alert variant="success" className="mb-6">
          <CheckCircle2 className="size-5" aria-hidden="true" />
          <div className="flex-1">
            <AlertTitle>Assessment submitted successfully</AlertTitle>
            <AlertDescription>
              Your answers are complete and linked to your appointment — your clinic can now open the report from
              the booking.
            </AlertDescription>
          </div>
        </Alert>
      )}

      {/* Header */}
      <div className="mb-6 flex flex-col gap-3">
        {!isPatient && (
          <Link to={routes.dashboard} className={buttonVariants({ variant: 'ghost', size: 'sm' }) + ' self-start'}>
            <ArrowLeft className="size-4" aria-hidden="true" /> Dashboard
          </Link>
        )}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
              <FileText className="size-6 text-primary" aria-hidden="true" /> Health assessment report
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">Generated {formatDateTime(createdAt)}</p>
          </div>
          <Badge variant={urgency.badge as never}>{urgency.label}</Badge>
        </div>
        {expired ? (
          <Alert variant="warning">
            <TimerReset className="size-5" aria-hidden="true" />
            <div className="flex-1">
              <AlertDescription>
                This report has expired and will be permanently deleted — for a booked assessment that is 6
                hours after the visit, for an unbooked one 24 hours from creation.
              </AlertDescription>
            </div>
          </Alert>
        ) : (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <TimerReset className="size-3.5 text-primary" aria-hidden="true" />
            Expires in {formatRemaining(expiresAt)}
          </p>
        )}
      </div>

      {/* Safety / urgency — surfaced first, never buried */}
      <Alert variant={urgent ? 'destructive' : 'info'} className="mb-6" live={urgent}>
        <ShieldAlert className="size-5" aria-hidden="true" />
        <div className="flex-1">
          <AlertTitle>Safety guidance</AlertTitle>
          <AlertDescription>{report.safetyUrgency.statement}</AlertDescription>
        </div>
      </Alert>

      {/* Summary */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Summary</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm leading-relaxed text-foreground">{report.summary}</p>
          {report.timeline && (
            <p className="mt-3 text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Timeline: </span>
              {report.timeline}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Reported symptoms */}
      {report.reportedSymptoms.length > 0 && (
        <SectionCard icon={<Stethoscope className="size-5" aria-hidden="true" />} title="Reported symptoms">
          <ul className="flex flex-wrap gap-2">
            {report.reportedSymptoms.map((s, i) => (
              <li key={i}>
                <Badge variant="muted">{s}</Badge>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      {/* Nearby care — location-based clinics/doctors related to this assessment */}
      <NearbyCareSection report={report} />

      {/* Possible explanations */}
      {report.possibleExplanations.length > 0 && (
        <SectionCard icon={<Lightbulb className="size-5" aria-hidden="true" />} title="Possible explanations">
          <p className="mb-3 text-xs text-muted-foreground">
            These are informational possibilities to discuss with a clinician — not a diagnosis.
          </p>
          <div className="space-y-4">
            {report.possibleExplanations.map((e, i) => (
              <div key={i} className="rounded-lg border border-border p-4">
                <p className="text-sm font-medium text-foreground">{e.explanation}</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">Why considered: </span>
                  {e.whyConsidered}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">Uncertainty: </span>
                  {e.uncertainty}
                </p>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {/* Relevant answers */}
      {report.relevantAnswers.length > 0 && (
        <SectionCard icon={<ListChecks className="size-5" aria-hidden="true" />} title="Relevant answers">
          <dl className="space-y-3">
            {report.relevantAnswers.map((a, i) => (
              <div key={i}>
                <dt className="text-sm font-medium text-foreground">{a.question}</dt>
                <dd className="text-sm text-muted-foreground">{a.answer}</dd>
              </div>
            ))}
          </dl>
        </SectionCard>
      )}

      {/* Missing information */}
      {report.missingInformation.length > 0 && (
        <SectionCard icon={<TriangleAlert className="size-5" aria-hidden="true" />} title="Missing information">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {report.missingInformation.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </SectionCard>
      )}

      {/* Next steps */}
      {report.nextSteps.length > 0 && (
        <SectionCard icon={<CheckCircle2 className="size-5" aria-hidden="true" />} title="Next steps">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {report.nextSteps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </SectionCard>
      )}

      {/* Questions for clinician */}
      {report.questionsForClinician.length > 0 && (
        <SectionCard icon={<Stethoscope className="size-5" aria-hidden="true" />} title="Questions to ask your clinician">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {report.questionsForClinician.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </SectionCard>
      )}

      {/* Limitations */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Limitations</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm leading-relaxed text-muted-foreground">{report.limitations}</p>
        </CardContent>
      </Card>

      {/* Download + errors */}
      <div className="flex flex-col gap-3">
        {downloadError && (
          <Alert variant="destructive" live>
            <AlertDescription>{downloadError}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void onDownload()} loading={downloading} disabled={expired}>
            <Download className="size-4" aria-hidden="true" /> Download PDF
          </Button>
          <Link
            to={isPatient ? `${routes.chatNew}&as=patient` : routes.chatNew}
            className={buttonVariants({ variant: 'default' })}
          >
            Start new assessment
          </Link>
          {!isPatient && (
            <Link to={routes.dashboard} className={buttonVariants({ variant: 'outline' })}>
              Back to dashboard
            </Link>
          )}
        </div>
      </div>
    </div>
  )
}

function SectionCard({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode
  title: string
  children: React.ReactNode
}) {
  return (
    <Card className="mb-6">
      <CardHeader className="flex-row items-center gap-2 space-y-0">
        <span className="text-primary">{icon}</span>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}
