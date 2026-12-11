import { describe, expect, it } from 'vitest';
import {
  CORE_THRESHOLD,
  FESTIVAL_WEIGHT,
  ROTATING_THRESHOLD,
  aggregateTour,
  selectCurrentTour,
  tierFor,
} from './aggregate';
import { ARTIST, COVERED, GUEST, OPENER, SHOWS, albumLookup } from './__fixtures__/paper-lanterns';
import type { Show } from '@/lib/types';

const profile = aggregateTour(ARTIST, SHOWS, { albumLookup, openers: [OPENER] });
const byKey = (key: string) => {
  const s = profile.songs.find((x) => x.song.key === key);
  if (!s) throw new Error(`missing ${key}`);
  return s;
};

describe('tier thresholds', () => {
  it('exports the documented constants', () => {
    expect(CORE_THRESHOLD).toBe(0.7);
    expect(ROTATING_THRESHOLD).toBe(0.2);
    expect(FESTIVAL_WEIGHT).toBe(0.5);
  });

  it('maps frequency to tiers at the boundaries', () => {
    expect(tierFor(0.7)).toBe('core');
    expect(tierFor(0.69)).toBe('rotating');
    expect(tierFor(0.2)).toBe('rotating');
    expect(tierFor(0.19)).toBe('rare');
  });
});

describe('aggregateTour', () => {
  it('counts every show', () => {
    expect(profile.showsConsidered).toBe(6);
    expect(profile.artist).toEqual(ARTIST);
  });

  it('collapses title variants into one song', () => {
    const reEntry = byKey('re entry');
    expect(reEntry.timesPlayed).toBe(6);
    expect(reEntry.frequency).toBe(1);
    expect(byKey('cafe electrique').timesPlayed).toBe(2);
    expect(byKey('neon rain').timesPlayed).toBe(5);
  });

  it('down-weights festival shows', () => {
    // 5 regular shows + 1 festival at 0.5 => total weight 5.5
    expect(byKey('neon rain').frequency).toBeCloseTo(5 / 5.5, 3); // missed the festival
    expect(byKey('cafe electrique').frequency).toBeCloseTo(1.5 / 5.5, 3); // one regular + festival
  });

  it('assigns tiers', () => {
    const core = profile.songs.filter((s) => s.tier === 'core').map((s) => s.song.key).sort();
    expect(core).toEqual(
      ['afterglow', 'gravity well', 'lantern song', 'low orbit', 'neon rain', 're entry', 'satellite heart', 'splashdown', 'static bloom'],
    );
    expect(byKey('moonwalker').tier).toBe('rotating');
    expect(byKey('saltwater').tier).toBe('rotating');
    expect(byKey('night ferry').tier).toBe('rare');
  });

  it('excludes tapes and splits medleys', () => {
    expect(profile.songs.some((s) => s.song.key.includes('countdown'))).toBe(false);
    expect(byKey('paper cuts').timesPlayed).toBe(1);
    expect(byKey('dial tone').timesPlayed).toBe(1);
  });

  it('computes encore rate and average position', () => {
    expect(byKey('afterglow').encoreRate).toBe(1);
    expect(byKey('splashdown').encoreRate).toBeCloseTo(5 / 6, 3);
    expect(byKey('low orbit').avgPosition).toBe(0);
    expect(byKey('low orbit').avgPosition).toBeLessThan(byKey('re entry').avgPosition);
    expect(byKey('static bloom').encoreRate).toBe(0);
  });

  it('keeps covers attributed to the original artist without an album', () => {
    const cover = byKey('velvet highway');
    expect(cover.song.isCover).toBe(true);
    expect(cover.song.artistName).toBe(COVERED.name);
    expect(cover.song.albumTitle).toBeUndefined();
  });

  it('computes album weights that sum to ~1, ordered by weight', () => {
    const total = profile.albumWeights.reduce((s, a) => s + a.weight, 0);
    expect(total).toBeCloseTo(1, 2);
    expect(profile.albumWeights.map((a) => a.albumTitle)).toEqual(['Low Orbit', 'Static Bloom', 'Harbor Lights']);
  });

  it('collects openers, guests and covered artists once each', () => {
    expect(profile.relatedArtists).toEqual([
      { name: OPENER.name, mbid: OPENER.mbid, reason: 'opener' },
      { name: COVERED.name, mbid: COVERED.mbid, reason: 'cover' },
      { name: GUEST.name, mbid: GUEST.mbid, reason: 'guest' },
    ]);
  });

  it('never lists the headliner as a related artist', () => {
    const p = aggregateTour(ARTIST, SHOWS, { openers: [{ name: ARTIST.name }] });
    expect(p.relatedArtists.some((r) => r.name === ARTIST.name)).toBe(false);
  });

  it('handles an empty tour', () => {
    const p = aggregateTour(ARTIST, []);
    expect(p.songs).toEqual([]);
    expect(p.albumWeights).toEqual([]);
  });

  it('counts a reprise once per show', () => {
    const first = SHOWS[0] as Show;
    const reprise: Show = {
      ...first,
      songs: [...first.songs, { ...(first.songs[1] as Show['songs'][number]), position: 99 }],
    };
    const p = aggregateTour(ARTIST, [reprise]);
    expect(p.songs.find((s) => s.song.key === 'low orbit')?.timesPlayed).toBe(1);
  });
});

describe('selectCurrentTour', () => {
  it('keeps the most recent tour and drops older ones', () => {
    const old: Show = { ...(SHOWS[0] as Show), id: 'old', eventDate: '2024-05-01', tourName: 'Static Bloom Tour' };
    const untitledDuring: Show = { ...(SHOWS[1] as Show), id: 'u1', tourName: undefined, eventDate: '2026-09-04' };
    const picked = selectCurrentTour([old, ...SHOWS, untitledDuring]);
    expect(picked.map((s) => s.id)).not.toContain('old');
    expect(picked.map((s) => s.id)).toContain('u1');
    expect(picked).toHaveLength(SHOWS.length + 1);
  });

  it('falls back to the most recent shows when no tour names exist', () => {
    const untitled = SHOWS.map((s) => ({ ...s, tourName: undefined }));
    expect(selectCurrentTour(untitled, 3).map((s) => s.id)).toEqual(['fx006', 'fx005', 'fx004']);
  });
});
