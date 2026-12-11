'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Artist } from '@/lib/types';

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'results'; artists: Artist[] }
  | { kind: 'error'; message: string };

const DEBOUNCE_MS = 300;

export function ArtistSearch() {
  const [query, setQuery] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setState({ kind: 'idle' });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setState({ kind: 'loading' });
      try {
        const res = await fetch(`/api/artists/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        const json = (await res.json()) as { artists?: Artist[]; error?: { message: string } };
        if (!res.ok) throw new Error(json.error?.message ?? `Search failed (${res.status})`);
        setState({ kind: 'results', artists: json.artists ?? [] });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') setState({ kind: 'error', message: (err as Error).message });
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <div className="search">
      <label htmlFor="artist-search" className="visually-hidden">
        Search for an artist
      </label>
      <input
        id="artist-search"
        type="search"
        placeholder="Search a touring artist…"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div aria-live="polite">
        {state.kind === 'loading' && <p className="muted">Searching…</p>}
        {state.kind === 'error' && <p className="error">{state.message}</p>}
        {state.kind === 'results' && state.artists.length === 0 && <p className="muted">No artists found.</p>}
        {state.kind === 'results' && state.artists.length > 0 && (
          <ul className="results">
            {state.artists.map((a) => (
              <li key={a.mbid}>
                <Link href={`/artist/${encodeURIComponent(a.mbid)}?name=${encodeURIComponent(a.name)}`}>
                  <strong>{a.name}</strong>
                  {a.disambiguation && <span className="muted"> — {a.disambiguation}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
