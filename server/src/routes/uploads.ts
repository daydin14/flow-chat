import { Router } from 'express';
import { z } from 'zod';
import { v2 as cloudinary } from 'cloudinary';
import { config, cloudinaryConfigured } from '../config.js';
import { requireAuth, requireSyncedUser, type AuthedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export const uploadsRouter = Router();
uploadsRouter.use(requireAuth, requireSyncedUser);

if (cloudinaryConfigured) {
  cloudinary.config({
    cloud_name: config.CLOUDINARY_CLOUD_NAME,
    api_key: config.CLOUDINARY_API_KEY,
    api_secret: config.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

/**
 * Returns signed upload parameters so the client can upload directly to
 * Cloudinary. The API secret never leaves the server, and uploads are
 * namespaced per user.
 */
const signSchema = z.object({
  // Cloudinary stores audio under the "video" resource type.
  resourceType: z.enum(['image', 'video']).default('image'),
});

uploadsRouter.post('/sign', validateBody(signSchema), (req: AuthedRequest, res) => {
  if (!cloudinaryConfigured) {
    // Cloudinary is optional: media features report this clearly instead of
    // failing obscurely, and everything else in the app keeps working.
    res.status(503).json({
      error: 'Media uploads are not configured on the server yet (Cloudinary env vars unset)',
    });
    return;
  }
  const { resourceType } = req.body as z.infer<typeof signSchema>;
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `daves-flow-chat/${req.userId}`;
  const signature = cloudinary.utils.api_sign_request(
    { timestamp, folder },
    config.CLOUDINARY_API_SECRET!,
  );
  res.json({
    cloudName: config.CLOUDINARY_CLOUD_NAME,
    apiKey: config.CLOUDINARY_API_KEY,
    timestamp,
    folder,
    signature,
    resourceType,
  });
});
