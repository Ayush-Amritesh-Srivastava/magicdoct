import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Menu, X } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { buttonVariants } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/cn'

const navLinks = [
  { label: 'About', href: '/#about' },
  { label: 'How it works', href: '/#how-it-works' },
  { label: 'Features', href: '/#features' },
  { label: 'Safety', href: '/#safety' },
  { label: 'Privacy', href: '/#privacy' },
  { label: 'FAQ', href: '/#faq' },
]

/**
 * Responsive site navigation for the public landing page.
 * Anchors scroll to sections when already on the landing page;
 * otherwise they navigate back to it first.
 */
export function Navbar() {
  const [open, setOpen] = useState(false)
  const { pathname, hash } = useLocation()
  const onLanding = pathname === '/'

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card/85 backdrop-blur supports-[backdrop-filter]:bg-card/70">
      <nav className="mx-auto flex h-16 max-w-6xl items-center px-4 sm:px-6" aria-label="Main">
        {/* Equal-flex side columns keep the section links dead-centre —
            justify-between alone drifts them left whenever the auth buttons
            are wider than the logo. */}
        <Link to={routes.home} className="flex flex-1 items-center" aria-label="MagicDoct home">
          <Logo />
        </Link>

        {/* Desktop links — h-8 matches the sm buttons exactly, so the whole
            bar shares one height and one baseline. */}
        <div className="hidden items-center gap-1 lg:flex">
          {navLinks.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className={cn(
                'flex h-8 items-center rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
                onLanding && hash === l.href.slice(1) && 'text-foreground',
              )}
            >
              {l.label}
            </a>
          ))}
        </div>

        <div className="hidden flex-1 items-center justify-end gap-2 lg:flex">
          <Link to={routes.signIn} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            Sign in
          </Link>
          <Link to={routes.signUp} className={buttonVariants({ size: 'sm' })}>
            Sign up
          </Link>
          <Switch
            offLabel="Light"
            onLabel="Dark"
            aria-label="Toggle dark mode"
            onChange={(dark) => {
              document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
            }}
          />
        </div>

        {/* Mobile toggle */}
        <button
          type="button"
          className="ml-auto inline-flex size-10 items-center justify-center rounded-md text-foreground hover:bg-muted lg:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </nav>

      {/* Mobile menu */}
      {open && (
        <div id="mobile-nav" className="border-t border-border bg-card px-4 pb-4 pt-2 lg:hidden">
          <div className="flex flex-col gap-1">
            {navLinks.map((l) => (
              <a
                key={l.href}
                href={l.href}
                onClick={() => setOpen(false)}
                className={cn(
                  'flex h-10 items-center rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
                  onLanding && hash === l.href.slice(1) && 'bg-muted text-foreground',
                )}
              >
                {l.label}
              </a>
            ))}
            <div className="mt-3 flex flex-col gap-2">
              <Switch
                offLabel="Light"
                onLabel="Dark"
                aria-label="Toggle dark mode"
                onChange={(dark) => {
                  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
                }}
                className="justify-center py-1"
              />
              <Link to={routes.signIn} className={buttonVariants({ variant: 'outline' })} onClick={() => setOpen(false)}>
                Sign in
              </Link>
              <Link to={routes.signUp} className={buttonVariants()} onClick={() => setOpen(false)}>
                Sign up
              </Link>
            </div>
          </div>
        </div>
      )}
    </header>
  )
}
