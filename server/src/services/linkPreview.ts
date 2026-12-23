import { lookup } from 'node:dns/promises';
import { extractOgTags, isPrivateIp, validatePreviewUrl } from './logic.js';
import type { LinkPreviewDTO } from '../types.js';

/**
 * Server-side Open Graph fetcher with SSRF protections:
 * - http/https only, no credentials, no localhost/.local/private-IP hosts
 *   (validatePreviewUrl)
 * - hostname resolved via DNS and every answer checked against private
 *   ranges before connecting (blocks DNS names pointing inside)
 * - redirects followed manually (max 3), each hop re-validated
 * - 5s timeout, 512 KB body cap, HTML content types only
 * - results cached in memory for 1 hour (single Railway instance)
 *
 * Known residual risk: DNS rebinding between lookup and connect (TOCTOU).
 * Acceptable for a demo-scale app; noted here deliberately.
 */

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const CACHE_TTL_MS = 60 * 60 * 1000;

const cache = new Map<string, { at: number; preview: LinkPreviewDTO }>();

export class LinkPreviewError extends Error {}

async function assertPublicHost(hostname: string): Promise<void> {
  // IP literals were already checked in validatePreviewUrl.
  if (/^[\d.]+$/.test(hostname) || hostname.includes(':')) return;
  let addresses: { address: string }[];
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    throw new LinkPreviewError('Could not resolve that host');
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
    throw new LinkPreviewError('This host cannot be previewed');
  }
}

async function fetchHtml(startUrl: URL): Promise<{ html: string; finalUrl: string }> {
  let url = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url.hostname);
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'User-Agent': 'DavesFlowChat-LinkPreview/1.0',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
    } catch {
      throw new LinkPreviewError('Could not fetch that link');
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) {
        throw new LinkPreviewError('Too many redirects');
      }
      // Re-validate every redirect target from scratch.
      try {
        url = validatePreviewUrl(new URL(location, url).toString());
      } catch (err) {
        throw new LinkPreviewError(err instanceof Error ? err.message : 'Invalid redirect');
      }
      continue;
    }
    if (!res.ok) throw new LinkPreviewError(`Link returned ${res.status}`);

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      throw new LinkPreviewError('That link is not a web page');
    }

    // Stream with a hard size cap; previews only need the <head>.
    const reader = res.body?.getReader();
    if (!reader) throw new LinkPreviewError('Empty response');
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
    const html = Buffer.concat(chunks).toString('utf-8');
    return { html, finalUrl: url.toString() };
  }
  throw new LinkPreviewError('Too many redirects');
}

export async function getLinkPreview(rawUrl: string): Promise<LinkPreviewDTO> {
  let url: URL;
  try {
    url = validatePreviewUrl(rawUrl);
  } catch (err) {
    throw new LinkPreviewError(err instanceof Error ? err.message : 'Invalid URL');
  }

  const cached = cache.get(url.toString());
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.preview;

  const { html, finalUrl } = await fetchHtml(url);
  const og = extractOgTags(html, finalUrl);
  const preview: LinkPreviewDTO = { url: finalUrl, ...og };
  cache.set(url.toString(), { at: Date.now(), preview });
  return preview;
}
