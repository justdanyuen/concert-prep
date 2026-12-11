/**
 * MusicBrainz web service client (https://musicbrainz.org/doc/MusicBrainz_API).
 *
 * Rules we must follow: at most 1 request/second per client IP, and a
 * meaningful User-Agent ("App/version ( contact )"), otherwise requests get
 * throttled or blocked. The limiter below is process-wide.
 */
import type { AlbumRef, AlbumTracklist, Mbid } from '@/lib/types';
import { fetchJson, RateLimiter, type FetchLike } from '@/lib/http/fetch';

const BASE_URL = 'https://musicbrainz.org/ws/2';
const limiter = new RateLimiter(1100);

/* ---- Raw API shapes ---- */

export interface MbReleaseGroup {
  id: string;
  title: string;
  'primary-type'?: string | null;
  'secondary-types'?: string[];
  'first-release-date'?: string;
}

export interface MbRelease {
  id: string;
  title: string;
  status?: string;
  date?: string;
  'release-group'?: MbReleaseGroup;
  media?: { position?: number; tracks?: { title: string; position?: number; recording?: { id: string; title: string } }[] }[];
}

export interface MbRecording {
  id: string;
  title: string;
  score?: number;
  releases?: MbRelease[];
}

/* ---- Pure helpers (unit-testable) ---- */

/** Studio album = primary type Album with no secondary types (Live, Compilation, ...). */
export function isStudioAlbum(rg: MbReleaseGroup | undefined): boolean {
  return Boolean(rg && rg['primary-type'] === 'Album' && (rg['secondary-types'] ?? []).length === 0);
}

/**
 * Choose the album a recording "belongs to": the earliest official studio
 * album release across all matching recordings. Falls back to EPs/singles
 * when no album exists (common for brand-new songs).
 */
export function pickAlbumRelease(recordings: readonly MbRecording[]): AlbumRef | undefined {
  const candidates = recordings.flatMap((rec) =>
    (rec.releases ?? [])
      .filter((r) => (r.status ?? 'Official') === 'Official' && r['release-group'])
      .map((r) => ({ rec, r, rg: r['release-group'] as MbReleaseGroup })),
  );
  const rank = (rg: MbReleaseGroup) => (isStudioAlbum(rg) ? 0 : rg['primary-type'] === 'EP' ? 1 : rg['primary-type'] === 'Single' ? 2 : 3);
  candidates.sort(
    (a, b) => rank(a.rg) - rank(b.rg) || (a.r.date || '9999').localeCompare(b.r.date || '9999'),
  );
  const best = candidates[0];
  if (!best || rank(best.rg) === 3) return undefined;
  return {
    albumTitle: best.rg.title,
    releaseMbid: best.r.id,
    releaseGroupMbid: best.rg.id,
    recordingMbid: best.rec.id,
  };
}

/** Lucene query escaping for the search endpoint. */
export function escapeLucene(value: string): string {
  return value.replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');
}

/* ---- Client ---- */

export interface MusicBrainzClientOptions {
  userAgent: string;
  fetchImpl?: FetchLike;
}

export class MusicBrainzClient {
  constructor(private readonly opts: MusicBrainzClientOptions) {}

  private get<T>(path: string, params: Record<string, string | number>): Promise<T> {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    url.searchParams.set('fmt', 'json');
    return fetchJson<T>(url.toString(), {
      headers: { 'User-Agent': this.opts.userAgent, Accept: 'application/json' },
      limiter,
      timeoutMs: 15_000,
      fetchImpl: this.opts.fetchImpl,
    });
  }

  /** Search recordings of `title` by the artist and resolve the album it appears on. */
  async findAlbumForSong(artistMbid: Mbid, title: string): Promise<AlbumRef | undefined> {
    const query = `recording:"${escapeLucene(title)}" AND arid:${artistMbid}`;
    const res = await this.get<{ recordings?: MbRecording[] }>('/recording', { query, limit: 15 });
    // Only trust high-scoring matches; search is fuzzy.
    const good = (res.recordings ?? []).filter((r) => (r.score ?? 100) >= 85);
    return pickAlbumRelease(good);
  }

  /** Studio albums of an artist, newest first. */
  async getStudioAlbums(artistMbid: Mbid): Promise<MbReleaseGroup[]> {
    const res = await this.get<{ 'release-groups'?: MbReleaseGroup[] }>('/release-group', {
      artist: artistMbid,
      type: 'album',
      limit: 100,
    });
    return (res['release-groups'] ?? [])
      .filter(isStudioAlbum)
      .sort((a, b) => (b['first-release-date'] ?? '').localeCompare(a['first-release-date'] ?? ''));
  }

  /**
   * Tracklist of a release group (album), read from its earliest official
   * release. Used to find deep cuts: album tracks that are not on the setlist.
   */
  async getReleaseGroupTracklist(
    releaseGroupMbid: Mbid,
    artist: { name: string; mbid?: Mbid },
  ): Promise<AlbumTracklist | undefined> {
    const res = await this.get<{ releases?: MbRelease[] }>('/release', {
      'release-group': releaseGroupMbid,
      status: 'official',
      inc: 'recordings+release-groups',
      limit: 10,
    });
    const releases = (res.releases ?? [])
      .filter((r) => r.media?.some((m) => (m.tracks ?? []).length > 0))
      .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    const release = releases[0];
    if (!release) return undefined;

    return {
      albumTitle: release['release-group']?.title ?? release.title,
      artistName: artist.name,
      artistMbid: artist.mbid,
      releaseMbid: release.id,
      releaseGroupMbid,
      tracks: (release.media ?? []).flatMap((m) =>
        (m.tracks ?? []).map((t) => ({ title: t.title, recordingMbid: t.recording?.id })),
      ),
    };
  }
}
