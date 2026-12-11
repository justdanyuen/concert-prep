'use client';

import { useEffect, useState } from 'react';
import type { ExportResponse, GenerateResponse, PreviewItem } from '@/lib/api/schemas';
import { MAX_TRACKS, MIN_TRACKS } from '@/lib/api/schemas';
import { SPOILER_DESCRIPTIONS, SPOILER_LABELS, SPOILER_LEVELS } from '@/lib/processing/spoiler';
import type { SpoilerLevel } from '@/lib/types';

interface Props {
  mbid: string;
  artistName: string;
}

interface Draft {
  items: PreviewItem[];
  seed: number;
  spoilerLevel: SpoilerLevel;
}

type ExportState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'done'; result: ExportResponse }
  | { kind: 'error'; message: string };

/** Survives the Spotify login redirect so the user doesn't lose their list. */
const storageKey = (mbid: string) => `concert-prep:draft:${mbid}`;

export function PlaylistBuilder({ mbid, artistName }: Props) {
  const [levelIndex, setLevelIndex] = useState(2);
  const [targetLength, setTargetLength] = useState(25);
  const [includeRelated, setIncludeRelated] = useState(true);
  const [revealSurprises, setRevealSurprises] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportState, setExportState] = useState<ExportState>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);

  const level = SPOILER_LEVELS[levelIndex] ?? 50;

  // Restore a draft saved before the Spotify redirect.
  useEffect(() => {
    const saved = sessionStorage.getItem(storageKey(mbid));
    if (!saved) return;
    try {
      setDraft(JSON.parse(saved) as Draft);
    } catch {
      sessionStorage.removeItem(storageKey(mbid));
    }
    const status = new URLSearchParams(window.location.search).get('spotify');
    if (status === 'denied' || status === 'error') {
      setExportState({ kind: 'error', message: 'Spotify connection was not completed.' });
    }
  }, [mbid]);

  async function generate(newSeed: boolean) {
    setLoading(true);
    setError(null);
    setExportState({ kind: 'idle' });
    try {
      const res = await fetch('/api/playlists/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artistMbid: mbid,
          spoilerLevel: level,
          targetLength,
          includeRelatedArtists: includeRelated,
          revealSurprises,
          seed: newSeed ? undefined : draft?.seed,
        }),
      });
      const json = (await res.json()) as GenerateResponse & { error?: { message: string; hint?: string } };
      if (!res.ok) throw new Error([json.error?.message, json.error?.hint].filter(Boolean).join(' '));
      const next: Draft = { items: json.items, seed: json.seed, spoilerLevel: level };
      setDraft(next);
      sessionStorage.setItem(storageKey(mbid), JSON.stringify(next));
    } catch (err) {
      setError((err as Error).message || 'Could not generate a playlist.');
    } finally {
      setLoading(false);
    }
  }

  async function copyAsText() {
    if (!draft) return;
    const text = draft.items.map((i, n) => `${n + 1}. ${i.artistName} — ${i.title}`).join('\n');
    await navigator.clipboard.writeText(`${artistName} prep playlist\n\n${text}\n`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function saveToSpotify() {
    if (!draft) return;
    setExportState({ kind: 'saving' });
    try {
      const res = await fetch('/api/playlists/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlistName: `${artistName}: concert prep`, items: draft.items }),
      });
      const json = (await res.json()) as ExportResponse & { error?: { code: string; message: string; loginUrl?: string } };
      if (res.status === 401 && json.error?.loginUrl) {
        const returnTo = window.location.pathname + window.location.search.replace(/([?&])spotify=[^&]*/, '$1');
        window.location.href = `${json.error.loginUrl}?returnTo=${encodeURIComponent(returnTo)}`;
        return;
      }
      if (!res.ok) throw new Error(json.error?.message ?? 'Export failed.');
      setExportState({ kind: 'done', result: json });
    } catch (err) {
      setExportState({ kind: 'error', message: (err as Error).message });
    }
  }

  return (
    <div className="builder">
      <fieldset className="dial">
        <legend>Spoiler dial</legend>
        <input
          type="range"
          min={0}
          max={SPOILER_LEVELS.length - 1}
          step={1}
          value={levelIndex}
          onChange={(e) => setLevelIndex(Number(e.target.value))}
          aria-valuetext={`${level}: ${SPOILER_LABELS[level]}`}
          list="spoiler-levels"
        />
        <datalist id="spoiler-levels">
          {SPOILER_LEVELS.map((l, i) => (
            <option key={l} value={i} label={SPOILER_LABELS[l]} />
          ))}
        </datalist>
        <div className="dial-labels" aria-hidden="true">
          {SPOILER_LEVELS.map((l, i) => (
            <button type="button" key={l} className={i === levelIndex ? 'active' : ''} onClick={() => setLevelIndex(i)}>
              {SPOILER_LABELS[l]}
            </button>
          ))}
        </div>
        <p className="muted">{SPOILER_DESCRIPTIONS[level]}</p>
      </fieldset>

      <div className="options">
        <label>
          Tracks
          <input
            type="number"
            min={MIN_TRACKS}
            max={MAX_TRACKS}
            value={targetLength}
            onChange={(e) => setTargetLength(Math.min(MAX_TRACKS, Math.max(MIN_TRACKS, Number(e.target.value) || MIN_TRACKS)))}
          />
        </label>
        <label className="toggle">
          <input type="checkbox" checked={includeRelated} onChange={(e) => setIncludeRelated(e.target.checked)} />
          Include openers &amp; guests
        </label>
        <label className="toggle">
          <input type="checkbox" checked={revealSurprises} onChange={(e) => setRevealSurprises(e.target.checked)} />
          Reveal surprises (rotating songs &amp; encore)
        </label>
      </div>

      <div className="actions">
        <button type="button" className="primary" onClick={() => generate(true)} disabled={loading}>
          {loading ? 'Building…' : draft ? 'Reshuffle' : 'Build my playlist'}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      {draft && (
        <>
          <ol className="tracklist">
            {draft.items.map((item) => (
              <li key={`${item.artistName}::${item.title}`}>
                <span className="title">{item.title}</span>
                <span className="muted">
                  {item.artistName}
                  {item.albumTitle ? ` · ${item.albumTitle}` : ''}
                </span>
              </li>
            ))}
          </ol>
          <p className="muted small">
            Order is shuffled and never follows the show. Setlist songs are not marked.
          </p>
          <div className="actions">
            <button type="button" onClick={copyAsText}>
              {copied ? 'Copied!' : 'Copy as text'}
            </button>
            <button type="button" onClick={saveToSpotify} disabled={exportState.kind === 'saving'}>
              {exportState.kind === 'saving' ? 'Saving…' : 'Save to Spotify'}
            </button>
          </div>
          {exportState.kind === 'done' && (
            <p role="status">
              Saved {exportState.result.matched} tracks.{' '}
              <a href={exportState.result.playlistUrl} target="_blank" rel="noopener noreferrer">
                Open in Spotify
              </a>
              {exportState.result.unmatched.length > 0 &&
                ` (${exportState.result.unmatched.length} couldn't be found on Spotify.)`}
            </p>
          )}
          {exportState.kind === 'error' && <p className="error" role="alert">{exportState.message}</p>}
        </>
      )}
    </div>
  );
}
