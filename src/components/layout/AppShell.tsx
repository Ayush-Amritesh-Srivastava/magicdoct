import { type ReactNode, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { LayoutDashboard, LogOut, Menu, Settings, ShieldCheck, TimerReset, X } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { buttonVariants } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthProvider'
import { routes } from '@/lib/routes'

const links = [
  { label: 'Dashboard', to: routes.dashboard, icon: LayoutDashboard },
  { label: 'Account settings', to: routes.settings, icon: Settings },
  { label: 'Privacy & data', to: routes.privacy, icon: ShieldCheck },
]

/**
 * Authenticated application shell: top navigation with sign-out.
 * Rendered inside RequireAuth, so a session always exists here.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  async function onSignOut() {
    await signOut()
    navigate(routes.home, { replace: true })
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-card/85 backdrop-blur supports-[backdrop-filter]:bg-card/70">
        <nav className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6" aria-label="Application">
          <Link to={routes.dashboard} aria-label="MagicDoct dashboard">
            <Logo />
          </Link>

          <div className="hidden items-center gap-1 md:flex">
            {links.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                className={buttonVariants({ variant: 'ghost', size: 'sm' })}
              >
                <l.icon className="size-4" aria-hidden="true" />
                {l.label}
              </Link>
            ))}
            <button type="button" onClick={onSignOut} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <LogOut className="size-4" aria-hidden="true" />
              Sign out
            </button>
          </div>

          <button
            type="button"
            className="inline-flex size-10 items-center justify-center rounded-md text-foreground hover:bg-muted md:hidden"
            aria-expanded={open}
            aria-controls="app-mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </nav>

        {open && (
          <div id="app-mobile-nav" className="border-t border-border bg-card px-4 pb-4 pt-2 md:hidden">
            <div className="flex flex-col gap-1">
              {links.map((l) => (
                <Link
                  key={l.to}
                  to={l.to}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <l.icon className="size-4" aria-hidden="true" />
                  {l.label}
                </Link>
              ))}
              <button
                type="button"
                onClick={onSignOut}
                className="mt-2 flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                <LogOut className="size-4" aria-hidden="true" />
                Sign out
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="flex items-center gap-1.5">
            <TimerReset className="size-3.5 text-primary" aria-hidden="true" />
            Assessment data is automatically removed 24 hours after creation.
          </p>
          {user && <p>Signed in as {user.email}</p>}
        </div>
      </footer>
    </div>
  )
}
