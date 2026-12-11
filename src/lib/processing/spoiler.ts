/**
 * Spoiler control: how much of the real setlist leaks into the playlist, plus
 * the seeded shuffle and "anti-ordering" guarantees that keep the playlist from
 * mirroring the show.
 */
import type { SpoilerLevel } from '@/lib/types';

export const SPOILER_LEVELS: readonly SpoilerLevel[] = [0, 25, 50, 75, 100] as const;

export const SPOILER_LABELS: Record<SpoilerLevel, string> = {
  0: 'Vibe only',
  25: 'A few hits',
  50: 'Half & half',
  75: 'Mostly setlist',
  100: 'Full prep',
};

export const SPOILER_DESCRIPTIONS: Record<SpoilerLevel, string> = {
  0: 'Album deep cuts and related artists only. No setlist songs guaranteed.',
  25: 'Mostly deep cuts, with a handful of songs you will almost certainly hear.',
  50: 'An even mix of likely setlist songs and album tracks around them.',
  75: 'Most of the reliable setlist, padded with a few deep cuts.',
  100: 'Every core setlist song, shuffled. Surprises still held back unless revealed.',
};

export interface Composition {
  /** Share of tracks drawn from core (reliably played) setlist songs. */
  core: number;
  /** Share from rotating songs. Only used when revealSurprises is on. */
  rotating: number;
  /** Share from non-setlist album tracks (deep cuts). */
  deepCut: number;
  /** Share from openers / guests / covered artists. */
  related: number;
  /** Level 100: include every core song regardless of `core` share. */
  includeAllCore: boolean;
}

/**
 * The composition table. Shares sum to 1. When an input is unavailable or
 * disabled (no related artists, surprises held back) its share falls through
 * to deep cuts — never to setlist songs — so lowering knobs never adds spoilers.
 */
export const SPOILER_COMPOSITION: Record<SpoilerLevel, Composition> = {
  0: { core: 0, rotating: 0, deepCut: 0.85, related: 0.15, includeAllCore: false },
  25: { core: 0.25, rotating: 0, deepCut: 0.6, related: 0.15, includeAllCore: false },
  50: { core: 0.45, rotating: 0.05, deepCut: 0.4, related: 0.1, includeAllCore: false },
  75: { core: 0.6, rotating: 0.1, deepCut: 0.2, related: 0.1, includeAllCore: false },
  100: { core: 0.75, rotating: 0.15, deepCut: 0.05, related: 0.05, includeAllCore: true },
};

/** Core songs with encoreRate at or above this are "encore staples" (held back by default). */
export const ENCORE_STAPLE_THRESHOLD = 0.5;

/** Effective composition after applying the request's toggles. */
export function resolveComposition(
  level: SpoilerLevel,
  opts: { includeRelatedArtists: boolean; revealSurprises: boolean },
): Composition {
  const c = { ...SPOILER_COMPOSITION[level] };
  if (!opts.revealSurprises) {
    c.deepCut += c.rotating;
    c.rotating = 0;
  }
  if (!opts.includeRelatedArtists) {
    c.deepCut += c.related;
    c.related = 0;
  }
  return c;
}

/* ---------------------------------- PRNG ---------------------------------- */

/** mulberry32: tiny, fast, good-enough seeded PRNG. Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic Fisher–Yates shuffle; returns a new array. */
export function seededShuffle<T>(items: readonly T[], seed: number | (() => number)): T[] {
  const rand = typeof seed === 'function' ? seed : mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Stable 32-bit hash of a string (FNV-1a), for deriving default seeds. */
export function hashSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/* ------------------------------ Anti-ordering ------------------------------ */

/** Minimum length of an ascending run that counts as "mirroring the show". */
export const MAX_ORDERED_RUN = 3;

/**
 * True if `positions` (show positions of setlist songs, in playlist order,
 * other tracks omitted) contains `runLength` consecutive strictly increasing
 * values, i.e. a stretch that plays in the same relative order as the show.
 */
export function hasOrderedRun(positions: readonly number[], runLength = MAX_ORDERED_RUN): boolean {
  let run = 1;
  for (let i = 1; i < positions.length; i++) {
    run = (positions[i] as number) > (positions[i - 1] as number) ? run + 1 : 1;
    if (run >= runLength) return true;
  }
  return false;
}

/**
 * Reorder (minimally) so no 3 consecutive entries ascend. Single left-to-right
 * pass: when a[i] < a[i+1] < a[i+2], swap a[i+1] and a[i+2]. That makes
 * a[i+1] > a[i+2] (new pair descends), and cannot create a run ending at an
 * earlier index because the previous triple was already broken, which implies
 * a[i-1] >= a[i]. Returns a new, reordered array.
 */
export function breakOrderedRuns<T>(items: readonly T[], positionOf: (item: T) => number): T[] {
  const out = [...items];
  for (let i = 0; i + 2 < out.length; i++) {
    const a = positionOf(out[i] as T);
    const b = positionOf(out[i + 1] as T);
    const c = positionOf(out[i + 2] as T);
    if (a < b && b < c) [out[i + 1], out[i + 2]] = [out[i + 2] as T, out[i + 1] as T];
  }
  return out;
}
