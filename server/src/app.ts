import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { logger } from './lib/logger.js';
import { isAppError, type ErrorBody } from './lib/errors.js';
import { healthRouter } from './routes/health.js';
import { accountRouter } from './routes/account.js';
import { conversationsRouter } from './routes/conversations.js';
import { chatRouter } from './routes/chat.js';
import { attachmentsRouter } from './routes/attachments.js';
import { reportRouter } from './routes/report.js';
import { cleanupRouter } from './routes/cleanup.js';
import { appointmentsRouter } from './routes/appointments.js';
import { doctorsRouter } from './routes/doctors.js';

/**
 * Express app factory (dependency-injected where needed for tests).
 *
 * Security conventions applied here for every request:
 *  - JSON bodies are size-limited (oversized payloads rejected).
 *  - Responses carrying health data are never cached (`Cache-Control: no-store`).
 *  - Errors are returned as { error: { code, message } } with no stack traces.
 */
export function createApp() {
  const app = express();

  app.disable('x-powered-by');

  const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((o) => o.trim());

  app.use(cors({ origin: allowedOrigins }));
  // Attachment uploads (photos / test reports, base64) need a larger body
  // cap than the default 64kb used for every other JSON endpoint. This must
  // be registered BEFORE the general 64kb parser below.
  app.use('/api/chat/attachment', express.json({ limit: '5mb' }));
  app.use(express.json({ limit: '64kb' }));

  // Health data must never be cached by browsers or intermediaries.
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', healthRouter);
  app.use('/api', accountRouter);
  app.use('/api', conversationsRouter);
  app.use('/api', chatRouter);
  app.use('/api', attachmentsRouter);
  app.use('/api', reportRouter);
  app.use('/api', appointmentsRouter);
  app.use('/api', doctorsRouter);
  app.use('/api', cleanupRouter);

  // Unknown API endpoints → structured 404.
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      error: { code: 'not_found', message: 'Unknown API endpoint.' },
    } satisfies ErrorBody);
  });

  // Central error handler — safe messages only, details logged server-side.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (isAppError(err)) {
      if (err.status >= 500) {
        logger.error('app_error', { code: err.code, status: err.status, ...err.meta });
      } else {
        logger.warn('client_error', { code: err.code, status: err.status });
      }
      res.status(err.status).json({
        error: { code: err.code, message: err.publicMessage },
      } satisfies ErrorBody);
      return;
    }

    // Malformed JSON body from express.json()
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        error: { code: 'validation_error', message: 'The request body was not valid JSON.' },
      } satisfies ErrorBody);
      return;
    }

    logger.error('unhandled_error', { err: err instanceof Error ? err : new Error(String(err)) });
    res.status(500).json({
      error: { code: 'internal_error', message: 'Something went wrong on our side. Please try again.' },
    } satisfies ErrorBody);
  });

  return app;
}
