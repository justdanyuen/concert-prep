import { describe, expect, it } from 'vitest';
import { normalizeShowSongs, normalizeTitle, splitMedley, titleKey } from './normalize';
import type { PerformedSong } from '@/lib/types';

describe('normalizeTitle', () => {
  it.each([
    ['Re-Entry (Live)', 'Re-Entry'],
    ['Re-Entry [Live at Nowhere Ballroom]', 'Re-Entry'],
    ['Neon Rain - Remastered 2011', 'Neon Rain'],
    ['Neon Rain - 2011 Remaster', 'Neon Rain'],
    ['Neon Rain (Remastered)', 'Neon Rain'],
    ['Satellite Heart (feat. Juniper Vale)', 'Satellite Heart'],
    ['Satellite Heart [ft. Juniper Vale] (Live)', 'Satellite Heart'],
    ['Satellite Heart feat. Juniper Vale', 'Satellite Heart'],
    ['Lantern Song - Live at the Fictional Hall', 'Lantern Song'],
    ['  Low   Orbit  ', 'Low Orbit'],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizeTitle(raw)).toBe(expected);
  });

  it("strips '[X's Version]' markers by default", () => {
    expect(normalizeTitle("Saltwater [Lantern's Version]")).toBe('Saltwater');
    expect(normalizeTitle('Saltwater (Lantern’s Version)')).toBe('Saltwater');
    expect(normalizeTitle('Saltwater (Lantern’s Version) (From The Vault)')).toBe('Saltwater');
  });

  it('keeps version markers when configured', () => {
    expect(normalizeTitle("Saltwater [Lantern's Version]", { stripVersionMarkers: false })).toBe(
      "Saltwater [Lantern's Version]",
    );
    expect(titleKey("Saltwater [Lantern's Version]", { stripVersionMarkers: false })).not.toBe(titleKey('Saltwater'));
  });

  it('does not reduce a title to nothing', () => {
    expect(normalizeTitle('(Live)')).toBe('(Live)');
  });

  it('keeps meaningful parentheses', () => {
    expect(normalizeTitle('Rewind (Part II)')).toBe('Rewind (Part II)');
  });
});

describe('titleKey', () => {
  it('collapses case, punctuation and diacritics', () => {
    expect(titleKey('Café Électrique')).toBe('cafe electrique');
    expect(titleKey('Cafe Electrique')).toBe('cafe electrique');
    expect(titleKey('RE-ENTRY')).toBe('re entry');
    expect(titleKey('Re‐Entry (Live)')).toBe('re entry');
  });

  it('treats & and "and" the same', () => {
    expect(titleKey('Signal & Noise')).toBe(titleKey('Signal and Noise'));
    expect(titleKey('Signal&Noise')).toBe('signal and noise');
  });

  it('drops apostrophes instead of splitting words', () => {
    expect(titleKey("Gull's Cry")).toBe('gulls cry');
    expect(titleKey('Don’t Look Down')).toBe('dont look down');
  });
});

describe('splitMedley', () => {
  it('splits on spaced slashes only', () => {
    expect(splitMedley('Paper Cuts / Dial Tone')).toEqual(['Paper Cuts', 'Dial Tone']);
    expect(splitMedley('AC/DC Song')).toEqual(['AC/DC Song']);
  });
});

describe('normalizeShowSongs', () => {
  const s = (rawTitle: string, position: number, extra: Partial<PerformedSong> = {}): PerformedSong => ({
    rawTitle,
    position,
    isTape: false,
    setIndex: 0,
    isEncore: false,
    ...extra,
  });

  it('drops tapes, splits medleys and computes relative positions', () => {
    const out = normalizeShowSongs([
      s('Intro', 0, { isTape: true }),
      s('Low Orbit', 1),
      s('Paper Cuts / Dial Tone', 2),
      s('Splashdown', 3, { isEncore: true, setIndex: 1 }),
    ]);
    expect(out.map((p) => p.key)).toEqual(['low orbit', 'paper cuts', 'dial tone', 'splashdown']);
    expect(out.map((p) => p.relativePosition)).toEqual([0, 0.5, 0.5, 1]);
    expect(out.at(-1)?.isEncore).toBe(true);
  });

  it('handles a one-song show', () => {
    expect(normalizeShowSongs([s('Low Orbit', 0)])[0]?.relativePosition).toBe(0);
  });
});
