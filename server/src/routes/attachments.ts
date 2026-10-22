import { Router } from 'express'
import { z } from 'zod'
import { config } from '../config.js'
import { requireAuth } from '../middleware/auth.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { validateBody } from '../middleware/validate.js'
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js'
import { errors } from '../lib/errors.js'
import * as db from '../db/conversations.js'
import {
  storeAttachment,
  signAttachmentUrl,
  validateUpload,
  type AttachmentKind,
} from '../services/attachments.js'
import type { AssessmentState } from '../ai/schemas.js'

export const attachmentsRouter = Router()

/**
 * Upload attachment rate limit: generous but bounded (photos are heavy).
 * Separate bucket from chat messages so a photo upload never eats the
 * message quota.
 */
const uploadLimiter = rateLimit(20, config.rateLimit.windowMs)

const uploadSchema = z.object({
  conversationId: z.string().uuid(),
  /** 'photo' for a condition photo, 'report' for a test report. */
  kind: z.enum(['photo', 'report']),
  /** Original file name (sanitized server-side). */
  name: z.string().min(1).max(200),
  /** Base64 payload (no data: prefix). Size capped after decode. */
  data: z.string().min(16),
})

/**
 * POST /api/chat/attachment
 *
 * Upload a photo or test report for an in-progress assessment. The bytes go
 * to a private bucket (24h retention, deleted with the conversation); the AI
 * extracts a short observation that is stored in the conversation state and
 * fed back into the interview/report. Returns the metadata to send along
 * with the next message.
 */
attachmentsRouter.post(
  '/chat/attachment',
  requireAuth,
  uploadLimiter,
  validateBody(uploadSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id
      const { conversationId, kind, name, data } = req.body as z.infer<typeof uploadSchema>
      const supabase = getSupabaseAdmin()

      if (!config.supabase.configured) throw errors.upstream('The database')

      // Ownership + fixed expiry (server clock). Only in-progress assessments
      // accept new attachments.
      const conversation = await db.getOwnedUnexpiredConversation(supabase, userId, conversationId)
      if (conversation.current_stage === 'report_ready' || conversation.status === 'completed') {
        throw errors.validation('This assessment is already complete. Start a new one to upload more.')
      }

      const upload = validateUpload({ base64: data, kind: kind as AttachmentKind, name })
      const meta = await storeAttachment({ supabase, userId, conversationId, kind: kind as AttachmentKind, upload })

      // Persist into assessment_state.attachments (server-controlled; the
      // model never writes this field). Merge with any existing attachments.
      const state = (conversation.assessment_state ?? {}) as AssessmentState
      const existing = Array.isArray(state.attachments) ? state.attachments : []
      const next: AssessmentState = { ...state, attachments: [...existing, meta] }
      await db.updateConversationState(supabase, conversationId, userId, { assessment_state: next })

      res.json({ attachment: meta })
    } catch (e) {
      next(e)
    }
  },
)

const signSchema = z.object({ storagePath: z.string().min(1).max(500) })

/**
 * POST /api/chat/attachment/sign — short-lived signed URL to display an
 * attachment the caller owns (ownership re-verified against the state).
 */
attachmentsRouter.post(
  '/chat/attachment/sign',
  requireAuth,
  validateBody(signSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id
      const { storagePath } = req.body as z.infer<typeof signSchema>
      const supabase = getSupabaseAdmin()

      // Path must be exactly {userId}/{conversationId}/{file} for this user.
      const parts = storagePath.split('/')
      if (parts.length !== 3 || parts[0] !== userId) throw errors.notFound('attachment')
      const conversationId = parts[1]
      if (!/^[0-9a-f-]{36}$/i.test(conversationId)) throw errors.notFound('attachment')

      const conversation = await db.getOwnedUnexpiredConversation(supabase, userId, conversationId)
      const state = (conversation.assessment_state ?? {}) as AssessmentState
      const exists = Array.isArray(state.attachments) && state.attachments.some((a) => a.storagePath === storagePath)
      if (!exists) throw errors.notFound('attachment')

      const url = await signAttachmentUrl(supabase, storagePath)
      res.json({ url })
    } catch (e) {
      next(e)
    }
  },
)
