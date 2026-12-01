import type { ReactNode } from 'react'
import { CheckCircle2, Lightbulb, ListChecks, ShieldAlert, Stethoscope, TriangleAlert } from 'lucide-react'
import type { HealthReport } from '@/lib/database.types'
import { NearbyCareSection } from '@/features/nearby/NearbyCareSection'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

/** Color/label mapping for the safety-urgency level badge. */
export const URGENCY: Record<HealthReport['safetyUrgency']['level'], { badge: string; label: string }> = {
  emergency: { badge: 'destructive', label: 'Emergency' },
  prompt: { badge: 'warning', label: 'Seek prompt care' },
  routine: { badge: 'default', label: 'Routine' },
  monitor: { badge: 'muted', label: 'Monitor' },
}

/**
 * The report's content sections, shared by the patient/organisation
 * ReportPage and the doctor's read-only appointment viewer. Page chrome
 * (header, expiry countdown, PDF download) stays with the caller.
 *
 * `showNearbyCare` is on for the patient-facing page and off for the doctor:
 * nearby facilities are suggestions for the PATIENT to reach, not reading
 * material for the clinician who is already the care.
 */
export function ReportBody({
  report,
  showNearbyCare = true,
}: {
  report: HealthReport
  showNearbyCare?: boolean
}) {
  const urgent = report.safetyUrgency.level === 'emergency' || report.safetyUrgency.level === 'prompt'

  return (
    <>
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
      {showNearbyCare && <NearbyCareSection report={report} />}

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
    </>
  )
}

function SectionCard({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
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
