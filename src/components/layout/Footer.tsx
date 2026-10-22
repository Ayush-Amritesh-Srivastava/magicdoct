import { Link } from 'react-router-dom'
import { Logo } from '@/components/brand/Logo'
import { routes } from '@/lib/routes'

export function Footer() {
  const year = new Date().getFullYear()
  return (
    <footer className="border-t border-border bg-card">
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-3">
            <Logo />
            <p className="max-w-xs text-sm text-muted-foreground">
              MagicDoct helps you organize symptom information and understand possible explanations. It does not replace a
              qualified healthcare professional.
            </p>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground">Application</h3>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li><Link className="hover:text-foreground" to={routes.signUp}>Start an assessment</Link></li>
              <li><Link className="hover:text-foreground" to={routes.signIn}>Sign in</Link></li>
              <li><a className="hover:text-foreground" href="/#how-it-works">How it works</a></li>
              <li><a className="hover:text-foreground" href="/#faq">FAQ</a></li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground">Important</h3>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li><Link className="hover:text-foreground" to={routes.privacy}>Privacy &amp; data retention</Link></li>
              <li><a className="hover:text-foreground" href="/#safety">Safety &amp; limitations</a></li>
            </ul>
          </div>
        </div>

        <div className="mt-10 border-t border-border pt-6">
          <p className="text-xs text-muted-foreground">
            &copy; {year} MagicDoct. Informational guidance only — not a medical diagnosis, not a medical device, and not a
            substitute for professional medical advice. In an emergency, contact your local emergency services.
          </p>
        </div>
      </div>
    </footer>
  )
}
