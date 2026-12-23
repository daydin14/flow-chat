import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';

const URL_RE = /https?:\/\/[^\s<>"')\]]+/i;

export function firstUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = URL_RE.exec(text);
  return match ? match[0].replace(/[.,;:!?]+$/, '') : null;
}

/** Open Graph preview card; renders nothing while loading or on failure. */
export function LinkPreviewCard({ url, isMine }: { url: string; isMine?: boolean }) {
  const query = useQuery({
    queryKey: ['link-preview', url],
    queryFn: () => api.linkPreview(url),
    staleTime: 60 * 60 * 1000,
    retry: false,
  });

  const preview = query.data?.preview;
  if (!preview || (!preview.title && !preview.description && !preview.imageUrl)) return null;

  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`mt-1.5 block max-w-sm overflow-hidden rounded-2xl no-underline ring-1 transition hover:brightness-[1.03] ${
        isMine ? 'bg-white/15 ring-white/25' : 'bg-base-content/5 ring-base-content/8'
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      {preview.imageUrl && (
        <img src={preview.imageUrl} alt="" className="max-h-40 w-full object-cover" loading="lazy" />
      )}
      <div className="px-3 py-2">
        {preview.siteName && (
          <div className="text-[11px] font-semibold uppercase tracking-wide opacity-60">
            {preview.siteName}
          </div>
        )}
        {preview.title && <div className="line-clamp-2 text-sm font-semibold">{preview.title}</div>}
        {preview.description && (
          <div className="line-clamp-2 text-xs opacity-75">{preview.description}</div>
        )}
      </div>
    </a>
  );
}
