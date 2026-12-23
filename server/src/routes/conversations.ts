import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireSyncedUser, type AuthedRequest } from '../middleware/auth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  HttpError,
  addGroupMembers,
  createGroup,
  findOrCreateDirect,
  getConversationDTO,
  listConversations,
  listMessages,
  listPinnedMessages,
  markConversationRead,
  removeGroupMember,
  searchMessages,
  updateGroup,
  type GroupChangeResult,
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
    // Let every participant's other devices/clients see the new conversation,
    // and join their live sockets to the room so the first messages arrive
    // live even if they connected before the conversation existed.
    for (const p of dto.participants) {
      io.to(`user:${p.id}`).emit('conversation:updated', dto);
      io.in(`user:${p.id}`).socketsJoin(`conv:${dto.id}`);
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

  /* ---------------- Phase 2 ---------------- */

  const searchQuerySchema = z.object({
    q: z.string().trim().min(1).max(200),
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  });

  router.get(
    '/:id/messages/search',
    validateQuery(searchQuerySchema),
    async (req: AuthedRequest, res) => {
      const { q, cursor, limit } = res.locals.query as z.infer<typeof searchQuerySchema>;
      res.json(await searchMessages(String(req.params.id), req.userId!, q, cursor, limit));
    },
  );

  router.get('/:id/pinned', async (req: AuthedRequest, res) => {
    res.json({ messages: await listPinnedMessages(String(req.params.id), req.userId!) });
  });

  /** Fans a group change out: system message to the room, per-user
   *  conversation DTOs to everyone who should still see it, and a removal
   *  notice (plus room eviction) for anyone who left/was removed. */
  async function broadcastGroupChange(
    conversationId: string,
    result: GroupChangeResult,
  ): Promise<void> {
    io.to(`conv:${conversationId}`).emit('message:new', result.systemMessage);
    await Promise.all(
      result.notifyUserIds.map(async (pid) => {
        io.to(`user:${pid}`).emit(
          'conversation:updated',
          await getConversationDTO(conversationId, pid),
        );
        // Newly added members need to join the room on their live sockets.
        io.in(`user:${pid}`).socketsJoin(`conv:${conversationId}`);
      }),
    );
    if (result.removedUserId) {
      io.to(`user:${result.removedUserId}`).emit('conversation:removed', { conversationId });
      io.in(`user:${result.removedUserId}`).socketsLeave(`conv:${conversationId}`);
    }
  }

  const updateGroupSchema = z.object({
    name: z.string().trim().min(1).max(80).optional(),
    avatarUrl: z.string().url().nullable().optional(),
  });

  router.patch('/:id', validateBody(updateGroupSchema), async (req: AuthedRequest, res) => {
    const conversationId = String(req.params.id);
    const result = await updateGroup(conversationId, req.userId!, req.body);
    await broadcastGroupChange(conversationId, result);
    res.json({ conversation: result.conversation });
  });

  const addMembersSchema = z.object({
    participantIds: z.array(z.string().min(1)).min(1).max(100),
  });

  router.post(
    '/:id/members',
    validateBody(addMembersSchema),
    async (req: AuthedRequest, res) => {
      const conversationId = String(req.params.id);
      const { participantIds } = req.body as z.infer<typeof addMembersSchema>;
      const result = await addGroupMembers(conversationId, req.userId!, participantIds);
      await broadcastGroupChange(conversationId, result);
      res.json({ conversation: result.conversation });
    },
  );

  router.delete('/:id/members/:userId', async (req: AuthedRequest, res) => {
    const conversationId = String(req.params.id);
    const result = await removeGroupMember(
      conversationId,
      req.userId!,
      String(req.params.userId),
    );
    await broadcastGroupChange(conversationId, result);
    res.json({ conversation: result.conversation });
  });

  router.post('/:id/leave', async (req: AuthedRequest, res) => {
    const conversationId = String(req.params.id);
    const result = await removeGroupMember(conversationId, req.userId!, req.userId!);
    await broadcastGroupChange(conversationId, result);
    res.json({ ok: true });
  });

  return router;
}

export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}
