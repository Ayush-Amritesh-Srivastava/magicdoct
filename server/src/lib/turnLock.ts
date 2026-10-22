/**
 * Per-conversation AI-turn lock (in-process).
 *
 * The chat route must run at most one AI turn per conversation at a time:
 * a client retry arriving while the original turn is still in flight would
 * otherwise see "no reply yet" and start a SECOND turn, producing two
 * assistant replies (two questions) for one user message.
 *
 * This serializes turns inside a single server process. Two different
 * instances could still race (serverless multi-instance), but the client
 * sends sequentially with an idempotency key, so cross-instance overlap is
 * vanishingly rare; the DB unique constraint on client_message_id covers
 * duplicate user rows regardless.
 */

/** key → tail of the last queued turn (never rejects). */
const queues = new Map<string, Promise<void>>()

/**
 * Run `fn` after any turn already queued for `key` finishes. Failures of the
 * queued turn propagate to the returned promise but never block later turns.
 */
export function withTurnLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve()
  const run = prev.then(fn)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  queues.set(key, tail)
  void tail.then(() => {
    // Drop the entry once no newer turn chained onto ours (keeps the map small).
    if (queues.get(key) === tail) queues.delete(key)
  })
  return run
}

/** Test hook: number of conversations with queued turns. */
export function turnLockSize(): number {
  return queues.size
}
