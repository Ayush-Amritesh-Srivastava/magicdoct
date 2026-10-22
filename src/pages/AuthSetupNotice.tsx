import { Link } from 'react-router-dom'
import { Construction } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { buttonVariants } from '@/components/ui/button'
import { routes } from '@/lib/routes'

/**
 * TEMPORARY page shown while authentication (Phase 4) is being wired up.
 * This is deliberately explicit rather than a fake sign-in form.
 */
export default function AuthSetupNotice() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="max-w-md text-center">
        <CardHeader>
          <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-warning-light text-warning-foreground">
            <Construction className="size-6" aria-hidden="true" />
          </span>
          <CardTitle>Sign-in is not available yet</CardTitle>
          <CardDescription>
            Authentication is being connected to Supabase in the next build step. No sign-in happens on this screen —
            nothing is faked here.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link to={routes.home} className={buttonVariants()}>
            Back to home
          </Link>
        </CardContent>
      </Card>
    </div>
  )
}
