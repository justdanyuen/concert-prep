/**
 * Data access used by the worker and API routes. Plain SQL, no ORM.
 * Every function accepts an optional `db` (pool or transaction client).
 */
import type pg from 'pg';
import type {
  Artist,
  CanonicalSong,
  DeepCutCatalog,
  Mbid,
  ProviderTrack,
  Show,
  StreamingProviderId,
  Tour,
  TourProfile,
} from '@/lib/types';
import { titleKey } from '@/lib/processing/normalize';
import { getPool } from './client';

type Db = Pick<pg.Pool, 'query'>;
const pool = (db?: Db): Db => db ?? getPool();

/* ---------------------------------- Artists --------------------------------- */

export async function upsertArtist(artist: Artist, opts: { isTouring?: boolean } = {}, db?: Db): Promise<void> {
  await pool(db).query(
    `INSERT INTO artists (mbid, name, disambiguation, source_url, is_touring)
     VALUES ($1, $2, $3, $4, COALESCE($5, false))
     ON CONFLICT (mbid) DO UPDATE SET
       name = EXCLUDED.name,
       disambiguation = EXCLUDED.disambiguation,
       source_url = COALESCE(EXCLUDED.source_url, artists.source_url),
       is_touring = COALESCE($5, artists.is_touring),
       updated_at = now()`,
    [artist.mbid, artist.name, artist.disambiguation ?? null, artist.sourceUrl ?? null, opts.isTouring ?? null],
  );
}

interface ArtistRow {
  mbid: string;
  name: string;
  disambiguation: string | null;
  source_url: string | null;
}
const toArtist = (r: ArtistRow): Artist => ({
  mbid: r.mbid,
  name: r.name,
  disambiguation: r.disambiguation ?? undefined,
  sourceUrl: r.source_url ?? undefined,
});

export async function getArtist(mbid: Mbid, db?: Db): Promise<Artist | undefined> {
  const { rows } = await pool(db).query<ArtistRow>('SELECT * FROM artists WHERE mbid = $1', [mbid]);
  return rows[0] ? toArtist(rows[0]) : undefined;
}

export async function findArtistByName(name: string, db?: Db): Promise<Artist | undefined> {
  const { rows } = await pool(db).query<ArtistRow>('SELECT * FROM artists WHERE lower(name) = lower($1) LIMIT 1', [name]);
  return rows[0] ? toArtist(rows[0]) : undefined;
}

export async function listTouringArtists(db?: Db): Promise<Artist[]> {
  const { rows } = await pool(db).query<ArtistRow>('SELECT * FROM artists WHERE is_touring ORDER BY name');
  return rows.map(toArtist);
}

/* ----------------------------------- Tours ---------------------------------- */

export async function upsertTour(
  tour: Tour,
  openers: { name: string; mbid?: Mbid }[] = [],
  db?: Db,
): Promise<number> {
  const { rows } = await pool(db).query<{ id: string }>(
    `INSERT INTO tours (artist_mbid, name, is_active, upcoming_dates, openers)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (artist_mbid, name) DO UPDATE SET
       is_active = EXCLUDED.is_active,
       upcoming_dates = EXCLUDED.upcoming_dates,
       openers = EXCLUDED.openers,
       updated_at = now()
     RETURNING id`,
    [tour.artistMbid, tour.name, tour.isActive, JSON.stringify(tour.upcomingDates ?? []), JSON.stringify(openers)],
  );
  return Number(rows[0]?.id);
}

/* --------------------------------- Shows ----------------------------------- */

/** Upsert shows and replace their setlist entries. Call inside a transaction. */
export async function upsertShows(shows: readonly Show[], tourId: number | null, db?: Db): Promise<void> {
  const q = pool(db);
  for (const s of shows) {
    await q.query(
      `INSERT INTO shows (id, artist_mbid, tour_id, tour_name, event_date, venue, city, country, is_festival, source_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         tour_id = EXCLUDED.tour_id, tour_name = EXCLUDED.tour_name, venue = EXCLUDED.venue,
         city = EXCLUDED.city, country = EXCLUDED.country, is_festival = EXCLUDED.is_festival,
         source_url = EXCLUDED.source_url, fetched_at = now()`,
      [s.id, s.artistMbid, tourId, s.tourName ?? null, s.eventDate, s.venue, s.city, s.country, s.isFestival, s.sourceUrl],
    );
    await q.query('DELETE FROM setlist_entries WHERE show_id = $1', [s.id]);
    for (const song of s.songs) {
      await q.query(
        `INSERT INTO setlist_entries (show_id, position, raw_title, canonical_song_id, set_index, is_encore, is_tape, cover_of, with_artist)
         VALUES ($1, $2, $3,
           (SELECT id FROM canonical_songs WHERE artist_mbid = $4 AND key = $5),
           $6, $7, $8, $9, $10)`,
        [
          s.id,
          song.position,
          song.rawTitle,
          s.artistMbid,
          titleKey(song.rawTitle),
          song.setIndex,
          song.isEncore,
          song.isTape,
          song.coverOf ? JSON.stringify(song.coverOf) : null,
          song.withArtist ? JSON.stringify(song.withArtist) : null,
        ],
      );
    }
  }
}

export async function upsertCanonicalSongs(
  artistMbid: Mbid,
  songs: readonly (CanonicalSong & { releaseGroupMbid?: Mbid })[],
  db?: Db,
): Promise<void> {
  const q = pool(db);
  for (const s of songs) {
    await q.query(
      `INSERT INTO canonical_songs (artist_mbid, key, title, performing_artist, is_cover, album_title, release_mbid, release_group_mbid, recording_mbid)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (artist_mbid, key) DO UPDATE SET
         title = EXCLUDED.title, performing_artist = EXCLUDED.performing_artist, is_cover = EXCLUDED.is_cover,
         album_title = COALESCE(EXCLUDED.album_title, canonical_songs.album_title),
         release_mbid = COALESCE(EXCLUDED.release_mbid, canonical_songs.release_mbid),
         release_group_mbid = COALESCE(EXCLUDED.release_group_mbid, canonical_songs.release_group_mbid),
         recording_mbid = COALESCE(EXCLUDED.recording_mbid, canonical_songs.recording_mbid),
         updated_at = now()`,
      [
        artistMbid,
        s.key,
        s.title,
        s.artistName,
        s.isCover,
        s.albumTitle ?? null,
        s.releaseMbid ?? null,
        s.releaseGroupMbid ?? null,
        s.recordingMbid ?? null,
      ],
    );
  }
}

/** Album refs already resolved for an artist, keyed by title key (skips repeat MusicBrainz lookups). */
export async function getKnownAlbums(
  artistMbid: Mbid,
  db?: Db,
): Promise<Map<string, { albumTitle: string; releaseMbid?: string; releaseGroupMbid?: string; recordingMbid?: string }>> {
  const { rows } = await pool(db).query<{
    key: string;
    album_title: string;
    release_mbid: string | null;
    release_group_mbid: string | null;
    recording_mbid: string | null;
  }>(
    `SELECT key, album_title, release_mbid, release_group_mbid, recording_mbid
     FROM canonical_songs WHERE artist_mbid = $1 AND album_title IS NOT NULL`,
    [artistMbid],
  );
  return new Map(
    rows.map((r) => [
      r.key,
      {
        albumTitle: r.album_title,
        releaseMbid: r.release_mbid ?? undefined,
        releaseGroupMbid: r.release_group_mbid ?? undefined,
        recordingMbid: r.recording_mbid ?? undefined,
      },
    ]),
  );
}

/* ------------------------------ Tour profiles ------------------------------ */

export async function saveTourProfile(
  profile: TourProfile,
  catalog: DeepCutCatalog,
  tourId: number | null,
  db?: Db,
): Promise<void> {
  await pool(db).query(
    `INSERT INTO tour_profiles (artist_mbid, tour_id, profile, deep_cut_catalog, shows_considered, computed_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (artist_mbid) DO UPDATE SET
       tour_id = EXCLUDED.tour_id, profile = EXCLUDED.profile, deep_cut_catalog = EXCLUDED.deep_cut_catalog,
       shows_considered = EXCLUDED.shows_considered, computed_at = now()`,
    [profile.artist.mbid, tourId, JSON.stringify(profile), JSON.stringify(catalog), profile.showsConsidered],
  );
}

export interface StoredProfile {
  profile: TourProfile;
  catalog: DeepCutCatalog;
  computedAt: string;
  tour?: Tour;
}

export async function getTourProfile(artistMbid: Mbid, db?: Db): Promise<StoredProfile | undefined> {
  const { rows } = await pool(db).query<{
    profile: TourProfile;
    deep_cut_catalog: DeepCutCatalog;
    computed_at: Date;
    tour_name: string | null;
    is_active: boolean | null;
    upcoming_dates: Tour['upcomingDates'] | null;
  }>(
    `SELECT p.profile, p.deep_cut_catalog, p.computed_at, t.name AS tour_name, t.is_active, t.upcoming_dates
     FROM tour_profiles p LEFT JOIN tours t ON t.id = p.tour_id
     WHERE p.artist_mbid = $1`,
    [artistMbid],
  );
  const r = rows[0];
  if (!r) return undefined;
  return {
    profile: r.profile,
    catalog: r.deep_cut_catalog,
    computedAt: r.computed_at.toISOString(),
    tour: r.tour_name
      ? { name: r.tour_name, artistMbid, isActive: Boolean(r.is_active), upcomingDates: r.upcoming_dates ?? [] }
      : undefined,
  };
}

/* ------------------------- Provider track mappings ------------------------- */

export interface TrackMapping {
  songKey: string;
  artistNameKey: string;
  trackId: string | null;
  uri: string | null;
  score: number | null;
}

export async function getProviderMappings(
  provider: StreamingProviderId,
  pairs: readonly { title: string; artistName: string }[],
  db?: Db,
): Promise<Map<string, TrackMapping>> {
  if (pairs.length === 0) return new Map();
  const songKeys = pairs.map((p) => titleKey(p.title));
  const artistKeys = pairs.map((p) => p.artistName.toLowerCase());
  const { rows } = await pool(db).query<{
    song_key: string;
    artist_name_key: string;
    provider_track_id: string | null;
    provider_uri: string | null;
    match_score: number | null;
  }>(
    `SELECT m.* FROM provider_track_mappings m
     JOIN unnest($2::text[], $3::text[]) AS q(song_key, artist_name_key)
       ON m.song_key = q.song_key AND m.artist_name_key = q.artist_name_key
     WHERE m.provider = $1`,
    [provider, songKeys, artistKeys],
  );
  return new Map(
    rows.map((r) => [
      mappingKey(r.song_key, r.artist_name_key),
      { songKey: r.song_key, artistNameKey: r.artist_name_key, trackId: r.provider_track_id, uri: r.provider_uri, score: r.match_score },
    ]),
  );
}

export const mappingKey = (songKey: string, artistNameKey: string) => `${artistNameKey}::${songKey}`;

export async function saveProviderMapping(
  provider: StreamingProviderId,
  query: { title: string; artistName: string },
  track: ProviderTrack | null,
  score: number,
  db?: Db,
): Promise<void> {
  await pool(db).query(
    `INSERT INTO provider_track_mappings (provider, song_key, artist_name_key, provider_track_id, provider_uri, match_score)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (provider, song_key, artist_name_key) DO UPDATE SET
       provider_track_id = EXCLUDED.provider_track_id, provider_uri = EXCLUDED.provider_uri,
       match_score = EXCLUDED.match_score, resolved_at = now()`,
    [provider, titleKey(query.title), query.artistName.toLowerCase(), track?.id ?? null, track?.uri ?? null, score],
  );
}

/* ------------------------------ Ingestion runs ----------------------------- */

export async function startIngestionRun(artistMbid: Mbid | null, db?: Db): Promise<number> {
  const { rows } = await pool(db).query<{ id: string }>(
    'INSERT INTO ingestion_runs (artist_mbid) VALUES ($1) RETURNING id',
    [artistMbid],
  );
  return Number(rows[0]?.id);
}

export async function finishIngestionRun(
  id: number,
  result: { status: 'succeeded' | 'failed'; showsFetched?: number; error?: string; stats?: Record<string, unknown> },
  db?: Db,
): Promise<void> {
  await pool(db).query(
    `UPDATE ingestion_runs SET finished_at = now(), status = $2, shows_fetched = $3, error = $4, stats = $5 WHERE id = $1`,
    [id, result.status, result.showsFetched ?? 0, result.error ?? null, JSON.stringify(result.stats ?? {})],
  );
}
