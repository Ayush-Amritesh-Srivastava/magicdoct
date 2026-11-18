import type { ElementType } from 'react'
import { CalendarDays, Database, LayoutDashboard, Plus, Settings, ShieldCheck } from 'lucide-react'
import { routes } from '@/lib/routes'

export interface NavItem {
  label: string
  /** Target once the section is unlocked. */
  to: string
  icon: ElementType
  /** Sections that need a practice account before they open. */
  requiresPractice?: boolean
}

/**
 * Sidebar sections, in display order.
 *
 * "New assessment", "Appointments" and "Connect database" are
 * practice-scoped: an assessment belongs to a practice, appointments are
 * booked against it, and the connection snippets read that appointment
 * data — so all three stay locked until the account exists. Dashboard,
 * privacy and account settings stay open — the dashboard is where the
 * setup prompt lives.
 */
export const appNav: NavItem[] = [
  { label: 'Dashboard', to: routes.dashboard, icon: LayoutDashboard },
  { label: 'New assessment', to: routes.chatNew, icon: Plus, requiresPractice: true },
  { label: 'Appointments', to: routes.appointments, icon: CalendarDays, requiresPractice: true },
  { label: 'Connect database', to: routes.connect, icon: Database, requiresPractice: true },
  { label: 'Privacy & data', to: routes.privacy, icon: ShieldCheck },
  { label: 'Account settings', to: routes.settings, icon: Settings },
]

/** Whether a section is still locked (no practice account yet). */
export function isLocked(item: NavItem, hasPractice: boolean): boolean {
  return Boolean(item.requiresPractice) && !hasPractice
}

/** Where a section leads: locked ones fall through to the setup page. */
export function navTarget(item: NavItem, hasPractice: boolean): string {
  return isLocked(item, hasPractice) ? routes.setup : item.to
}

/** The pathname an item highlights on (`/chat?new=1` highlights on `/chat`). */
export function navPathname(item: NavItem): string {
  return item.to.split('?')[0] ?? item.to
}

/** A section is current when its path matches, or it is the one sending you to setup. */
export function isNavActive(item: NavItem, pathname: string, hasPractice: boolean): boolean {
  if (navPathname(item) === pathname) return true
  return isLocked(item, hasPractice) && pathname === routes.setup
}
