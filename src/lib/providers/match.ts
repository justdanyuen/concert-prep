/**
 * Fuzzy scoring of provider search results against what we asked for.
 * Pure; shared by every provider.
 */
import type { ProviderTrack } from '@/lib/types';
import { titleKey } from '@/lib/processing/normalize';
import type { TrackQuery } from './types';

/** Minimum score to accept a match at all. */
export const MATCH_THRESHOLD = 0.6;

function tokens(s: string): Set<string> {
  return new Set(titleKey(s).split(' ').filter(Boolean));
}

/** Jaccard similarity over normalized word tokens. */
export function tokenSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 && tb.size === 0) return 1;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

/**
 * Score 0..1: title 60%, artist 30%, album 10% (album only when both sides
 * have one, otherwise its weight is redistributed). Live/remaster variants
 * already collapse through titleKey; an exact key match gets full title credit.
 * Candidates labelled live/karaoke/instrumental by the provider are penalized.
 */
export function scoreMatch(query: TrackQuery, candidate: ProviderTrack): number {
  const title = titleKey(query.title) === titleKey(candidate.title) ? 1 : tokenSimilarity(query.title, candidate.title);
  // Providers join multiple artists with ", " — accept if any matches.
  const artist = Math.max(
    ...candidate.artistName.split(/,\s*/).map((name) => tokenSimilarity(query.artistName, name)),
  );
  const hasAlbum = Boolean(query.albumTitle && candidate.albumTitle);
  const album = hasAlbum ? tokenSimilarity(query.albumTitle as string, candidate.albumTitle as string) : 0;

  let score = hasAlbum ? 0.6 * title + 0.3 * artist + 0.1 * album : (0.6 * title + 0.3 * artist) / 0.9;
  if (/\b(live|karaoke|instrumental|tribute|cover)\b/i.test(`${candidate.title} ${candidate.albumTitle ?? ''}`) &&
      !/\b(live|instrumental)\b/i.test(query.title)) {
    score *= 0.85;
  }
  return Math.round(score * 1000) / 1000;
}

export function bestMatch(
  query: TrackQuery,
  candidates: readonly ProviderTrack[],
): { match: ProviderTrack | null; score: number } {
  let best: ProviderTrack | null = null;
  let bestScore = 0;
  for (const c of candidates) {
    const s = scoreMatch(query, c);
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  return bestScore >= MATCH_THRESHOLD ? { match: best, score: bestScore } : { match: null, score: bestScore };
}
