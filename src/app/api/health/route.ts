import { NextResponse } from 'next/server';
import { getEnv, isConfigured } from '@/lib/config/env';
import { getPool } from '@/lib/db/client';

export const dynamic = 'force-dynamic';

/** Liveness + configuration overview. Never exposes secret values. */
export async function GET() {
  let database: 'ok' | 'not_configured' | 'unreachable' = 'not_configured';
  if (getEnv().DATABASE_URL) {
    try {
      await getPool().query('SELECT 1');
      database = 'ok';
    } catch {
      database = 'unreachable';
    }
  }

  const checks = {
    database,
    setlistfm: isConfigured(['SETLISTFM_API_KEY']),
    musicbrainz: isConfigured(['MUSICBRAINZ_USER_AGENT']),
    ticketmaster: isConfigured(['TICKETMASTER_API_KEY']),
    spotify: isConfigured(['SPOTIFY_CLIENT_ID', 'SPOTIFY_REDIRECT_URI', 'SESSION_SECRET']),
    appleMusic: false, // TODO(milestone-apple-music)
  };
  const status = database === 'unreachable' ? 'degraded' : 'ok';
  return NextResponse.json({ status, checks }, { status: status === 'ok' ? 200 : 503 });
}
