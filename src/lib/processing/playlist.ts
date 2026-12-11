/**
 * buildPlaylist: TourProfile + album catalog + request -> PlaylistDraft.
 *
 * Pure and deterministic for a given seed. The pipeline:
 *   1. resolve the composition for the spoiler level and toggles
 *   2. build pools (core / rotating setlist songs, deep cuts, related artists)
 *   3. size each slice, falling through to deep cuts when a pool runs dry
 *   4. sample within each pool (weighted, seeded)
 *   5. shuffle and break any run of setlist songs that follows show order
 */
import type {
  DeepCutCatalog,
  PlaylistDraft,
  PlaylistItem,
  PlaylistRequest,
  SongStats,
  TourProfile,
} from '@/lib/types';
import { titleKey, type NormalizeOptions } from './normalize';
import {
  ENCORE_STAPLE_THRESHOLD,
  breakOrderedRuns,
  hashSeed,
  mulberry32,
  resolveComposition,
  seededShuffle,
} from './spoiler';

/** Below this many shows, tiers are unreliable: lean on album weights instead. */
export const MIN_SHOWS_FOR_CONFIDENCE = 5;
/** Weight for headliner albums that never appear in the setlist data. */
export const UNPLAYED_ALBUM_WEIGHT = 0.05;

export interface BuildOptions {
  /** Injected clock for deterministic tests. */
  now?: Date;
  normalize?: NormalizeOptions;
}

/** Internal item that remembers its show position (never exposed). */
interface Candidate {
  key: string;
  item: PlaylistItem;
  /** avgPosition for setlist songs; undefined otherwise. */
  showPosition?: number;
  weight: number;
}

export function buildPlaylist(
  profile: TourProfile,
  catalog: DeepCutCatalog,
  request: PlaylistRequest,
  options: BuildOptions = {},
): PlaylistDraft {
  const seed = request.seed ?? hashSeed(`${request.artistMbid}:${request.spoilerLevel}`);
  const rand = mulberry32(seed);
  const n = Math.max(0, Math.floor(request.targetLength));
  const norm = options.normalize;

  // 1. Composition, scaled down when we have few shows to learn from.
  const comp = resolveComposition(request.spoilerLevel, request);
  const confidence = Math.min(1, profile.showsConsidered / MIN_SHOWS_FOR_CONFIDENCE);
  if (confidence < 1 && !comp.includeAllCore) {
    const moved = (comp.core + comp.rotating) * (1 - confidence);
    comp.core *= confidence;
    comp.rotating *= confidence;
    comp.deepCut += moved;
  }

  // 2. Pools.
  const setlistKeys = new Set(profile.songs.map((s) => s.song.key));
  const toSetlistCandidate = (s: SongStats): Candidate => ({
    key: s.song.key,
    item: { title: s.song.title, artistName: s.song.artistName, albumTitle: s.song.albumTitle, source: 'setlist' },
    showPosition: s.avgPosition,
    weight: s.frequency,
  });

  // Encore staples and rotating "surprises" are held back unless revealed.
  const corePool = profile.songs
    .filter((s) => s.tier === 'core' && (request.revealSurprises || s.encoreRate < ENCORE_STAPLE_THRESHOLD))
    .map(toSetlistCandidate);
  const rotatingPool = request.revealSurprises
    ? profile.songs.filter((s) => s.tier === 'rotating').map(toSetlistCandidate)
    : [];

  const deepPool = buildDeepCutPool(profile, catalog, setlistKeys, confidence, norm);
  const relatedPool = request.includeRelatedArtists ? buildRelatedPool(profile, catalog, setlistKeys, rand, norm) : [];

  // 3. Slice sizes. Shortfalls fall through to deep cuts, then related artists.
  const coreN = comp.includeAllCore ? Math.min(n, corePool.length) : Math.min(corePool.length, Math.round(n * comp.core));
  const rotN = Math.min(rotatingPool.length, Math.round(n * comp.rotating), n - coreN);
  const relN = Math.min(relatedPool.length, Math.round(n * comp.related), n - coreN - rotN);
  const deepN = Math.min(deepPool.length, n - coreN - rotN - relN);

  // 4. Sample.
  const picked: Candidate[] = [
    ...(coreN === corePool.length ? corePool : weightedSample(corePool, coreN, rand)),
    ...weightedSample(rotatingPool, rotN, rand),
    ...relatedPool.slice(0, relN),
    ...weightedSample(deepPool, deepN, rand),
  ];

  // Still short (tiny catalog)? Top up with leftover related tracks, then —
  // only when the user has opted into some spoilers — leftover core songs.
  let shortfall = n - picked.length;
  if (shortfall > 0) {
    const extraRelated = relatedPool.slice(relN, relN + shortfall);
    picked.push(...extraRelated);
    shortfall -= extraRelated.length;
  }
  if (shortfall > 0 && request.spoilerLevel > 0) {
    const used = new Set(picked.map((c) => c.key));
    const leftovers = corePool.filter((c) => !used.has(c.key));
    picked.push(...weightedSample(leftovers, Math.min(shortfall, leftovers.length), rand));
  }

  // 5. Shuffle, then break show-ordered runs among the setlist songs only.
  const shuffled = seededShuffle(picked, rand);
  const setlistSlots = shuffled.flatMap((c, i) => (c.showPosition === undefined ? [] : [i]));
  const reordered = breakOrderedRuns(
    setlistSlots.map((i) => shuffled[i] as Candidate),
    (c) => c.showPosition ?? 0,
  );
  setlistSlots.forEach((slot, j) => {
    shuffled[slot] = reordered[j] as Candidate;
  });

  return {
    request: { ...request, seed },
    items: shuffled.map((c) => c.item),
    generatedAt: (options.now ?? new Date()).toISOString(),
  };
}

/** Headliner album tracks that are not on the setlist, weighted by album. */
function buildDeepCutPool(
  profile: TourProfile,
  catalog: DeepCutCatalog,
  setlistKeys: Set<string>,
  confidence: number,
  norm: NormalizeOptions | undefined,
): Candidate[] {
  const headlinerAlbums = catalog.filter((album) => isHeadliner(profile, album.artistMbid, album.artistName));
  const uniform = headlinerAlbums.length > 0 ? 1 / headlinerAlbums.length : 0;
  const seen = new Set<string>();
  const pool: Candidate[] = [];

  for (const album of headlinerAlbums) {
    const albumKey = titleKey(album.albumTitle);
    const measured = profile.albumWeights.find(
      (w) => (w.releaseMbid && w.releaseMbid === album.releaseMbid) || titleKey(w.albumTitle) === albumKey,
    )?.weight;
    // Blend measured weight with a uniform prior; few shows => mostly uniform.
    const albumWeight = confidence * (measured ?? UNPLAYED_ALBUM_WEIGHT) + (1 - confidence) * uniform;

    const tracks = album.tracks
      .map((t) => ({ ...t, key: titleKey(t.title, norm) }))
      .filter((t) => t.key && !setlistKeys.has(t.key) && !seen.has(t.key));
    for (const t of tracks) {
      seen.add(t.key);
      pool.push({
        key: t.key,
        item: { title: t.title, artistName: album.artistName, albumTitle: album.albumTitle, source: 'deep-cut' },
        // Spread the album's weight over its tracks so long albums don't dominate.
        weight: albumWeight / tracks.length,
      });
    }
  }
  return pool;
}

/**
 * Related-artist tracks, interleaved round-robin across artists so one
 * opener does not take every slot. Order is already randomised.
 */
function buildRelatedPool(
  profile: TourProfile,
  catalog: DeepCutCatalog,
  setlistKeys: Set<string>,
  rand: () => number,
  norm: NormalizeOptions | undefined,
): Candidate[] {
  const byArtist = new Map<string, Candidate[]>();
  for (const ra of profile.relatedArtists) {
    const albums = catalog.filter(
      (a) => (ra.mbid && a.artistMbid === ra.mbid) || a.artistName.toLowerCase() === ra.name.toLowerCase(),
    );
    const seen = new Set<string>();
    const tracks: Candidate[] = [];
    for (const album of albums) {
      for (const t of album.tracks) {
        const key = titleKey(t.title, norm);
        // Skip songs the headliner covers on this tour: those are setlist spoilers.
        if (!key || seen.has(key) || (ra.reason === 'cover' && setlistKeys.has(key))) continue;
        seen.add(key);
        tracks.push({
          key: `${ra.name.toLowerCase()}::${key}`,
          item: { title: t.title, artistName: album.artistName, albumTitle: album.albumTitle, source: 'related-artist' },
          weight: 1,
        });
      }
    }
    if (tracks.length > 0) byArtist.set(ra.name.toLowerCase(), seededShuffle(tracks, rand));
  }

  const queues = seededShuffle([...byArtist.values()], rand);
  const out: Candidate[] = [];
  for (let round = 0; queues.some((q) => q.length > round); round++) {
    for (const q of queues) {
      const c = q[round];
      if (c) out.push(c);
    }
  }
  return out;
}

function isHeadliner(profile: TourProfile, artistMbid: string | undefined, artistName: string): boolean {
  if (artistMbid) return artistMbid === profile.artist.mbid;
  return artistName.toLowerCase() === profile.artist.name.toLowerCase();
}

/**
 * Weighted sampling without replacement (Efraimidis–Spirakis): each item gets
 * key u^(1/w) and the k largest keys win. Deterministic given `rand`.
 */
export function weightedSample<T extends { weight: number }>(pool: readonly T[], k: number, rand: () => number): T[] {
  if (k <= 0) return [];
  return pool
    .map((item) => ({ item, score: Math.pow(rand(), 1 / Math.max(item.weight, 1e-6)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((x) => x.item);
}
