import { Router } from 'express';
import { config } from '../config.js';
import { isSupabaseConfigured } from '../lib/supabaseAdmin.js';

export const healthRouter = Router();

/**
 * GET /api/health — public liveness/config probe.
 * Returns only configuration *presence*, never values or secrets.
 */
healthRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    time: new Date().toISOString(),
    supabaseConfigured: isSupabaseConfigured(),
    groqConfigured: config.groq.configured,
    groqModel: config.groq.configured ? config.groq.model : null,
    retentionHours: config.retentionHours,
  });
});
