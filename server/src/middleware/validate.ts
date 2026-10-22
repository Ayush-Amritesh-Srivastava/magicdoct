import type { Request, Response, NextFunction } from 'express';
import type { ZodType } from 'zod';
import { errors } from '../lib/errors.js';

/**
 * Validates req.body against a Zod schema before any handler runs.
 * Invalid payloads are rejected with a safe, generic message
 * (no schema internals leaked to the client).
 */
export function validateBody<T>(schema: ZodType<T>) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const first = result.error.issues[0];
      const detail = first
        ? `Invalid value for "${String(first.path.join('.') || 'body')}": ${first.message}`
        : undefined;
      return next(errors.validation(detail));
    }
    req.body = result.data;
    next();
  };
}
