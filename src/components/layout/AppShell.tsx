import { type ReactNode, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Lock, LogOut, Menu, TimerReset, X } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { buttonVariants } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthProvider'
import { usePractice } from '@/features/practice/PracticeProvider'
import { appNav, isLocked, isNavActive, navTarget } from '@/components/layout/appNav'
import { routes } from '@/lib/routes'
import { isPatientAssessment } from '@/lib/patientAssessment'
import { cn } from '@/lib/cn'

/**
 * Authenticated application shell: sidebar navigation with sign-out.
 *
 * Sections that need a practice (organisation) account show a lock and lead
 * to the setup page until that account exists; once it does, the same links
 * open the real section with no further ceremony.
 *
 * Rendered inside RequireAuth, so a session always exists here. The sidebar
 * collapses to a top bar + drawer below `md`.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth()
  const { practice, loading: practiceLoading } = usePractice()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)

  const hasPractice = Boolean(practice)

  // An assessment started from an emailed invite is the patient's visit: render
  // it chrome-free — no app sidebar, top bar or footer — until it is done, so
  // the patient only ever sees the assessment itself (see patientAssessment.ts).
  const patientAssessment =
    isPatientAssessment(new URLSearchParams(location.search)) &&
    (location.pathname === '/chat' || /^\/report\//.test(location.pathname))

  async function onSignOut() {
    await signOut()
    navigate(routes.home, { replace: true })
  }

  const navList = (onNavigate?: () => void) => (
    <ul className="flex flex-col gap-1">
      {appNav.map((item) => {
        const locked = isLocked(item, hasPractice)
        const active = isNavActive(item, location.pathname, hasPractice)
        const Icon = item.icon

        return (
          <li key={item.label}>
            <Link
              to={navTarget(item, hasPractice)}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              aria-describedby={locked ? `${item.label}-lock-note` : undefined}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                active
                  ? 'bg-primary-light font-semibold text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                locked && 'opacity-80',
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="flex-1 truncate">{item.label}</span>
              {locked && (
                <>
                  <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                  <span id={`${item.label}-lock-note`} className="sr-only">
                    Locked until your practice account is created
                  </span>
                </>
              )}
            </Link>
          </li>
        )
      })}
    </ul>
  )

  const accountBlock = practiceLoading ? null : practice ? (
    <div className="mb-3 rounded-md border border-border bg-background px-3 py-2">
      <p className="truncate text-sm font-medium" title={practice.name}>
        {practice.name}
      </p>
      <p className="truncate text-xs text-muted-foreground" title={practice.doctor_name}>
        {practice.doctor_name}
      </p>
    </div>
  ) : (
    <Link
      to={routes.setup}
      onClick={() => setOpen(false)}
      className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mb-3 w-full justify-start')}
    >
      <Lock className="size-3.5" aria-hidden="true" />
      Set up your practice
    </Link>
  )

  return (
    <div className="flex min-h-screen bg-background">
      {/* ---------- Sidebar (desktop) ---------- */}
      {!patientAssessment && (
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-card md:flex">
        <div className="flex h-16 shrink-0 items-center border-b border-border px-4">
          <Link to={routes.dashboard} aria-label="MagicDoct dashboard">
            <Logo size="sm" />
          </Link>
        </div>

        <nav className="flex-1 overflow-y-auto p-3" aria-label="Application">
          {navList()}
        </nav>

        <div className="shrink-0 border-t border-border p-3">
          {accountBlock}
          <button
            type="button"
            onClick={() => void onSignOut()}
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'bg-card/50', 'w-full justify-start')}
          >
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </aside>
      )}

      {/* ---------- Content column ---------- */}
      <div className="flex min-w-0 flex-1 flex-col">
        {!patientAssessment && (
          <header className="sticky top-0 z-40 border-b border-border bg-card/85 backdrop-blur supports-[backdrop-filter]:bg-card/70 md:hidden">
          <div className="flex h-16 items-center justify-between px-4">
            <Link to={routes.dashboard} aria-label="MagicDoct dashboard">
              <Logo size="sm" />
            </Link>
            <button
              type="button"
              className="inline-flex size-10 items-center justify-center rounded-md text-foreground hover:bg-muted"
              aria-expanded={open}
              aria-controls="app-mobile-nav"
              aria-label={open ? 'Close menu' : 'Open menu'}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>

          {open && (
            <div id="app-mobile-nav" className="border-t border-border bg-card px-4 pb-4 pt-2">
              <nav aria-label="Application">{navList(() => setOpen(false))}</nav>
              <div className="mt-3 border-t border-border pt-3">
                {accountBlock}
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'bg-card/50', 'w-full justify-start')}
                >
                  <LogOut className="size-4" aria-hidden="true" />
                  Sign out
                </button>
              </div>
            </div>
          )}
          </header>
        )}

        <main className="flex-1">{children}</main>

        {!patientAssessment && (
        <footer className="border-t border-border bg-card">
          <div className="flex flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p className="flex items-center gap-1.5">
              <TimerReset className="size-3.5 text-primary" aria-hidden="true" />
              Assessment data is automatically removed 6 hours after a booked visit, or 24 hours after creation for unbooked assessments.
            </p>
            {user && <p>Signed in as {user.email}</p>}
            <button
              type="button"
              onClick={() => {
                const html = document.documentElement
                const theme = html.getAttribute('data-theme')
                html.setAttribute('data-theme', theme === 'dark' ? 'light' : 'dark')
              }}
              aria-label={document.documentElement.dataset.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'bg-card/50', 'w-full justify-start')}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                className="size-4.5"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                {document.documentElement.dataset.theme === 'dark'
                  ? 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z'
                  : ' circle cx="12" cy="12" r="5"/> <line x1="12" y1="1" x2="12" y2="3"/> <line x1="12" y1="21" x2="12" y2="23"/> <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/> <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/> <line x1="1" y1="12" x2="3" y2="12"/> <line x1="21" y1="12" x2="23" y2="12"/> <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/> <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'}
              </svg>
            </button>
          </div>
        </footer>
        )}

      </div>
    </div>
  )
}
