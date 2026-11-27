import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Logo } from '@/components/brand/Logo'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { ShieldCheck } from 'lucide-react'
import { routes } from '@/lib/routes'

/**
 * Shared shell for authentication pages. Keeps the branding, a privacy
 * note, and a consistent card layout.
 */
export function AuthLayout({
  title,
  description,
  children,
  footer,
  error,
}: {
  title: string
  description: string
  children: ReactNode
  footer?: ReactNode
  error?: string | null
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-primary-light/50 via-background to-background px-4 py-12">
      <Link to={routes.home} className="mb-8" aria-label="Back to MagicDoct home">
        <Logo size="lg" />
      </Link>

      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <Alert variant="destructive" live>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {children}
        </CardContent>
      </Card>

      {footer && <div className="mt-6 text-center text-sm text-muted-foreground">{footer}</div>}

      <p className="mt-8 flex max-w-md items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <span>
          Informational guidance only — not a diagnosis. Please avoid sharing unnecessary personally identifying
          information. Assessment data is removed 6 hours after a booked visit, or 24 hours after creation for unbooked
          assessments.
        </span>
      </p>
    </div>
  )
}
