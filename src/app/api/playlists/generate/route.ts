import { randomInt } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { generateRequestSchema, type GenerateResponse } from '@/lib/api/schemas';
import { getTourProfile } from '@/lib/db/repositories';
import { errorResponse, jsonError } from '@/lib/http/responses';
import { buildPlaylist } from '@/lib/processing/playlist';

/**
 * POST /api/playlists/generate
 * Body: GenerateRequest. Reads the cached TourProfile from the DB (written by
 * the ingest worker) and builds a draft. The response deliberately omits each
 * item's `source` so the UI cannot reveal which songs are on the setlist.
 */
export async function POST(req: NextRequest) {
  try {
    const body = generateRequestSchema.parse(await req.json().catch(() => ({})));
    const stored = await getTourProfile(body.artistMbid);
    if (!stored) {
      return jsonError(404, 'not_ingested', 'No tour data for this artist yet.', {
        hint: 'Run `npm run worker:ingest -- --mbid <mbid>` to ingest it.',
      });
    }

    const seed = body.seed ?? randomInt(0, 2 ** 31);
    const draft = buildPlaylist(stored.profile, stored.catalog, { ...body, seed });

    const response: GenerateResponse = {
      artist: { mbid: stored.profile.artist.mbid, name: stored.profile.artist.name },
      tourName: stored.tour?.name,
      showsConsidered: stored.profile.showsConsidered,
      seed,
      generatedAt: draft.generatedAt,
      items: draft.items.map(({ title, artistName, albumTitle }) => ({ title, artistName, albumTitle })),
    };
    return NextResponse.json(response);
  } catch (err) {
    return errorResponse(err);
  }
}
