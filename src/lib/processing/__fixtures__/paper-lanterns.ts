/**
 * Fixture: a small, entirely fictional 6-show tour by "The Paper Lanterns".
 * All artists, songs and venues are invented. Do not replace with real data.
 *
 * Exercises: tapes, medleys, "(Live)"/"- Remastered" variants, diacritics,
 * a cover, a guest appearance, encore staples, rotating songs and a festival.
 */
import type { AlbumRef, Artist, DeepCutCatalog, PerformedSong, Show } from '@/lib/types';
import { titleKey } from '../normalize';

export const ARTIST: Artist = {
  mbid: '00000000-0000-4000-8000-000000000001',
  name: 'The Paper Lanterns',
  sourceUrl: 'https://www.setlist.fm/setlists/the-paper-lanterns-0000.html',
};

export const OPENER = { name: 'Harbor Moths', mbid: '00000000-0000-4000-8000-000000000002' };
export const GUEST = { name: 'Juniper Vale', mbid: '00000000-0000-4000-8000-000000000003' };
export const COVERED = { name: 'Marigold Static', mbid: '00000000-0000-4000-8000-000000000004' };

type Entry =
  | string
  | { t: string; tape?: true; cover?: typeof COVERED; with?: typeof GUEST };

/** Build PerformedSong[] from a main set and an optional encore. */
function songs(main: Entry[], encore: Entry[] = []): PerformedSong[] {
  const out: PerformedSong[] = [];
  const push = (e: Entry, setIndex: number, isEncore: boolean) => {
    const o = typeof e === 'string' ? { t: e } : e;
    out.push({
      rawTitle: o.t,
      isTape: Boolean(o.tape),
      coverOf: o.cover ? { ...o.cover } : undefined,
      withArtist: o.with ? { ...o.with } : undefined,
      setIndex,
      isEncore,
      position: out.length,
    });
  };
  main.forEach((e) => push(e, 0, false));
  encore.forEach((e) => push(e, 1, true));
  return out;
}

const TAPE: Entry = { t: 'Countdown (Intro Tape)', tape: true };
const COVER: Entry = { t: 'Velvet Highway', cover: COVERED };

function show(id: string, eventDate: string, city: string, venue: string, s: PerformedSong[], isFestival = false): Show {
  return {
    id,
    artistMbid: ARTIST.mbid,
    eventDate,
    tourName: 'Low Orbit Tour',
    venue,
    city,
    country: 'US',
    isFestival,
    songs: s,
    sourceUrl: `https://www.setlist.fm/setlist/the-paper-lanterns/${id}.html`,
  };
}

export const SHOWS: Show[] = [
  show('fx001', '2026-09-01', 'Portland', 'Fictional Hall', songs(
    [TAPE, 'Low Orbit', 'Satellite Heart', 'Neon Rain', 'Saltwater', 'Gravity Well', 'Static Bloom', COVER, 'Lantern Song', 'Re-Entry'],
    ['Afterglow', 'Splashdown'],
  )),
  show('fx002', '2026-09-03', 'Seattle', 'Imaginary Arena', songs(
    [TAPE, 'Low Orbit', { t: 'Satellite Heart', with: GUEST }, 'Neon Rain - Remastered 2024', 'Moonwalker', 'Gravity Well', 'Static Bloom', 'Lantern Song', 'Re-Entry (Live)'],
    ['Afterglow', 'Splashdown'],
  )),
  show('fx003', '2026-09-05', 'Vancouver', 'Pretend Pavilion', songs(
    [TAPE, 'Low Orbit', 'Satellite Heart', 'Neon Rain', 'Cafe Electrique', 'Gravity Well', 'Static Bloom', 'Paper Cuts / Dial Tone', 'Lantern Song', 'Re-Entry'],
    ['Afterglow', 'Splashdown'],
  )),
  show('fx004', '2026-09-08', 'Denver', 'Make-Believe Theatre', songs(
    [TAPE, 'Low Orbit', 'Satellite Heart', 'Neon Rain', 'Moonwalker', 'Gravity Well', 'Static Bloom', COVER, 'Lantern Song', 'Re-Entry'],
    ['Afterglow', 'Splashdown', 'Night Ferry'],
  )),
  show('fx005', '2026-09-10', 'Austin', 'Nowhere Ballroom', songs(
    [TAPE, 'Low Orbit', 'Satellite Heart', 'Neon Rain', 'Saltwater', 'Moonwalker', 'Gravity Well', 'Static Bloom', 'Lantern Song', 'RE-ENTRY'],
    ['Afterglow', 'Splashdown'],
  )),
  // Festival: shorter set, no separate encore. Counts at FESTIVAL_WEIGHT.
  show('fx006', '2026-09-12', 'Austin', 'Driftwood Festival 2026', songs(
    ['Low Orbit', 'Satellite Heart', 'Café Électrique', 'Gravity Well', 'Static Bloom', 'Lantern Song', 'Re-Entry', 'Splashdown'],
  ), true),
];

export const ALBUMS = {
  harborLights: {
    albumTitle: 'Harbor Lights',
    releaseMbid: '00000000-0000-4000-8000-0000000000a1',
    tracks: ['Lantern Song', 'Saltwater', 'Undertow', 'Night Ferry', "Gull's Cry", 'Breakwater', 'Fog Horn', 'Lighthouse Keeper'],
  },
  staticBloom: {
    albumTitle: 'Static Bloom',
    releaseMbid: '00000000-0000-4000-8000-0000000000a2',
    tracks: ['Static Bloom', 'Neon Rain', 'Café Électrique', 'Paper Cuts', 'Signal & Noise', 'Dial Tone', 'Rewind', 'Afterglow'],
  },
  lowOrbit: {
    albumTitle: 'Low Orbit',
    releaseMbid: '00000000-0000-4000-8000-0000000000a3',
    tracks: ['Low Orbit', 'Satellite Heart', 'Gravity Well', 'Re-Entry', 'Moonwalker', 'Solar Wind', 'Orbital Decay', 'Splashdown', 'Ground Control'],
  },
} as const;

/** Stand-in for the MusicBrainz lookup the worker performs. */
export function albumLookup(key: string): AlbumRef | undefined {
  for (const album of Object.values(ALBUMS)) {
    if (album.tracks.some((t) => titleKey(t) === key)) {
      return { albumTitle: album.albumTitle, releaseMbid: album.releaseMbid };
    }
  }
  return undefined;
}

/** Full tracklists; buildPlaylist removes setlist songs itself. */
export const CATALOG: DeepCutCatalog = [
  ...Object.values(ALBUMS).map((a) => ({
    albumTitle: a.albumTitle,
    artistName: ARTIST.name,
    artistMbid: ARTIST.mbid,
    releaseMbid: a.releaseMbid,
    tracks: a.tracks.map((title) => ({ title })),
  })),
  {
    albumTitle: 'Moth Light',
    artistName: OPENER.name,
    artistMbid: OPENER.mbid,
    tracks: ['Porchlight', 'Wingbeat', 'Dusk Parade', 'Screen Door'].map((title) => ({ title })),
  },
  {
    albumTitle: 'Evergreen',
    artistName: GUEST.name,
    artistMbid: GUEST.mbid,
    tracks: ['Pine Needles', 'Cold Creek', 'Evergreen', 'Lantern Light'].map((title) => ({ title })),
  },
  {
    albumTitle: 'Velvet Highway',
    artistName: COVERED.name,
    artistMbid: COVERED.mbid,
    tracks: ['Velvet Highway', 'Chrome Hearts Club', 'Exit Ramp'].map((title) => ({ title })),
  },
];

/** Headliner songs that are NOT on the setlist anywhere in SHOWS. */
export const EXPECTED_DEEP_CUTS = [
  'Undertow', "Gull's Cry", 'Breakwater', 'Fog Horn', 'Lighthouse Keeper',
  'Signal & Noise', 'Rewind', 'Solar Wind', 'Orbital Decay', 'Ground Control',
];
