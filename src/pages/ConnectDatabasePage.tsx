import { ConnectDatabaseSection } from '@/features/appointments/ConnectDatabaseSection'

/**
 * "Connect database" — a practice-scoped section of its own.
 *
 * Holds only the provider snippets (PostgreSQL / MySQL / MongoDB / REST
 * API) for fetching and adding appointment data from your own code, so it
 * is no longer buried at the bottom of the Appointments page.
 */
export default function ConnectDatabasePage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Connect database</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Connect your own database to this organisation&apos;s appointment data — one snippet per provider that
          fetches appointments automatically and adds new ones.
        </p>
      </header>

      <ConnectDatabaseSection embedded />
    </div>
  )
}
