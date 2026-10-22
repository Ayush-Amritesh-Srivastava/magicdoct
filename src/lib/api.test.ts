import { describe, it, expect } from 'vitest'
import { ApiError, isTransientApiError } from './api'

describe('isTransientApiError (auto-retry eligibility)', () => {
  it('accepts transient server failures: 5xx and rate limits', () => {
    expect(isTransientApiError(new ApiError(502, 'upstream_error', 'x'))).toBe(true)
    expect(isTransientApiError(new ApiError(504, 'upstream_timeout', 'x'))).toBe(true)
    expect(isTransientApiError(new ApiError(500, 'internal_error', 'x'))).toBe(true)
    expect(isTransientApiError(new ApiError(429, 'rate_limited', 'x'))).toBe(true)
  })

  it('rejects network drops — the connection must return before a retry helps', () => {
    expect(isTransientApiError(new ApiError(0, 'network_error', 'x'))).toBe(false)
  })

  it('rejects 4xx that would fail identically forever', () => {
    expect(isTransientApiError(new ApiError(429, 'daily_limit', 'x'))).toBe(false)
    expect(isTransientApiError(new ApiError(400, 'validation_error', 'x'))).toBe(false)
    expect(isTransientApiError(new ApiError(410, 'conversation_expired', 'x'))).toBe(false)
    expect(isTransientApiError(new ApiError(401, 'session_expired', 'x'))).toBe(false)
  })

  it('rejects anything that is not an ApiError', () => {
    expect(isTransientApiError(new Error('nope'))).toBe(false)
    expect(isTransientApiError(null)).toBe(false)
    expect(isTransientApiError(undefined)).toBe(false)
    expect(isTransientApiError('502')).toBe(false)
  })
})
