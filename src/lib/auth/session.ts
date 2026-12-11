/** Cookie plumbing for the Spotify OAuth flow, shared by the auth and export routes. */
import type { NextRequest, NextResponse } from 'next/server';
import type { OAuthTokens } from '@/lib/providers/types';
import { getEnv } from '@/lib/config/env';
import { COOKIE_NAMES, sealValue, signValue, unsealValue, verifyValue } from './cookies';

export const OAUTH_COOKIE_TTL_MS = 10 * 60 * 1000;
export const TOKEN_COOKIE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface OAuthPending {
  state: string;
  verifier: string;
  returnTo: string;
}

function baseCookie(maxAgeMs: number, path = '/') {
  return {
    httpOnly: true,
    secure: getEnv().NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path,
    maxAge: Math.floor(maxAgeMs / 1000),
  };
}

export function setOAuthPending(res: NextResponse, value: OAuthPending, secret: string) {
  res.cookies.set(COOKIE_NAMES.oauth, signValue(value, secret, OAUTH_COOKIE_TTL_MS), baseCookie(OAUTH_COOKIE_TTL_MS, '/api/auth/spotify'));
}

export function readOAuthPending(req: NextRequest, secret: string): OAuthPending | undefined {
  return verifyValue<OAuthPending>(req.cookies.get(COOKIE_NAMES.oauth)?.value, secret);
}

export function clearOAuthPending(res: NextResponse) {
  res.cookies.set(COOKIE_NAMES.oauth, '', { ...baseCookie(0, '/api/auth/spotify'), maxAge: 0 });
}

export function setSpotifyTokens(res: NextResponse, tokens: OAuthTokens, secret: string) {
  res.cookies.set(COOKIE_NAMES.spotify, sealValue(tokens, secret, TOKEN_COOKIE_TTL_MS), baseCookie(TOKEN_COOKIE_TTL_MS));
}

export function readSpotifyTokens(req: NextRequest, secret: string): OAuthTokens | undefined {
  return unsealValue<OAuthTokens>(req.cookies.get(COOKIE_NAMES.spotify)?.value, secret);
}
