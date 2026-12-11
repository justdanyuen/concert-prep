import { NextResponse, type NextRequest } from 'next/server';
import { exportRequestSchema, type ExportResponse, type PreviewItem } from '@/lib/api/schemas';
import { isConfigured, requireEnv } from '@/lib/config/env';
import { readSpotifyTokens, setSpotifyTokens } from '@/lib/auth/session';
import { getProviderMappings, mappingKey, saveProviderMapping } from '@/lib/db/repositories';
import { errorResponse, jsonError } from '@/lib/http/responses';
import { titleKey } from '@/lib/processing/normalize';
import { getSpotifyProvider } from '@/lib/providers';
import type { TrackQuery } from '@/lib/providers/types';

/** Refresh a minute early so a token can't expire mid-export. */
const EXPIRY_SKEW_MS = 60_000;

/**
 * POST /api/playlists/export
 * Body: { playlistName, description?, items: PreviewItem[] }
 * Resolves items on Spotify (using the DB mapping cache when available),
 * creates a private playlist and adds the matched tracks.
 * 401 with `loginUrl` when the user has not connected Spotify yet.
 */
export async function POST(req: NextRequest) {
  try {
    const { SESSION_SECRET } = requireEnv(['SESSION_SECRET']);
    const provider = getSpotifyProvider();
    const body = exportRequestSchema.parse(await req.json().catch(() => ({})));

    let tokens = readSpotifyTokens(req, SESSION_SECRET);
    let refreshed = false;
    if (tokens && tokens.expiresAt - EXPIRY_SKEW_MS < Date.now()) {
      tokens = tokens.refreshToken ? await provider.refresh(tokens.refreshToken).catch(() => undefined) : undefined;
      refreshed = Boolean(tokens);
    }
    if (!tokens) {
      return jsonError(401, 'not_connected', 'Connect Spotify first.', { loginUrl: '/api/auth/spotify/login' });
    }

    const resolved = await resolveWithCache(body.items, (qs) => provider.resolveTracks(qs, tokens.accessToken));
    const uris = resolved.flatMap((r) => (r.uri ? [r.uri] : []));
    const playlist = await provider.createPlaylist(tokens.accessToken, {
      name: body.playlistName,
      description: body.description ?? 'Made with concert-prep. Setlist data from setlist.fm.',
    });
    await provider.addTracks(tokens.accessToken, playlist.id, uris);

    const result: ExportResponse = {
      playlistUrl: playlist.url,
      matched: uris.length,
      unmatched: resolved.filter((r) => !r.uri).map((r) => r.item),
    };
    const res = NextResponse.json(result);
    if (refreshed) setSpotifyTokens(res, tokens, SESSION_SECRET);
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Look items up in provider_track_mappings first (if a DB is configured),
 * search the rest, and write new results back. DB failures never block export.
 */
async function resolveWithCache(
  items: PreviewItem[],
  search: (qs: TrackQuery[]) => ReturnType<ReturnType<typeof getSpotifyProvider>['resolveTracks']>,
): Promise<{ item: PreviewItem; uri: string | null }[]> {
  const useDb = isConfigured(['DATABASE_URL']);
  const cached = useDb ? await getProviderMappings('spotify', items).catch(() => new Map()) : new Map();
  const keyOf = (i: PreviewItem) => mappingKey(titleKey(i.title), i.artistName.toLowerCase());

  const misses = items.filter((i) => !cached.has(keyOf(i)));
  const fresh = await search(misses);
  const freshByKey = new Map(fresh.map((r) => [keyOf(r.query as PreviewItem), r]));
  if (useDb) {
    await Promise.all(
      fresh.map((r) => saveProviderMapping('spotify', r.query, r.match, r.score).catch(() => undefined)),
    );
  }

  return items.map((item) => {
    const hit = cached.get(keyOf(item));
    if (hit) return { item, uri: hit.uri };
    return { item, uri: freshByKey.get(keyOf(item))?.match?.uri ?? null };
  });
}
