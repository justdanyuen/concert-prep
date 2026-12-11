/**
 * Show[] -> TourProfile. Pure and deterministic: no I/O. Album information is
 * injected via `albumLookup` (filled from MusicBrainz by the worker).
 */
import type { AlbumRef, Artist, Mbid, Show, SongStats, TourProfile } from '@/lib/types';
import { normalizeShowSongs, titleKey, type NormalizeOptions } from './normalize';

/** Played at >= 70% of (weighted) shows: the reliable backbone of the set. */
export const CORE_THRESHOLD = 0.7;
/** Played at >= 20%: rotating slots / "surprise" songs. Below that: rare. */
export const ROTATING_THRESHOLD = 0.2;
/** Festival sets are shorter and atypical, so they count half as much. */
export const FESTIVAL_WEIGHT = 0.5;

export type Tier = SongStats['tier'];

export function tierFor(frequency: number): Tier {
  if (frequency >= CORE_THRESHOLD) return 'core';
  if (frequency >= ROTATING_THRESHOLD) return 'rotating';
  return 'rare';
}

export interface AggregateOptions {
  /** Resolve a song (by titleKey) to its album. Covers are not looked up. */
  albumLookup?: (key: string, title: string) => AlbumRef | undefined;
  /** Supporting acts, typically from Ticketmaster event line-ups. */
  openers?: { name: string; mbid?: Mbid }[];
  normalize?: NormalizeOptions;
}

interface Accumulator {
  key: string;
  title: string;
  artistName: string;
  isCover: boolean;
  timesPlayed: number;
  weightedPlays: number;
  encorePlays: number;
  positionSum: number;
}

export function aggregateTour(artist: Artist, shows: readonly Show[], options: AggregateOptions = {}): TourProfile {
  const totalWeight = shows.reduce((sum, s) => sum + showWeight(s), 0);
  const acc = new Map<string, Accumulator>();
  const related = new Map<string, TourProfile['relatedArtists'][number]>();
  const selfKey = artist.name.toLowerCase();

  const addRelated = (name: string, mbid: Mbid | undefined, reason: 'opener' | 'guest' | 'cover') => {
    const k = name.trim().toLowerCase();
    if (!k || k === selfKey || (mbid && mbid === artist.mbid) || related.has(k)) return;
    related.set(k, { name: name.trim(), mbid, reason });
  };

  for (const opener of options.openers ?? []) addRelated(opener.name, opener.mbid, 'opener');

  for (const show of shows) {
    const weight = showWeight(show);
    const seenThisShow = new Set<string>();

    for (const perf of normalizeShowSongs(show.songs, options.normalize)) {
      if (perf.withArtist) addRelated(perf.withArtist.name, perf.withArtist.mbid, 'guest');
      if (perf.coverOf) addRelated(perf.coverOf.name, perf.coverOf.mbid, 'cover');

      // A reprise in the same show should not count twice.
      if (seenThisShow.has(perf.key)) continue;
      seenThisShow.add(perf.key);

      let a = acc.get(perf.key);
      if (!a) {
        a = {
          key: perf.key,
          title: perf.title,
          artistName: perf.coverOf?.name ?? artist.name,
          isCover: Boolean(perf.coverOf),
          timesPlayed: 0,
          weightedPlays: 0,
          encorePlays: 0,
          positionSum: 0,
        };
        acc.set(perf.key, a);
      }
      a.timesPlayed += 1;
      a.weightedPlays += weight;
      a.positionSum += perf.relativePosition;
      if (perf.isEncore) a.encorePlays += 1;
    }
  }

  const songs: SongStats[] = [...acc.values()].map((a) => {
    const frequency = totalWeight > 0 ? round(a.weightedPlays / totalWeight) : 0;
    const album = a.isCover ? undefined : options.albumLookup?.(a.key, a.title);
    return {
      song: {
        key: a.key,
        title: a.title,
        artistName: a.artistName,
        isCover: a.isCover,
        albumTitle: album?.albumTitle,
        releaseMbid: album?.releaseMbid,
        recordingMbid: album?.recordingMbid,
      },
      timesPlayed: a.timesPlayed,
      frequency,
      encoreRate: round(a.encorePlays / a.timesPlayed),
      avgPosition: round(a.positionSum / a.timesPlayed),
      tier: tierFor(frequency),
    };
  });

  songs.sort((x, y) => y.frequency - x.frequency || x.avgPosition - y.avgPosition || x.song.key.localeCompare(y.song.key));

  return {
    artist,
    showsConsidered: shows.length,
    songs,
    albumWeights: computeAlbumWeights(songs),
    relatedArtists: [...related.values()],
  };
}

function showWeight(show: Show): number {
  return show.isFestival ? FESTIVAL_WEIGHT : 1;
}

/** Albums weighted by their share of summed song frequency (originals only). */
export function computeAlbumWeights(songs: readonly SongStats[]): TourProfile['albumWeights'] {
  const byAlbum = new Map<string, { albumTitle: string; releaseMbid?: Mbid; raw: number }>();
  for (const s of songs) {
    if (s.song.isCover || !s.song.albumTitle) continue;
    const k = titleKey(s.song.albumTitle);
    const entry = byAlbum.get(k) ?? { albumTitle: s.song.albumTitle, releaseMbid: s.song.releaseMbid, raw: 0 };
    entry.raw += s.frequency;
    byAlbum.set(k, entry);
  }
  const total = [...byAlbum.values()].reduce((sum, a) => sum + a.raw, 0);
  if (total === 0) return [];
  return [...byAlbum.values()]
    .map((a) => ({ albumTitle: a.albumTitle, releaseMbid: a.releaseMbid, weight: round(a.raw / total) }))
    .sort((x, y) => y.weight - x.weight || x.albumTitle.localeCompare(y.albumTitle));
}

/**
 * Pick the shows belonging to the artist's current tour: the tour name of the
 * most recent show that has one, plus untitled shows dated within that tour's
 * span. Falls back to the most recent `fallbackCount` shows when no tour names
 * are present. Input order does not matter.
 */
export function selectCurrentTour(shows: readonly Show[], fallbackCount = 20): Show[] {
  const sorted = [...shows].sort((a, b) => b.eventDate.localeCompare(a.eventDate));
  const current = sorted.find((s) => s.tourName)?.tourName;
  if (!current) return sorted.slice(0, fallbackCount);

  const tourShows = sorted.filter((s) => s.tourName === current);
  const earliest = tourShows[tourShows.length - 1]?.eventDate ?? '';
  return sorted.filter((s) => s.tourName === current || (!s.tourName && s.eventDate >= earliest));
}

const round = (n: number) => Math.round(n * 1000) / 1000;
