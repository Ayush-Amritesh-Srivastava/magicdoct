import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { errors } from '../src/lib/errors.js'

const { completeMock } = vi.hoisted(() => ({ completeMock: vi.fn() }))

vi.mock('../src/ai/groq.js', () => ({
  complete: completeMock,
  isGroqConfigured: () => true,
}))

import { runChatTurn } from '../src/ai/turn.js'

const VALID_TURN = JSON.stringify({
  reply: 'When did the headache start?',
  state: {},
  stage: 'interview',
  safety: { urgent: false, reason: null },
})

describe('runChatTurn (one automatic retry for transient AI failures)', () => {
  beforeEach(() => {
    completeMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the parsed turn on the first attempt with a raised token budget', async () => {
    completeMock.mockResolvedValue(VALID_TURN)
    const turn = await runChatTurn([{ role: 'user', content: 'hi' }])
    expect(turn.reply).toBe('When did the headache start?')
    expect(completeMock).toHaveBeenCalledTimes(1)
    // The interview state JSON needs headroom beyond the default 1024 budget.
    expect(completeMock.mock.calls[0][1]).toMatchObject({ temperature: 0.4, maxTokens: 2048 })
  })

  it('retries once when the model emits malformed output, then succeeds', async () => {
    completeMock
      .mockResolvedValueOnce('sorry, no json here at all')
      .mockResolvedValueOnce(VALID_TURN)
    const turn = await runChatTurn([{ role: 'user', content: 'hi' }])
    expect(turn.reply).toContain('headache')
    expect(completeMock).toHaveBeenCalledTimes(2)
    // The second sample uses a slightly different temperature.
    expect(completeMock.mock.calls[1][1]).toMatchObject({ temperature: 0.3 })
  })

  it('retries a transient upstream error', async () => {
    completeMock
      .mockRejectedValueOnce(errors.upstream('The AI service'))
      .mockResolvedValueOnce(VALID_TURN)
    const turn = await runChatTurn([{ role: 'user', content: 'hi' }])
    expect(turn.stage).toBe('interview')
    expect(completeMock).toHaveBeenCalledTimes(2)
  })

  it('waits out a rate limit before the second attempt (fake timers)', async () => {
    vi.useFakeTimers()
    completeMock
      .mockRejectedValueOnce(errors.rateLimited())
      .mockResolvedValueOnce(VALID_TURN)

    const pending = runChatTurn([{ role: 'user', content: 'hi' }])
    // Not resolved until the 2.5s backoff elapses…
    await vi.advanceTimersByTimeAsync(800)
    expect(completeMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1800)
    const turn = await pending
    expect(turn.reply).toContain('headache')
    expect(completeMock).toHaveBeenCalledTimes(2)
  })

  it('does NOT retry a non-transient failure (bad config / missing key)', async () => {
    completeMock.mockRejectedValue(errors.aiUnavailable())
    await expect(runChatTurn([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({
      code: 'ai_unavailable',
    })
    expect(completeMock).toHaveBeenCalledTimes(1)
  })

  it('does NOT retry unexpected non-AppError exceptions', async () => {
    completeMock.mockRejectedValue(new TypeError('boom'))
    await expect(runChatTurn([{ role: 'user', content: 'hi' }])).rejects.toThrow('boom')
    expect(completeMock).toHaveBeenCalledTimes(1)
  })

  it('throws the last transient failure when both attempts fail', async () => {
    completeMock.mockRejectedValue(errors.upstream('The AI service'))
    await expect(runChatTurn([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({
      status: 502,
      code: 'upstream_error',
    })
    expect(completeMock).toHaveBeenCalledTimes(2)
  })

  it('gives up after one retry when every sample is malformed', async () => {
    completeMock.mockResolvedValue('{"reply": ""}') // fails schema validation
    await expect(runChatTurn([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({
      code: 'upstream_error',
    })
    expect(completeMock).toHaveBeenCalledTimes(2)
  })

  it('never retries a caller abort', async () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    completeMock.mockRejectedValue(abort)
    await expect(runChatTurn([{ role: 'user', content: 'hi' }])).rejects.toThrow('aborted')
    expect(completeMock).toHaveBeenCalledTimes(1)
  })
})
