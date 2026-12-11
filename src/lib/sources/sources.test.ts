/** Mapping tests for upstream clients, using small fictional payloads (no network). */
import { describe, expect, it } from 'vitest';
import { isLikelyFestival, mapSetlist, SetlistFmClient, toIsoDate, type SfmSetlist } from './setlistfm';
import { pickAlbumRelease, type MbRecording } from './musicbrainz';
import { mapTour, type TmEvent } from './ticketmaster';
import { RateLimiter } from '@/lib/http/fetch';

const setlist: SfmSetlist = {
  id: 'abc123',
  eventDate: '05-09-2026',
  artist: { mbid: 'artist-1', name: 'The Paper Lanterns' },
  venue: { name: 'Pretend Pavilion', city: { name: 'Vancouver', country: { code: 'CA', name: 'Canada' } } },
  tour: { name: 'Low Orbit Tour' },
  url: 'https://www.setlist.fm/setlist/x/abc123.html',
  sets: {
    set: [
      {
        song: [
          { name: 'Countdown', tape: true },
          { name: 'Low Orbit' },
          { name: '' },
          { name: 'Velvet Highway', cover: { mbid: 'mbid-ms', name: 'Marigold Static' } },
          { name: 'Satellite Heart', with: { mbid: '', name: 'Juniper Vale' } },
        ],
      },
      { encore: 1, song: [{ name: 'Splashdown' }] },
    ],
  },
};

describe('setlist.fm mapping', () => {
  it('converts dates', () => {
    expect(toIsoDate('05-09-2026')).toBe('2026-09-05');
  });

  it('maps sets, tapes, covers, guests and encores', () => {
    const show = mapSetlist(setlist);
    expect(show.eventDate).toBe('2026-09-05');
    expect(show.country).toBe('CA');
    expect(show.songs.map((s) => s.rawTitle)).toEqual(['Countdown', 'Low Orbit', 'Velvet Highway', 'Satellite Heart', 'Splashdown']);
    expect(show.songs.map((s) => s.position)).toEqual([0, 1, 2, 3, 4]);
    expect(show.songs[0]?.isTape).toBe(true);
    expect(show.songs[2]?.coverOf).toEqual({ mbid: 'mbid-ms', name: 'Marigold Static' });
    expect(show.songs[3]?.withArtist).toEqual({ mbid: undefined, name: 'Juniper Vale' });
    expect(show.songs[4]).toMatchObject({ isEncore: true, setIndex: 1 });
    expect(show.isFestival).toBe(false);
  });

  it('detects festivals heuristically', () => {
    expect(isLikelyFestival({ ...setlist, venue: { name: 'Driftwood Festival Grounds' } }, 20)).toBe(true);
    expect(isLikelyFestival({ ...setlist, tour: undefined }, 6)).toBe(true);
    expect(isLikelyFestival(setlist, 6)).toBe(false);
  });

  it('sends the API key header and treats 404 as no results', async () => {
    const seen: Headers[] = [];
    const client = new SetlistFmClient({
      apiKey: 'test-key',
      fetchImpl: async (_url, init) => {
        seen.push(new Headers(init?.headers));
        return new Response('{"code":404}', { status: 404 });
      },
    });
    expect(await client.searchArtists('Nobody')).toEqual([]);
    expect(seen[0]?.get('x-api-key')).toBe('test-key');
    expect(seen[0]?.get('accept')).toBe('application/json');
  });
});

describe('MusicBrainz album picking', () => {
  const recordings: MbRecording[] = [
    {
      id: 'rec-live',
      title: 'Low Orbit',
      releases: [
        {
          id: 'rel-live',
          title: 'Live at Nowhere',
          status: 'Official',
          date: '2024-01-01',
          'release-group': { id: 'rg-live', title: 'Live at Nowhere', 'primary-type': 'Album', 'secondary-types': ['Live'] },
        },
      ],
    },
    {
      id: 'rec-studio',
      title: 'Low Orbit',
      releases: [
        {
          id: 'rel-single',
          title: 'Low Orbit',
          status: 'Official',
          date: '2025-01-10',
          'release-group': { id: 'rg-single', title: 'Low Orbit', 'primary-type': 'Single' },
        },
        {
          id: 'rel-deluxe',
          title: 'Low Orbit (Deluxe)',
          status: 'Official',
          date: '2025-09-01',
          'release-group': { id: 'rg-album', title: 'Low Orbit', 'primary-type': 'Album' },
        },
        {
          id: 'rel-album',
          title: 'Low Orbit',
          status: 'Official',
          date: '2025-03-01',
          'release-group': { id: 'rg-album', title: 'Low Orbit', 'primary-type': 'Album' },
        },
      ],
    },
  ];

  it('prefers the earliest official studio album over singles and live albums', () => {
    expect(pickAlbumRelease(recordings)).toEqual({
      albumTitle: 'Low Orbit',
      releaseMbid: 'rel-album',
      releaseGroupMbid: 'rg-album',
      recordingMbid: 'rec-studio',
    });
  });

  it('returns undefined when only live/compilation releases exist', () => {
    expect(pickAlbumRelease(recordings.slice(0, 1))).toBeUndefined();
  });
});

describe('Ticketmaster mapping', () => {
  const headliner = { id: 'att-1', name: 'The Paper Lanterns' };
  const opener = { id: 'att-2', name: 'Harbor Moths', externalLinks: { musicbrainz: [{ id: 'mb-hm' }] } };
  const event = (id: string, date: string, extra: Partial<TmEvent> = {}): TmEvent => ({
    id,
    name: 'The Paper Lanterns: Low Orbit Tour',
    url: `https://example.com/${id}`,
    dates: { start: { localDate: date }, status: { code: 'onsale' } },
    _embedded: {
      venues: [{ name: 'Fictional Hall', city: { name: 'Portland' }, country: { countryCode: 'US' } }],
      attractions: [headliner, opener],
    },
    ...extra,
  });

  it('builds a tour with upcoming dates and openers, skipping cancelled shows', () => {
    const { tour, openers } = mapTour(headliner, 'artist-1', [
      event('e1', '2027-01-10'),
      event('e2', '2027-01-12', { dates: { start: { localDate: '2027-01-12' }, status: { code: 'cancelled' } } }),
    ]);
    expect(tour.isActive).toBe(true);
    expect(tour.upcomingDates).toEqual([
      { date: '2027-01-10', venue: 'Fictional Hall', city: 'Portland', country: 'US', ticketUrl: 'https://example.com/e1' },
    ]);
    expect(openers).toEqual([{ name: 'Harbor Moths', mbid: 'mb-hm' }]);
  });

  it('marks a tour inactive without events', () => {
    expect(mapTour(headliner, 'artist-1', []).tour.isActive).toBe(false);
  });
});

describe('RateLimiter', () => {
  it('spaces task starts by the minimum interval', async () => {
    const limiter = new RateLimiter(30);
    const starts: number[] = [];
    await Promise.all([1, 2, 3].map(() => limiter.schedule(async () => starts.push(Date.now()))));
    expect((starts[2] as number) - (starts[0] as number)).toBeGreaterThanOrEqual(55);
  });
});
