import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { GifDTO } from '../types';

interface GifPickerProps {
  onPick: (gif: GifDTO) => void;
}

/**
 * Tenor GIF picker (server-proxied). If TENOR_API_KEY is unset on the
 * server, this renders an explanatory note instead of breaking; the
 * composer also hides the button once it learns GIFs are unconfigured.
 */
export function GifPicker({ onPick }: GifPickerProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GifDTO[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const data = query.trim()
          ? await api.searchGifs(query.trim())
          : await api.featuredGifs();
        if (cancelled) return;
        setConfigured(data.configured);
        setResults(data.results);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'GIF search failed');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, query ? 350 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="w-80 max-w-[calc(100vw-2rem)] rounded-[1.5rem] bg-base-100/95 p-3 shadow-2xl ring-1 ring-base-300/60 backdrop-blur">
      {configured === false ? (
        <p className="p-3 text-sm opacity-70">
          GIFs aren't configured on the server yet (TENOR_API_KEY unset). Everything else works
          as normal.
        </p>
      ) : (
        <>
          <input
            className="input input-sm mb-2.5 w-full !rounded-full px-4"
            placeholder="Search Tenor GIFs…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
          {loading && (
            <div className="flex justify-center py-6">
              <span className="loading loading-spinner loading-md" />
            </div>
          )}
          {error && <p className="p-2 text-sm text-error">{error}</p>}
          {!loading && !error && results.length === 0 && (
            <p className="p-3 text-sm opacity-70">No GIFs found.</p>
          )}
          <div className="grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto">
            {results.map((gif) => (
              <button
                key={gif.id}
                className="overflow-hidden rounded-2xl transition hover:scale-[1.02] hover:opacity-90"
                title={gif.title}
                onClick={() => onPick(gif)}
              >
                <img src={gif.previewUrl} alt={gif.title} className="h-24 w-full object-cover" loading="lazy" />
              </button>
            ))}
          </div>
          <p className="pt-1 text-right text-[10px] opacity-50">via Tenor</p>
        </>
      )}
    </div>
  );
}
