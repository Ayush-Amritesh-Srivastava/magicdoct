import { describe, it, expect, vi } from 'vitest'
import { withTurnLock, turnLockSize } from '../src/lib/turnLock.js'

const tick = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

describe('withTurnLock (one AI turn at a time per conversation)', () => {
  it('runs turns for the same key strictly one after another', async () => {
    const events: string[] = []
    const slow = async () => {
      events.push('a:start')
      await tick(30)
      events.push('a:end')
      return 'a'
    }
    const fast = async () => {
      events.push('b:start')
      await tick(5)
      events.push('b:end')
      return 'b'
    }

    const [a, b] = await Promise.all([withTurnLock('c1', slow), withTurnLock('c1', fast)])
    expect(a).toBe('a')
    expect(b).toBe('b')
    // b may only start after a finished — otherwise both would reply.
    expect(events).toEqual(['a:start', 'a:end', 'b:start', 'b:end'])
  })

  it('lets different keys run concurrently', async () => {
    const events: string[] = []
    const turn = (label: string) => async () => {
      events.push(`${label}:start`)
      await tick(20)
      events.push(`${label}:end`)
      return label
    }
    await Promise.all([withTurnLock('x', turn('x')), withTurnLock('y', turn('y'))])
    // Overlapping starts prove there is no global serialization.
    expect(events).toEqual(['x:start', 'y:start', 'x:end', 'y:end'])
  })

  it('propagates a failing turn to its caller but never blocks the next one', async () => {
    const boom = vi.fn().mockRejectedValue(new Error('AI down'))
    const ok = vi.fn().mockResolvedValue('recovered')

    await expect(withTurnLock('c2', boom)).rejects.toThrow('AI down')
    // The rejection must not leak into the queue tail.
    await expect(withTurnLock('c2', ok)).resolves.toBe('recovered')
    expect(ok).toHaveBeenCalledTimes(1)
  })

  it('chains queued turns created while an earlier one is still running', async () => {
    const order: number[] = []
    const turn = (n: number) => async () => {
      order.push(n)
      await tick(10)
      return n
    }
    // Fire the second before the first has settled.
    const p1 = withTurnLock('c3', turn(1))
    const p2 = withTurnLock('c3', turn(2))
    const p3 = withTurnLock('c3', turn(3))
    await Promise.all([p1, p2, p3])
    expect(order).toEqual([1, 2, 3])
  })

  it('cleans up queue entries once a conversation is idle', async () => {
    await withTurnLock('cleanup-key', async () => 'done')
    // The tail settles on a microtask after the caller's promise.
    await Promise.resolve()
    await Promise.resolve()
    expect(turnLockSize()).toBe(0)
  })
})
