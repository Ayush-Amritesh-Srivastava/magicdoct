import { createApp } from './app.js';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { isSupabaseConfigured } from './lib/supabaseAdmin.js';

const app = createApp();

app.listen(config.port, () => {
  logger.info('server_started', {
    port: config.port,
    supabaseConfigured: isSupabaseConfigured(),
    groqConfigured: config.groq.configured,
    groqModel: config.groq.model,
    env: config.nodeEnv,
  });
  if (!isSupabaseConfigured()) {
    logger.warn('supabase_not_configured', {
      hint: 'Copy .env.example to .env and fill in Supabase values (see README).',
    });
  }
  if (!config.groq.configured) {
    logger.warn('groq_not_configured', {
      hint: 'Copy .env.example to .env and set GROQ_API_KEY (see README).',
    });
  }
});
