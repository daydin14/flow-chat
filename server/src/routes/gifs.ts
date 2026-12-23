import { Router } from 'express';
import { z } from 'zod';
import { config, tenorConfigured } from '../config.js';
import { requireAuth, requireSyncedUser } from '../middleware/auth.js';
import { validateQuery } from '../middleware/validate.js';
import type { GifDTO } from '../types.js';

/**
 * Tenor GIF search, proxied server-side so TENOR_API_KEY never ships to the
 * client. When the key is unset, endpoints return { configured: false }
 * and the client hides the GIF button — no crash, no error state.
 */
export const gifsRouter = Router();
gifsRouter.use(requireAuth, requireSyncedUser);

interface TenorMedia {
  url: string;
  dims: [number, number];
}
interface TenorResult {
  id: string;
  title?: string;
  content_description?: string;
  media_formats?: Record<string, TenorMedia | undefined>;
}

async function tenorFetch(path: string, params: Record<string, string>): Promise<GifDTO[]> {
  const url = new URL(`https://tenor.googleapis.com/v2/${path}`);
  url.searchParams.set('key', config.TENOR_API_KEY!);
  url.searchParams.set('client_key', 'daves-flow-chat');
  url.searchParams.set('limit', '24');
  url.searchParams.set('media_filter', 'gif,tinygif');
  url.searchParams.set('contentfilter', 'medium');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`Tenor returned ${res.status}`);
  const data = (await res.json()) as { results?: TenorResult[] };
  return (data.results ?? []).flatMap((r) => {
    const full = r.media_formats?.gif;
    const preview = r.media_formats?.tinygif ?? full;
    if (!full || !preview) return [];
    return [
      {
        id: r.id,
        title: r.title || r.content_description || 'GIF',
        url: full.url,
        previewUrl: preview.url,
        width: full.dims[0],
        height: full.dims[1],
      },
    ];
  });
}

const searchSchema = z.object({ q: z.string().trim().min(1).max(100) });

gifsRouter.get('/search', validateQuery(searchSchema), async (_req, res) => {
  if (!tenorConfigured) {
    res.json({ configured: false, results: [] });
    return;
  }
  const { q } = res.locals.query as z.infer<typeof searchSchema>;
  try {
    res.json({ configured: true, results: await tenorFetch('search', { q }) });
  } catch {
    res.status(502).json({ error: 'GIF search is unavailable right now' });
  }
});

gifsRouter.get('/featured', async (_req, res) => {
  if (!tenorConfigured) {
    res.json({ configured: false, results: [] });
    return;
  }
  try {
    res.json({ configured: true, results: await tenorFetch('featured', {}) });
  } catch {
    res.status(502).json({ error: 'GIF search is unavailable right now' });
  }
});
