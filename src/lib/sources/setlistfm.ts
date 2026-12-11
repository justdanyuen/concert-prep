/**
 * setlist.fm REST API client (https://api.setlist.fm/docs/1.0/index.html).
 *
 * Terms: non-commercial use, attribute setlist.fm and link back to each
 * setlist (we keep Show.sourceUrl for that). Standard keys allow roughly
 * 2 requests/second and 1440/day, so the limiter is conservative.
 */
import type { Artist, Mbid, PerformedSong, Show } from '@/lib/types';
import { fetchJson, HttpError, RateLimiter, type FetchLike } from '@/lib/http/fetch';

const BASE_URL = 'https://api.setlist.fm/rest/1.0';
const limiter = new RateLimiter(600);

/* ---- Raw API shapes (only the fields we use) ---- */

interface SfmArtist {
  mbid: string;
  name: string;
  disambiguation?: string;
  url?: string;
}

interface SfmSong {
  name?: string;
  tape?: boolean;
  info?: string;
  cover?: SfmArtist;
  with?: SfmArtist;
}

interface SfmSet {
  name?: string;
  encore?: number;
  song?: SfmSong[];
}

export interface SfmSetlist {
  id: string;
  eventDate: string; // dd-MM-yyyy
  artist: SfmArtist;
  venue?: { name?: string; city?: { name?: string; country?: { code?: string; name?: string } } };
  tour?: { name?: string };
  sets?: { set?: SfmSet[] };
  info?: string;
  url: string;
}

interface SfmPage {
  itemsPerPage: number;
  page: number;
  total: number;
}
type SfmArtistsPage = SfmPage & { artist?: SfmArtist[] };
type SfmSetlistsPage = SfmPage & { setlist?: SfmSetlist[] };

/* ---- Pure mapping (unit-testable) ---- */

/** setlist.fm dates are dd-MM-yyyy; we store ISO yyyy-mm-dd. */
export function toIsoDate(sfmDate: string): string {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(sfmDate);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : sfmDate;
}

const FESTIVAL_PATTERN = /\b(festival|fest|festivál|festiwal|open air|openair|fair|weekend|jamboree|carnival)\b/i;

/**
 * Heuristic: setlist.fm has no festival flag, so look at venue name, tour
 * name and info text, and treat very short untoured sets as festival slots.
 * TODO(milestone-2): cross-check with Ticketmaster event classification.
 */
export function isLikelyFestival(s: SfmSetlist, songCount: number): boolean {
  const haystack = [s.venue?.name, s.tour?.name, s.info].filter(Boolean).join(' ');
  if (FESTIVAL_PATTERN.test(haystack)) return true;
  return !s.tour?.name && songCount > 0 && songCount <= 8;
}

export function mapSetlist(s: SfmSetlist): Show {
  const sets = s.sets?.set ?? [];
  const songs: PerformedSong[] = [];
  sets.forEach((set, setIndex) => {
    for (const song of set.song ?? []) {
      // Empty names are placeholders for unknown songs.
      if (!song.name?.trim()) continue;
      songs.push({
        rawTitle: song.name.trim(),
        coverOf: song.cover ? { mbid: song.cover.mbid || undefined, name: song.cover.name } : undefined,
        withArtist: song.with ? { mbid: song.with.mbid || undefined, name: song.with.name } : undefined,
        isTape: Boolean(song.tape),
        setIndex,
        isEncore: Boolean(set.encore && set.encore > 0),
        position: songs.length,
      });
    }
  });

  return {
    id: s.id,
    artistMbid: s.artist.mbid,
    eventDate: toIsoDate(s.eventDate),
    tourName: s.tour?.name || undefined,
    venue: s.venue?.name ?? 'Unknown venue',
    city: s.venue?.city?.name ?? '',
    country: s.venue?.city?.country?.code ?? '',
    isFestival: isLikelyFestival(s, songs.filter((x) => !x.isTape).length),
    songs,
    sourceUrl: s.url,
  };
}

export function mapArtist(a: SfmArtist): Artist {
  return { mbid: a.mbid, name: a.name, disambiguation: a.disambiguation || undefined, sourceUrl: a.url };
}

/* ---- Client ---- */

export interface SetlistFmClientOptions {
  apiKey: string;
  fetchImpl?: FetchLike;
}

export class SetlistFmClient {
  constructor(private readonly opts: SetlistFmClientOptions) {}

  private get<T>(path: string, params: Record<string, string | number>): Promise<T> {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    return fetchJson<T>(url.toString(), {
      headers: { 'x-api-key': this.opts.apiKey, Accept: 'application/json', 'Accept-Language': 'en' },
      limiter,
      fetchImpl: this.opts.fetchImpl,
    });
  }

  async searchArtists(name: string, page = 1): Promise<Artist[]> {
    try {
      const res = await this.get<SfmArtistsPage>('/search/artists', { artistName: name, p: page, sort: 'relevance' });
      return (res.artist ?? []).filter((a) => a.mbid).map(mapArtist);
    } catch (err) {
      // setlist.fm answers 404 for "no results".
      if (err instanceof HttpError && err.status === 404) return [];
      throw err;
    }
  }

  async getArtist(mbid: Mbid): Promise<Artist> {
    return mapArtist(await this.get<SfmArtist>(`/artist/${encodeURIComponent(mbid)}`, {}));
  }

  /** One page (20 setlists, newest first). Empty setlists are kept; callers filter. */
  async getArtistSetlists(mbid: Mbid, page = 1): Promise<{ shows: Show[]; total: number }> {
    try {
      const res = await this.get<SfmSetlistsPage>(`/artist/${encodeURIComponent(mbid)}/setlists`, { p: page });
      return { shows: (res.setlist ?? []).map(mapSetlist), total: res.total };
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return { shows: [], total: 0 };
      throw err;
    }
  }

  /**
   * Recent shows that actually have songs listed, newest first.
   * Stops after `maxPages` or once shows are older than `sinceIso`.
   */
  async getRecentShows(mbid: Mbid, opts: { maxPages?: number; sinceIso?: string } = {}): Promise<Show[]> {
    const { maxPages = 3, sinceIso } = opts;
    const out: Show[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const { shows, total } = await this.getArtistSetlists(mbid, page);
      for (const s of shows) {
        if (sinceIso && s.eventDate < sinceIso) return out;
        if (s.songs.some((x) => !x.isTape)) out.push(s);
      }
      if (page * 20 >= total || shows.length === 0) break;
    }
    return out;
  }
}
