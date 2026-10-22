import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import LandingPage from './LandingPage'

function renderLanding() {
  return render(
    <MemoryRouter>
      <LandingPage />
    </MemoryRouter>,
  )
}

describe('LandingPage', () => {
  it('renders the brand and hero headline', () => {
    renderLanding()
    expect(screen.getAllByText(/MagicDoct/).length).toBeGreaterThan(0)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/understand your symptoms/i)
  })

  it('renders all required sections with their anchors', () => {
    renderLanding()
    for (const id of ['about', 'how-it-works', 'features', 'safety', 'privacy', 'faq']) {
      expect(document.getElementById(id)).toBeInTheDocument()
    }
  })

  it('states the medical limitation clearly (not a substitute for a professional)', () => {
    renderLanding()
    expect(screen.getAllByText(/does not replace a qualified healthcare professional/i).length).toBeGreaterThan(0)
  })

  it('explains the 24-hour retention window', () => {
    renderLanding()
    expect(screen.getAllByText(/24 hours/i).length).toBeGreaterThan(0)
  })

  it('warns about emergencies', () => {
    renderLanding()
    expect(screen.getAllByText(/emergency/i).length).toBeGreaterThan(0)
  })

  it('links sign in and sign up to the auth routes', () => {
    renderLanding()
    const signInLinks = screen.getAllByRole('link', { name: /sign in/i })
    const signUpLinks = screen.getAllByRole('link', { name: /sign up/i })
    expect(signInLinks.length).toBeGreaterThan(0)
    expect(signUpLinks.length).toBeGreaterThan(0)
    expect(signInLinks.some((a) => a.getAttribute('href') === '/signin')).toBe(true)
    expect(signUpLinks.some((a) => a.getAttribute('href') === '/signup')).toBe(true)
  })

  it('has a call to action pointing to sign-up', () => {
    renderLanding()
    const ctas = screen.getAllByRole('link', { name: /start an assessment/i })
    expect(ctas.length).toBeGreaterThan(0)
    expect(ctas.every((a) => a.getAttribute('href') === '/signup')).toBe(true)
  })

  it('renders the FAQ entries', () => {
    renderLanding()
    expect(screen.getByText(/How long is my data kept\?/i)).toBeInTheDocument()
  })
})
