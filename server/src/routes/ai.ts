import { Router, type NextFunction, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth, requireSyncedUser, type AuthedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  AiNotConfiguredError,
  AiUpstreamError,
  FlowRestingError,
  isAiConfigured,
} from '../services/ai.js';
import { HttpError } from '../services/chatService.js';
import {
  askFlow,
  extractActionItems,
  smartReplies,
  summarizeConversation,
  translateMessage,
} from '../services/flow.js';

/**
 * Flow AI endpoints (Phase 3). Every endpoint is an explicit user action —
 * message content is sent to the AI only when the user taps a Flow button
 * (or @mentions Flow; see the socket handler). The Gemini key never leaves
 * the server.
 *
 * Not-configured (GEMINI_API_KEY unset) → 503 with a clear message, and
 * GET /status reports configured:false so the client hides Flow UI.
 * Free-tier throttling → 429 "Flow is resting".
 */
export const aiRouter = Router();
aiRouter.use(requireAuth, requireSyncedUser);

// Stricter than normal writes: AI calls cost free-tier quota. Keyed per
// user (auth middleware has already resolved req.userId at this point).
const aiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthedRequest).userId ?? req.ip ?? 'unknown',
  message: { error: 'Flow is resting — too many AI requests. Try again in a minute.' },
});

aiRouter.get('/status', (_req, res) => {
  res.json({ configured: isAiConfigured() });
});

function handleAiError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof AiNotConfiguredError) {
    res.status(503).json({ error: err.message, code: 'ai_not_configured' });
  } else if (err instanceof FlowRestingError) {
    res.status(429).json({ error: err.message, code: 'flow_resting' });
  } else if (err instanceof AiUpstreamError) {
    res.status(502).json({ error: err.message, code: 'ai_upstream' });
  } else if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
  } else {
    next(err);
  }
}

const summarizeSchema = z.object({
  conversationId: z.string().min(1),
  sinceMessageId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

aiRouter.post(
  '/summarize',
  aiLimiter,
  validateBody(summarizeSchema),
  async (req: AuthedRequest, res, next) => {
    try {
      const { conversationId, sinceMessageId, limit } = req.body as z.infer<
        typeof summarizeSchema
      >;
      res.json(await summarizeConversation(conversationId, req.userId!, { sinceMessageId, limit }));
    } catch (err) {
      handleAiError(err, res, next);
    }
  },
);

const conversationSchema = z.object({ conversationId: z.string().min(1) });

aiRouter.post(
  '/smart-replies',
  aiLimiter,
  validateBody(conversationSchema),
  async (req: AuthedRequest, res, next) => {
    try {
      const { conversationId } = req.body as z.infer<typeof conversationSchema>;
      res.json(await smartReplies(conversationId, req.userId!));
    } catch (err) {
      handleAiError(err, res, next);
    }
  },
);

const translateSchema = z.object({
  messageId: z.string().min(1),
  targetLanguage: z.string().trim().min(1).max(40).optional(),
});

aiRouter.post(
  '/translate',
  aiLimiter,
  validateBody(translateSchema),
  async (req: AuthedRequest, res, next) => {
    try {
      const { messageId, targetLanguage } = req.body as z.infer<typeof translateSchema>;
      res.json(await translateMessage(messageId, req.userId!, targetLanguage));
    } catch (err) {
      handleAiError(err, res, next);
    }
  },
);

aiRouter.post(
  '/action-items',
  aiLimiter,
  validateBody(conversationSchema),
  async (req: AuthedRequest, res, next) => {
    try {
      const { conversationId } = req.body as z.infer<typeof conversationSchema>;
      res.json(await extractActionItems(conversationId, req.userId!));
    } catch (err) {
      handleAiError(err, res, next);
    }
  },
);

const askSchema = z.object({
  conversationId: z.string().min(1),
  question: z.string().trim().min(1).max(1000),
});

aiRouter.post('/ask', aiLimiter, validateBody(askSchema), async (req: AuthedRequest, res, next) => {
  try {
    const { conversationId, question } = req.body as z.infer<typeof askSchema>;
    res.json(await askFlow(conversationId, req.userId!, question));
  } catch (err) {
    handleAiError(err, res, next);
  }
});
