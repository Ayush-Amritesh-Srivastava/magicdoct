import { Link } from 'react-router-dom'
import { Construction } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { buttonVariants } from '@/components/ui/button'
import { routes } from '@/lib/routes'

/**
 * Temporary honest placeholder for a route that is implemented in a later
 * build step. Explicitly says the feature is not ready rather than faking it.
 */
export function ComingSoonPage({ title, phase }: { title: string; phase: string }) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center justify-center px-4 py-16 text-center">
      <Card className="w-full">
        <CardHeader>
          <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-warning-light text-warning-foreground">
            <Construction className="size-6" aria-hidden="true" />
          </span>
          <CardTitle className="text-2xl">{title}</CardTitle>
          <CardDescription>This screen is being built in {phase}. Nothing here is faked.</CardDescription>
        </CardHeader>
        <CardContent>
          <Link to={routes.dashboard} className={buttonVariants()}>
            Back to dashboard
          </Link>
        </CardContent>
      </Card>
    </div>
  )
}
