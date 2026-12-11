import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getEnv, requireEnv } from '@/lib/config/env';
import { clearOAuthPending, readOAuthPending, setSpotifyTokens } from '@/lib/auth/session';
import { errorResponse } from '@/lib/http/responses';
import { getSpotifyProvider } from '@/lib/providers';

/** GET /api/auth/spotify/callback?code=...&state=... (Spotify redirects here). */
export async function GET(req: NextRequest) {
  try {
    const { SESSION_SECRET } = requireEnv(['SESSION_SECRET']);
    const base = getEnv().APP_BASE_URL ?? req.nextUrl.origin;
    const pending = readOAuthPending(req, SESSION_SECRET);
    const params = req.nextUrl.searchParams;

    const done = (status: 'connected' | 'error' | 'denied') => {
      const url = new URL(pending?.returnTo ?? '/', base);
      url.searchParams.set('spotify', status);
      const res = NextResponse.redirect(url);
      clearOAuthPending(res);
      return res;
    };

    if (params.get('error')) return done('denied');
    const code = params.get('code');
    const state = params.get('state') ?? '';
    if (!pending || !code || !sameString(state, pending.state)) return done('error');

    const tokens = await getSpotifyProvider().exchangeCode(code, pending.verifier);
    const res = done('connected');
    setSpotifyTokens(res, tokens, SESSION_SECRET);
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

function sameString(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
