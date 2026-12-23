import { Router } from 'express';
import { requireAuth, requireSyncedUser, type AuthedRequest } from '../middleware/auth.js';
import { listStarredMessages } from '../services/chatService.js';

export const messagesRouter = Router();
messagesRouter.use(requireAuth, requireSyncedUser);

/** The viewer's starred messages (private — only ever their own). */
messagesRouter.get('/starred', async (req: AuthedRequest, res) => {
  res.json({ messages: await listStarredMessages(req.userId!) });
});
