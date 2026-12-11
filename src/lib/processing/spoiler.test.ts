import { describe, expect, it } from 'vitest';
import {
  SPOILER_COMPOSITION,
  SPOILER_LEVELS,
  breakOrderedRuns,
  hasOrderedRun,
  hashSeed,
  mulberry32,
  resolveComposition,
  seededShuffle,
} from './spoiler';

describe('SPOILER_COMPOSITION', () => {
  it.each(SPOILER_LEVELS)('level %i shares sum to 1', (level) => {
    const c = SPOILER_COMPOSITION[level];
    expect(c.core + c.rotating + c.deepCut + c.related).toBeCloseTo(1, 10);
  });

  it('level 0 guarantees no setlist songs; level 100 includes every core song', () => {
    expect(SPOILER_COMPOSITION[0].core).toBe(0);
    expect(SPOILER_COMPOSITION[0].rotating).toBe(0);
    expect(SPOILER_COMPOSITION[100].includeAllCore).toBe(true);
  });

  it('setlist share increases monotonically with the dial', () => {
    const shares = SPOILER_LEVELS.map((l) => SPOILER_COMPOSITION[l].core + SPOILER_COMPOSITION[l].rotating);
    for (let i = 1; i < shares.length; i++) expect(shares[i]).toBeGreaterThan(shares[i - 1] as number);
  });
});

describe('resolveComposition', () => {
  it('moves held-back shares to deep cuts, never to setlist songs', () => {
    const c = resolveComposition(75, { includeRelatedArtists: false, revealSurprises: false });
    expect(c.rotating).toBe(0);
    expect(c.related).toBe(0);
    expect(c.core).toBe(SPOILER_COMPOSITION[75].core);
    expect(c.core + c.deepCut).toBeCloseTo(1, 10);
  });

  it('does not mutate the table', () => {
    resolveComposition(50, { includeRelatedArtists: false, revealSurprises: false });
    expect(SPOILER_COMPOSITION[50].rotating).toBe(0.05);
  });
});

describe('mulberry32 / seededShuffle', () => {
  it('is deterministic per seed and in [0, 1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });

  it('returns a permutation and does not mutate input', () => {
    const input = Array.from({ length: 20 }, (_, i) => i);
    const out = seededShuffle(input, 7);
    expect([...out].sort((x, y) => x - y)).toEqual(input);
    expect(input[0]).toBe(0);
    expect(seededShuffle(input, 7)).toEqual(out);
    expect(seededShuffle(input, 8)).not.toEqual(out);
  });

  it('hashSeed is stable', () => {
    expect(hashSeed('abc')).toBe(hashSeed('abc'));
    expect(hashSeed('abc')).not.toBe(hashSeed('abd'));
  });
});

describe('anti-ordering', () => {
  it('detects ascending runs of 3', () => {
    expect(hasOrderedRun([1, 2, 3])).toBe(true);
    expect(hasOrderedRun([5, 1, 2, 3])).toBe(true);
    expect(hasOrderedRun([1, 3, 2, 4])).toBe(false);
    expect(hasOrderedRun([3, 2, 1])).toBe(false);
    expect(hasOrderedRun([1, 1, 1])).toBe(false);
    expect(hasOrderedRun([])).toBe(false);
  });

  it('breaks every run for many random permutations, keeping the same elements', () => {
    for (let seed = 0; seed < 500; seed++) {
      const n = 3 + (seed % 25);
      const perm = seededShuffle(Array.from({ length: n }, (_, i) => i), seed);
      const fixed = breakOrderedRuns(perm, (x) => x);
      expect(hasOrderedRun(fixed)).toBe(false);
      expect([...fixed].sort((a, b) => a - b)).toEqual([...perm].sort((a, b) => a - b));
    }
  });

  it('fixes a fully sorted list', () => {
    const fixed = breakOrderedRuns([0, 1, 2, 3, 4, 5, 6, 7], (x) => x);
    expect(hasOrderedRun(fixed)).toBe(false);
  });

  it('leaves already-safe input untouched', () => {
    expect(breakOrderedRuns([2, 1, 4, 3], (x) => x)).toEqual([2, 1, 4, 3]);
  });
});
