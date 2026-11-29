import { describe, it, expect } from 'vitest'
import { appNav, isLocked, isNavActive, navPathname, navTarget } from './appNav'
import { routes } from '@/lib/routes'

const byLabel = (label: string) => {
  const item = appNav.find((i) => i.label === label)
  if (!item) throw new Error(`missing nav item: ${label}`)
  return item
}

describe('sidebar sections', () => {
  it('offers dashboard, appointments, connect database, privacy and settings', () => {
    expect(appNav.map((i) => i.label)).toEqual([
      'Dashboard',
      'Appointments',
      'Connect database',
      'Privacy & data',
      'Account settings',
    ])
  })

  it('has no "New assessment" entry — patients start assessments from their invite link', () => {
    expect(appNav.some((i) => /assessment/i.test(i.label))).toBe(false)
    expect(appNav.some((i) => i.to.startsWith('/chat'))).toBe(false)
  })

  it('locks only the sections that need a practice account', () => {
    expect(isLocked(byLabel('Appointments'), false)).toBe(true)
    expect(isLocked(byLabel('Connect database'), false)).toBe(true)
  })

  it('keeps the dashboard, privacy and settings open before setup', () => {
    expect(isLocked(byLabel('Dashboard'), false)).toBe(false)
    expect(isLocked(byLabel('Privacy & data'), false)).toBe(false)
    expect(isLocked(byLabel('Account settings'), false)).toBe(false)
  })

  it('unlocks every section once the practice account exists', () => {
    for (const item of appNav) expect(isLocked(item, true), item.label).toBe(false)
  })

  it('sends locked sections to the setup page, unlocked sections to themselves', () => {
    expect(navTarget(byLabel('Appointments'), false)).toBe(routes.setup)
    expect(navTarget(byLabel('Connect database'), false)).toBe(routes.setup)
    expect(navTarget(byLabel('Appointments'), true)).toBe(routes.appointments)
    expect(navTarget(byLabel('Connect database'), true)).toBe(routes.connect)
    expect(navTarget(byLabel('Dashboard'), false)).toBe(routes.dashboard)
  })
})

describe('active section', () => {
  it('matches on pathname, ignoring the query string', () => {
    expect(navPathname(byLabel('Appointments'))).toBe('/appointments')
    expect(isNavActive(byLabel('Appointments'), '/appointments', true)).toBe(true)
    expect(isNavActive(byLabel('Appointments'), '/dashboard', true)).toBe(false)
  })

  it('highlights the locked section that led to the setup page', () => {
    expect(isNavActive(byLabel('Appointments'), routes.setup, false)).toBe(true)
    // Nothing to highlight once the account exists and you visit /setup.
    expect(isNavActive(byLabel('Appointments'), routes.setup, true)).toBe(false)
    expect(isNavActive(byLabel('Dashboard'), routes.setup, false)).toBe(false)
  })
})
