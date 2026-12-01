import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Menu, X } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { buttonVariants } from '@/components/ui/button'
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
          <button
            type="button"
            onClick={() => {
              const html = document.documentElement
              const theme = html.getAttribute('data-theme')
              html.setAttribute('data-theme', theme === 'dark' ? 'light' : 'dark')
            }}
            aria-label={document.documentElement.dataset.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'bg-card/50')}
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
                : ' circle cx="12" cy="12" r="5"/> <line x1="12" y1="1" x2="12" y2="3"/> <line x1="12" y1="21" x2="12" y2="23"/> <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/> <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/> <line x1="1" y1="12" x2="3" y2="12"/> <line x1="21" y1="12" x2="23" y2="12"/> <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/> <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
              }
            </svg>
          </button>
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
