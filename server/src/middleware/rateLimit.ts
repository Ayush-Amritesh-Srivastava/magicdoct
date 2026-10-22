import type { Request, Response, NextFunction } from 'express';
import { config } from '../config.js';
import { errors } from '../lib/errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

// Periodically drop expired buckets so memory stays bounded.
const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, b] of buckets) {
    if (b.resetAt <= now) buckets.delete(key);
  }
}, Math.max(config.rateLimit.windowMs, 30_000));
sweeper.unref?.();

/**
 * Fixed-window rate limiter keyed by authenticated user id
 * (falls back to client IP for unauthenticated endpoints).
 *
 * Note: in-memory → per-process. Sufficient for local single-instance use.
 * A hosted multi-instance deployment would need a shared store
 * (e.g. Redis or a Postgres table). Documented in README limitations.
 */
export function rateLimit(max: number = config.rateLimit.maxMessages, windowMs: number = config.rateLimit.windowMs) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const key = req.user?.id ?? req.ip ?? 'unknown';
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfterSec = Math.ceil((bucket.resetAt - now) / 1000);
      _res.setHeader('Retry-After', String(retryAfterSec));
      return next(errors.rateLimited());
    }
    next();
  };
}

/** Test hook. */
export function resetRateLimits(): void {
  buckets.clear();
}
