import { describe, it, expect } from 'vitest'
import { isExpired, msUntil, formatRemaining, parseIso, RETENTION_HOURS } from './expiry'

describe('expiry helpers', () => {
  it('uses a fixed 24-hour retention window', () => {
    expect(RETENTION_HOURS).toBe(24)
  })

  it('parses ISO timestamps', () => {
    expect(parseIso('2026-01-01T00:00:00Z').getTime()).toBe(Date.parse('2026-01-01T00:00:00Z'))
  })

  it('throws on invalid timestamps instead of silently succeeding', () => {
    expect(() => parseIso('not-a-date')).toThrow()
  })

  it('marks a conversation expired exactly at the deadline', () => {
    const now = new Date('2026-01-01T10:00:00Z')
    const expiresAt = '2026-01-01T10:00:00Z'
    // At the exact deadline it is expired (<=).
    expect(isExpired(expiresAt, now)).toBe(true)
    expect(isExpired('2026-01-01T10:00:01Z', now)).toBe(false)
  })

  it('treats future deadlines as not expired', () => {
    const now = new Date('2026-01-01T10:00:00Z')
    expect(isExpired('2026-01-02T10:00:00Z', now)).toBe(false)
  })

  it('computes remaining time and never goes negative', () => {
    const now = new Date('2026-01-01T10:00:00Z')
    expect(msUntil('2026-01-01T11:00:00Z', now)).toBe(3_600_000)
    expect(msUntil('2026-01-01T09:00:00Z', now)).toBe(0)
  })

  it('formats remaining time in human terms', () => {
    const now = new Date('2026-01-01T10:00:00Z')
    expect(formatRemaining('2026-01-02T10:00:00Z', now)).toBe('1d 0h')
    expect(formatRemaining('2026-01-01T13:30:00Z', now)).toBe('3h 30m')
    expect(formatRemaining('2026-01-01T10:45:00Z', now)).toBe('45m')
    expect(formatRemaining('2026-01-01T09:00:00Z', now)).toBe('expired')
  })

  it('confirms a 24h-from-creation deadline math', () => {
    const created = new Date('2026-01-01T10:00:00Z')
    const expires = new Date(created.getTime() + RETENTION_HOURS * 3_600_000)
    const beforeDeadline = new Date(expires.getTime() - 1)
    const atDeadline = expires
    expect(isExpired(expires.toISOString(), beforeDeadline)).toBe(false)
    expect(isExpired(expires.toISOString(), atDeadline)).toBe(true)
  })
})
