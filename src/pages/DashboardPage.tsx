import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, FileText, Hourglass, Lock, Plus, RefreshCw, TimerReset } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { usePractice } from '@/features/practice/PracticeProvider'
import { fetchDashboardConversations, type DashboardConversation } from '@/features/conversations/conversationApi'
import { formatDateTime, formatRemaining } from '@/lib/expiry'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

export default function DashboardPage() {
  const { user, configured } = useAuth()
  const { practice, loading: practiceLoading } = usePractice()
  const [items, setItems] = useState<DashboardConversation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  // No practice account yet → the practice-scoped sections stay locked.
  const needsSetup = !practiceLoading && !practice

  const load = useCallback(async () => {
    if (!user) return
    setError(null)
    setLoading(true)
    try {
      setItems(await fetchDashboardConversations(user.id))
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <Link to={routes.home} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Home
      </Link>

      {/* Welcome */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Welcome back</h1>
          <p className="mt-1 text-muted-foreground">
            {user?.email ? `Signed in as ${user.email}` : 'Start or continue a health assessment.'}
          </p>
        </div>
        <Link
          to={needsSetup ? routes.setup : routes.chatNew}
          className={buttonVariants({ size: 'lg' })}
        >
          {needsSetup ? <Lock className="size-4" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
          {needsSetup ? 'Set up your practice' : 'Start new assessment'}
        </Link>
      </div>

      {!configured && (
        <Alert variant="warning" className="mt-6">
          <AlertTitle>Supabase is not configured</AlertTitle>
          <AlertDescription>
            Copy <code>.env.example</code> to <code>.env</code>, add your Supabase URL and anon key, then restart. See
            the README for setup steps.
          </AlertDescription>
        </Alert>
      )}

      {/* Practice-account prompt: the sidebar locks New assessment + Appointments until this exists. */}
      {needsSetup && (
        <Alert variant="warning" className="mt-6">
          <AlertTitle>Your practice account is not set up yet</AlertTitle>
          <AlertDescription>
            Add your practice name, doctor, and address once to unlock the rest of the sidebar. This is your
            organisation&apos;s profile, not a health record.
            <span className="mt-3 block">
              <Link to={routes.setup} className={buttonVariants({ size: 'sm' })}>
                <Lock className="size-4" aria-hidden="true" />
                Set up your practice
              </Link>
            </span>
          </AlertDescription>
        </Alert>
      )}

      {/* Retention notice */}
      <Card className="mt-6">
        <CardContent className="flex items-start gap-3 pt-6">
          <TimerReset className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">
            Each assessment has a fixed lifetime, counted from the moment it is created. For a booked visit the
            window is <strong className="text-foreground">6 hours</strong>; for an unbooked assessment it is 24 hours.
            Continuing the chat does not extend it. After that, the conversation, its messages, and any report are
            permanently deleted and become inaccessible immediately at the deadline.
          </p>
        </CardContent>
      </Card>

      {/* Conversations */}
      <div className="mt-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Your assessments</h2>
          {!loading && !error && (
            <Button variant="ghost" size="sm" onClick={() => void load()}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Refresh
            </Button>
          )}
        </div>

        {loading && (
          <div className="grid gap-4 sm:grid-cols-2">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-36 rounded-xl" />
            ))}
          </div>
        )}

        {!loading && error && (
          <Alert variant="destructive" live>
            <AlertTitle>Could not load your assessments</AlertTitle>
            <AlertDescription className="flex items-center gap-3">
              <span>{error}</span>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                <RefreshCw className="size-4" aria-hidden="true" />
                Retry
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {!loading && !error && (items?.length ?? 0) === 0 && (
          <Card>
            <CardHeader className="text-center">
              <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Hourglass className="size-6" aria-hidden="true" />
              </span>
              <CardTitle>No assessments yet</CardTitle>
              <CardDescription>
                When you start an assessment, it will appear here so you can continue it until it expires.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex justify-center">
              <Link to={routes.chatNew} className={buttonVariants()}>
                <Plus className="size-4" aria-hidden="true" />
                Start your first assessment
              </Link>
            </CardContent>
          </Card>
        )}

        {!loading && !error && (items?.length ?? 0) > 0 && (
          <ul className="grid gap-4 sm:grid-cols-2">
            {items!.map((c) => (
              <li key={c.id}>
                <Card className="h-full">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-base">Assessment</CardTitle>
                      {c.hasReport ? (
                        <Badge variant="success">
                          <FileText className="mr-1 size-3" aria-hidden="true" /> Report ready
                        </Badge>
                      ) : (
                        <Badge variant="muted">In progress</Badge>
                      )}
                    </div>
                    <CardDescription>Started {formatDateTime(c.created_at)}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Hourglass className="size-3.5 text-primary" aria-hidden="true" />
                      Expires in {formatRemaining(c.expires_at)}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Link to={`${routes.chat}?c=${c.id}`} className={buttonVariants({ size: 'sm' })}>
                        {c.hasReport ? 'Review' : 'Continue'}
                      </Link>
                      {c.hasReport && (
                        <Link to={routes.report(c.id)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                          <FileText className="size-4" aria-hidden="true" />
                          View report
                        </Link>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
