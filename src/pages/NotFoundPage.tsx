import { Link } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { buttonVariants } from '@/components/ui/button'
import { routes } from '@/lib/routes'

export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="max-w-md text-center">
        <CardHeader>
          <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Compass className="size-6" aria-hidden="true" />
          </span>
          <CardTitle>Page not found</CardTitle>
          <CardDescription>The page you are looking for does not exist or may have moved.</CardDescription>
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
