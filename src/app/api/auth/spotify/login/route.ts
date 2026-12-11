import { NextResponse, type NextRequest } from 'next/server';
import { requireEnv } from '@/lib/config/env';
import { safeReturnTo } from '@/lib/auth/cookies';
import { codeChallengeS256, generateCodeVerifier, generateState } from '@/lib/auth/pkce';
import { setOAuthPending } from '@/lib/auth/session';
import { errorResponse } from '@/lib/http/responses';
import { getSpotifyProvider } from '@/lib/providers';

/**
 * GET /api/auth/spotify/login?returnTo=/artist/...
 * Starts Authorization Code + PKCE: the verifier and state live in a short-lived
 * HMAC-signed httpOnly cookie, scoped to /api/auth/spotify.
 */
export async function GET(req: NextRequest) {
  try {
    const { SESSION_SECRET } = requireEnv(['SESSION_SECRET']);
    const provider = getSpotifyProvider();
    const verifier = generateCodeVerifier();
    const state = generateState();
    const returnTo = safeReturnTo(req.nextUrl.searchParams.get('returnTo'));

    const res = NextResponse.redirect(provider.getAuthorizeUrl({ state, codeChallenge: codeChallengeS256(verifier) }));
    setOAuthPending(res, { state, verifier, returnTo }, SESSION_SECRET);
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}
