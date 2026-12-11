import { describe, expect, it } from 'vitest';
import { aggregateTour } from './aggregate';
import { buildPlaylist } from './playlist';
import { hasOrderedRun, SPOILER_LEVELS } from './spoiler';
import { titleKey } from './normalize';
import {
  ARTIST,
  CATALOG,
  COVERED,
  EXPECTED_DEEP_CUTS,
  OPENER,
  SHOWS,
  albumLookup,
} from './__fixtures__/paper-lanterns';
import type { PlaylistDraft, PlaylistRequest, TourProfile } from '@/lib/types';

const NOW = new Date('2026-12-01T00:00:00Z');
const profile = aggregateTour(ARTIST, SHOWS, { albumLookup, openers: [OPENER] });

const req = (overrides: Partial<PlaylistRequest> = {}): PlaylistRequest => ({
  artistMbid: ARTIST.mbid,
  spoilerLevel: 50,
  targetLength: 15,
  includeRelatedArtists: true,
  revealSurprises: false,
  seed: 1234,
  ...overrides,
});

const build = (r: Partial<PlaylistRequest> = {}, p: TourProfile = profile) => buildPlaylist(p, CATALOG, req(r), { now: NOW });

const keys = (d: PlaylistDraft, source?: string) =>
  d.items.filter((i) => !source || i.source === source).map((i) => titleKey(i.title));

const setlistKeys = new Set(profile.songs.map((s) => s.song.key));
const positionOf = new Map(profile.songs.map((s) => [s.song.key, s.avgPosition]));
const STAPLES = ['afterglow', 'splashdown'];
const ROTATING = profile.songs.filter((s) => s.tier === 'rotating').map((s) => s.song.key);

describe('buildPlaylist', () => {
  it('is deterministic for a seed and varies across seeds', () => {
    expect(build()).toEqual(build());
    expect(build({ seed: 1 }).items).not.toEqual(build({ seed: 2 }).items);
  });

  it('derives and returns a seed when none is given', () => {
    const d = build({ seed: undefined });
    expect(typeof d.request.seed).toBe('number');
    expect(build({ seed: d.request.seed }).items).toEqual(d.items);
  });

  it('hits the target length when the catalog allows it', () => {
    for (const spoilerLevel of SPOILER_LEVELS) {
      expect(build({ spoilerLevel }).items).toHaveLength(15);
    }
  });

  it('level 0 contains no setlist songs at all', () => {
    for (let seed = 0; seed < 20; seed++) {
      const d = build({ spoilerLevel: 0, seed, targetLength: 20 });
      expect(d.items.some((i) => i.source === 'setlist')).toBe(false);
      expect(keys(d).some((k) => setlistKeys.has(k))).toBe(false);
    }
  });

  it('level 100 includes every core song except held-back encore staples', () => {
    const d = build({ spoilerLevel: 100, targetLength: 15 });
    const got = new Set(keys(d, 'setlist'));
    const expected = profile.songs
      .filter((s) => s.tier === 'core' && !STAPLES.includes(s.song.key))
      .map((s) => s.song.key);
    for (const k of expected) expect(got).toContain(k);
    for (const k of STAPLES) expect(got).not.toContain(k);
  });

  it('holds back rotating songs and encore staples unless revealSurprises', () => {
    for (const level of [25, 50, 75, 100] as const) {
      const hidden = keys(build({ spoilerLevel: level }));
      for (const k of [...STAPLES, ...ROTATING]) expect(hidden).not.toContain(k);
    }
    const revealed = keys(build({ spoilerLevel: 100, revealSurprises: true, targetLength: 15 }));
    for (const k of STAPLES) expect(revealed).toContain(k);
    expect(revealed.some((k) => ROTATING.includes(k))).toBe(true);
  });

  it('more spoiler => more setlist songs', () => {
    const counts = SPOILER_LEVELS.map((spoilerLevel) => build({ spoilerLevel }).items.filter((i) => i.source === 'setlist').length);
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1] as number);
    expect(counts[0]).toBe(0);
  });

  it('deep cuts are never setlist songs and come from the headliner albums', () => {
    const d = build({ spoilerLevel: 0, targetLength: 20 });
    const deep = d.items.filter((i) => i.source === 'deep-cut');
    expect(deep.length).toBeGreaterThan(0);
    for (const item of deep) {
      expect(EXPECTED_DEEP_CUTS).toContain(item.title);
      expect(item.artistName).toBe(ARTIST.name);
      expect(item.albumTitle).toBeDefined();
    }
  });

  it('never repeats a track', () => {
    for (const spoilerLevel of SPOILER_LEVELS) {
      const d = build({ spoilerLevel, targetLength: 25, revealSurprises: true });
      const ids = d.items.map((i) => `${i.artistName}::${titleKey(i.title)}`);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('includes related artists only when asked, and never the covered song itself', () => {
    expect(build({ includeRelatedArtists: false }).items.some((i) => i.source === 'related-artist')).toBe(false);
    for (let seed = 0; seed < 30; seed++) {
      const d = build({ spoilerLevel: 0, targetLength: 20, seed });
      expect(d.items.some((i) => i.source === 'related-artist')).toBe(true);
      expect(d.items.some((i) => i.artistName === COVERED.name && i.title === 'Velvet Highway')).toBe(false);
    }
  });

  it('never plays 3+ setlist songs in show order', () => {
    for (let seed = 0; seed < 200; seed++) {
      const d = build({ spoilerLevel: 100, revealSurprises: true, targetLength: 15, seed });
      const positions = keys(d, 'setlist').map((k) => positionOf.get(k) as number);
      expect(hasOrderedRun(positions)).toBe(false);
    }
  });

  it('leans on album weights for tours with few shows', () => {
    const small = aggregateTour(ARTIST, SHOWS.slice(0, 2), { albumLookup });
    const smallSetlist = build({ spoilerLevel: 50 }, small).items.filter((i) => i.source === 'setlist').length;
    const fullSetlist = build({ spoilerLevel: 50 }).items.filter((i) => i.source === 'setlist').length;
    expect(smallSetlist).toBeLessThan(fullSetlist);
    expect(build({ spoilerLevel: 50 }, small).items).toHaveLength(15);
  });

  it('copes with an empty profile and catalog', () => {
    const empty = aggregateTour(ARTIST, []);
    const d = buildPlaylist(empty, [], req(), { now: NOW });
    expect(d.items).toEqual([]);
    expect(d.generatedAt).toBe(NOW.toISOString());
  });
});
