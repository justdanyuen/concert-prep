import { NextResponse, type NextRequest } from 'next/server';
import { requireEnv } from '@/lib/config/env';
import { errorResponse, jsonError } from '@/lib/http/responses';
import { SetlistFmClient } from '@/lib/sources/setlistfm';

/**
 * GET /api/artists/search?q=name -> { artists: Artist[] }
 * TODO(milestone-2): flag artists that are touring / already ingested.
 */
export async function GET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams.get('q')?.trim() ?? '';
    if (q.length < 2) return jsonError(400, 'invalid_request', 'Query must be at least 2 characters.');
    if (q.length > 100) return jsonError(400, 'invalid_request', 'Query is too long.');

    const { SETLISTFM_API_KEY } = requireEnv(['SETLISTFM_API_KEY']);
    const client = new SetlistFmClient({ apiKey: SETLISTFM_API_KEY });
    const artists = (await client.searchArtists(q)).slice(0, 10);
    return NextResponse.json({ artists }, { headers: { 'Cache-Control': 'public, max-age=300' } });
  } catch (err) {
    return errorResponse(err);
  }
}
