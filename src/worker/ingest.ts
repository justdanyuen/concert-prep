/**
 * Ingestion worker.
 *
 *   npm run worker:ingest -- --artist "Artist Name"
 *   npm run worker:ingest -- --mbid <musicbrainz-artist-id>
 *   npm run worker:ingest                      # every artist marked touring in the DB
 *
 * Pipeline per artist: setlist.fm shows -> current tour -> MusicBrainz album
 * lookups -> aggregate -> album tracklists (deep cuts, related artists) ->
 * store profile -> log ingestion_run. All upstream clients share process-wide
 * rate limiters, so artists are processed sequentially.
 *
 * TODO(milestone-2): move to a queue (REDIS_URL) so the web app can request
 * on-demand ingestion for artists that are not in the DB yet.
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import type { AlbumRef, Artist, DeepCutCatalog, Mbid, Tour } from '@/lib/types';
import { getEnv, requireEnv } from '@/lib/config/env';
import { SetlistFmClient } from '@/lib/sources/setlistfm';
import { MusicBrainzClient } from '@/lib/sources/musicbrainz';
import { TicketmasterClient } from '@/lib/sources/ticketmaster';
import { aggregateTour, selectCurrentTour } from '@/lib/processing/aggregate';
import { normalizeShowSongs } from '@/lib/processing/normalize';
import { closePool, withTransaction } from '@/lib/db/client';
import * as repo from '@/lib/db/repositories';

/** How far back to look for setlists. */
const LOOKBACK_DAYS = 540;
/** Cap MusicBrainz lookups per run (1 req/s => ~1 minute). */
const MAX_SONG_LOOKUPS = 60;
/** Albums to fetch tracklists for (by album weight). */
const MAX_ALBUMS = 5;
/** Related artists to fetch a tracklist for. */
const MAX_RELATED_ARTISTS = 3;

interface Clients {
  setlistfm: SetlistFmClient;
  musicbrainz: MusicBrainzClient;
  ticketmaster?: TicketmasterClient;
}

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(`[ingest] ${msg}${extra ? ` ${JSON.stringify(extra)}` : ''}`);
}

async function resolveArtist(clients: Clients, args: { artist?: string; mbid?: string }): Promise<Artist> {
  if (args.mbid) return (await repo.getArtist(args.mbid)) ?? clients.setlistfm.getArtist(args.mbid);
  const name = args.artist as string;
  const known = await repo.findArtistByName(name);
  if (known) return known;
  const results = await clients.setlistfm.searchArtists(name);
  const match = results.find((a) => a.name.toLowerCase() === name.toLowerCase()) ?? results[0];
  if (!match) throw new Error(`No setlist.fm artist found for "${name}"`);
  return match;
}

export async function ingestArtist(clients: Clients, artist: Artist): Promise<void> {
  const runId = await repo.startIngestionRun(null);
  const stats: Record<string, unknown> = {};
  let showsFetched = 0;
  try {
    // 1. Tour status + openers (optional source).
    let tmTour: { tour: Tour; openers: { name: string; mbid?: Mbid }[] } | undefined;
    if (clients.ticketmaster) {
      tmTour = await clients.ticketmaster.getTour(artist.name, artist.mbid).catch((err: unknown) => {
        log(`ticketmaster lookup failed for ${artist.name}: ${(err as Error).message}`);
        return undefined;
      });
    }

    // 2. Setlists for the current tour.
    const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
    const recent = await clients.setlistfm.getRecentShows(artist.mbid, { maxPages: 3, sinceIso: since });
    const shows = selectCurrentTour(recent);
    showsFetched = recent.length;
    stats.showsInTour = shows.length;
    log(`${artist.name}: ${recent.length} recent shows, ${shows.length} in current tour`);

    // 3. Album lookups via MusicBrainz, reusing what we already know.
    const albums = await repo.getKnownAlbums(artist.mbid);
    const songTitles = new Map<string, string>();
    for (const show of shows) {
      for (const p of normalizeShowSongs(show.songs)) if (!p.coverOf) songTitles.set(p.key, p.title);
    }
    let lookups = 0;
    for (const [key, title] of songTitles) {
      if (albums.has(key) || lookups >= MAX_SONG_LOOKUPS) continue;
      lookups++;
      const ref = await clients.musicbrainz.findAlbumForSong(artist.mbid, title).catch(() => undefined);
      if (ref) albums.set(key, ref);
    }
    stats.musicbrainzLookups = lookups;

    // 4. Aggregate.
    const profile = aggregateTour(artist, shows, {
      albumLookup: (key) => albums.get(key) as AlbumRef | undefined,
      openers: tmTour?.openers,
    });

    // 5. Tracklists: top albums by weight (falling back to latest studio albums),
    //    plus one album per related artist.
    const releaseGroups = new Map<string, string>(); // album title -> release group mbid
    for (const ref of albums.values()) if (ref.releaseGroupMbid) releaseGroups.set(ref.albumTitle, ref.releaseGroupMbid);
    let albumIds = profile.albumWeights
      .map((w) => releaseGroups.get(w.albumTitle))
      .filter((id): id is string => Boolean(id))
      .slice(0, MAX_ALBUMS);
    if (albumIds.length < 2) {
      const studio = await clients.musicbrainz.getStudioAlbums(artist.mbid);
      albumIds = [...new Set([...albumIds, ...studio.slice(0, 3).map((rg) => rg.id)])].slice(0, MAX_ALBUMS);
    }

    const catalog: DeepCutCatalog = [];
    for (const id of albumIds) {
      const tracklist = await clients.musicbrainz.getReleaseGroupTracklist(id, artist).catch(() => undefined);
      if (tracklist) catalog.push(tracklist);
    }
    for (const ra of profile.relatedArtists.filter((r) => r.mbid).slice(0, MAX_RELATED_ARTISTS)) {
      const latest = (await clients.musicbrainz.getStudioAlbums(ra.mbid as string).catch(() => []))[0];
      if (!latest) continue;
      const tracklist = await clients.musicbrainz
        .getReleaseGroupTracklist(latest.id, { name: ra.name, mbid: ra.mbid })
        .catch(() => undefined);
      if (tracklist) catalog.push(tracklist);
    }
    stats.catalogAlbums = catalog.length;

    // 6. Persist atomically.
    const tour: Tour = tmTour?.tour ?? {
      name: shows[0]?.tourName ?? `${artist.name} (untitled tour)`,
      artistMbid: artist.mbid,
      isActive: false,
    };
    await withTransaction(async (db) => {
      await repo.upsertArtist(artist, { isTouring: tour.isActive || undefined }, db);
      const tourId = await repo.upsertTour(tour, tmTour?.openers ?? [], db);
      await repo.upsertCanonicalSongs(
        artist.mbid,
        profile.songs.map((s) => ({ ...s.song, releaseGroupMbid: albums.get(s.song.key)?.releaseGroupMbid })),
        db,
      );
      await repo.upsertShows(shows, tourId, db);
      await repo.saveTourProfile(profile, catalog, tourId, db);
      await db.query('UPDATE ingestion_runs SET artist_mbid = $2 WHERE id = $1', [runId, artist.mbid]);
    });

    await repo.finishIngestionRun(runId, { status: 'succeeded', showsFetched, stats });
    log(`${artist.name}: stored profile`, { songs: profile.songs.length, ...stats });
  } catch (err) {
    await repo.finishIngestionRun(runId, { status: 'failed', showsFetched, error: (err as Error).message, stats });
    throw err;
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: { artist: { type: 'string' }, mbid: { type: 'string' } },
    allowPositionals: false,
  });

  const env = requireEnv(['SETLISTFM_API_KEY', 'MUSICBRAINZ_USER_AGENT', 'DATABASE_URL']);
  const tmKey = getEnv().TICKETMASTER_API_KEY;
  const clients: Clients = {
    setlistfm: new SetlistFmClient({ apiKey: env.SETLISTFM_API_KEY }),
    musicbrainz: new MusicBrainzClient({ userAgent: env.MUSICBRAINZ_USER_AGENT }),
    ticketmaster: tmKey ? new TicketmasterClient({ apiKey: tmKey }) : undefined,
  };
  if (!clients.ticketmaster) log('TICKETMASTER_API_KEY not set: skipping tour dates and openers');

  const artists =
    values.artist || values.mbid ? [await resolveArtist(clients, values)] : await repo.listTouringArtists();
  if (artists.length === 0) {
    log('no touring artists in the database; pass --artist or --mbid to add one');
    return 0;
  }

  let failures = 0;
  for (const artist of artists) {
    try {
      await ingestArtist(clients, artist);
    } catch (err) {
      failures++;
      console.error(`[ingest] ${artist.name} failed:`, err instanceof Error ? err.message : err);
    }
  }
  log(`done: ${artists.length - failures} succeeded, ${failures} failed`);
  return failures > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then(async (code) => {
      await closePool();
      process.exit(code);
    })
    .catch(async (err) => {
      console.error(err instanceof Error ? err.message : err);
      await closePool();
      process.exit(1);
    });
}
