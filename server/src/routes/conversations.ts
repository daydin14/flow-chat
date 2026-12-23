import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireSyncedUser, type AuthedRequest } from '../middleware/auth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  HttpError,
  createGroup,
  findOrCreateDirect,
  getConversationDTO,
  listConversations,
  listMessages,
  markConversationRead,
} from '../services/chatService.js';
import type { Server as SocketServer } from 'socket.io';

/** The socket server is injected so REST-created conversations and read
 *  receipts can fan out live to other participants. */
export function conversationsRouter(io: SocketServer) {
  const router = Router();
  router.use(requireAuth, requireSyncedUser);

  router.get('/', async (req: AuthedRequest, res) => {
    res.json({ conversations: await listConversations(req.userId!) });
  });

  const createSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('direct'), otherUserId: z.string().min(1) }),
    z.object({
      type: z.literal('group'),
      name: z.string().trim().min(1).max(80),
      participantIds: z.array(z.string().min(1)).min(1).max(100),
    }),
  ]);

  router.post('/', validateBody(createSchema), async (req: AuthedRequest, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    const conversation =
      body.type === 'direct'
        ? await findOrCreateDirect(req.userId!, body.otherUserId)
        : await createGroup(req.userId!, body.name, body.participantIds);

    const dto = await getConversationDTO(String(conversation._id), req.userId!);
    // Let every participant's other devices/clients see the new conversation.
    for (const p of dto.participants) {
      io.to(`user:${p.id}`).emit('conversation:updated', dto);
    }
    res.status(201).json({ conversation: dto });
  });

  const messagesQuerySchema = z.object({
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  });

  router.get('/:id/messages', validateQuery(messagesQuerySchema), async (req: AuthedRequest, res) => {
    const { cursor, limit } = res.locals.query as z.infer<typeof messagesQuerySchema>;
    const result = await listMessages(String(req.params.id), req.userId!, cursor, limit);
    res.json(result);
  });

  const readSchema = z.object({ messageId: z.string().min(1).optional() });

  router.post('/:id/read', validateBody(readSchema), async (req: AuthedRequest, res) => {
    const { messageId } = req.body as z.infer<typeof readSchema>;
    const updated = await markConversationRead(String(req.params.id), req.userId!, messageId);
    for (const message of updated) {
      io.to(`conv:${String(req.params.id)}`).emit('message:updated', message);
    }
    res.json({ updated: updated.length });
  });

  return router;
}

export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}
