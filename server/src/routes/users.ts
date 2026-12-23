import { Router } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import { User } from '../models/User.js';
import { requireAuth, requireSyncedUser, type AuthedRequest } from '../middleware/auth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { toUserDTO } from '../services/serializers.js';

export const usersRouter = Router();
usersRouter.use(requireAuth, requireSyncedUser);

const searchSchema = z.object({ q: z.string().trim().min(1).max(80) });

usersRouter.get('/search', validateQuery(searchSchema), async (req: AuthedRequest, res) => {
  const { q } = res.locals.query as z.infer<typeof searchSchema>;
  const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const users = await User.find({
    _id: { $ne: new Types.ObjectId(req.userId) },
    $or: [{ displayName: pattern }, { email: pattern }],
  })
    .limit(20)
    .lean();
  res.json({ users: users.map(toUserDTO) });
});

usersRouter.get('/me', async (req: AuthedRequest, res) => {
  const user = await User.findById(req.userId).lean();
  if (!user) {
    res.status(404).json({ error: 'Profile not found' });
    return;
  }
  res.json({ user: toUserDTO(user) });
});

const patchMeSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  about: z.string().trim().max(200).nullable().optional(),
  avatarUrl: z.string().url().nullable().optional(),
});

usersRouter.patch('/me', validateBody(patchMeSchema), async (req: AuthedRequest, res) => {
  const user = await User.findByIdAndUpdate(req.userId, { $set: req.body }, { new: true }).lean();
  if (!user) {
    res.status(404).json({ error: 'Profile not found' });
    return;
  }
  res.json({ user: toUserDTO(user) });
});
