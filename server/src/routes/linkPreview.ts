import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireSyncedUser } from '../middleware/auth.js';
import { validateQuery } from '../middleware/validate.js';
import { LinkPreviewError, getLinkPreview } from '../services/linkPreview.js';

export const linkPreviewRouter = Router();
linkPreviewRouter.use(requireAuth, requireSyncedUser);

const querySchema = z.object({ url: z.string().min(1).max(2048) });

/** Open Graph preview for a URL in a message. SSRF protections live in
 *  services/linkPreview.ts. Failures return 422 with a friendly error; the
 *  client simply renders no card. */
linkPreviewRouter.get('/', validateQuery(querySchema), async (_req, res) => {
  const { url } = res.locals.query as z.infer<typeof querySchema>;
  try {
    res.json({ preview: await getLinkPreview(url) });
  } catch (err) {
    if (err instanceof LinkPreviewError) {
      res.status(422).json({ error: err.message });
      return;
    }
    throw err;
  }
});
