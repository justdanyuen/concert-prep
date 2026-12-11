/**
 * Spotify Web API provider.
 *
 * Auth: Authorization Code with PKCE, scope `playlist-modify-private` only
 * (we only ever create private playlists). Uses search, create-playlist and
 * add-items endpoints; the deprecated recommendations / audio-features
 * endpoints are intentionally not used.
 *
 * Endpoint note: Spotify's 2026 Web API changes moved playlist creation to
 * `POST /me/playlists` and item insertion to `POST /playlists/{id}/items`.
 * If you are on an older app tier and these 404, the legacy equivalents are
 * `POST /users/{user_id}/playlists` and `POST /playlists/{id}/tracks`.
 */
import type { ProviderTrack } from '@/lib/types';
import { fetchJson, RateLimiter, type FetchLike } from '@/lib/http/fetch';
import { bestMatch } from './match';
import type {
  AuthorizeParams,
  CreatedPlaylist,
  OAuthTokens,
  ResolvedTrack,
  StreamingProvider,
  TrackQuery,
} from './types';

const ACCOUNTS_URL = 'https://accounts.spotify.com';
const API_URL = 'https://api.spotify.com/v1';
export const SPOTIFY_SCOPES = ['playlist-modify-private'] as const;
/** Spotify caps add-items requests at 100 URIs. */
const ADD_BATCH = 100;

// Spotify's limit is a rolling 30s window; spacing requests avoids most 429s.
const limiter = new RateLimiter(120);

interface SpotifyTrack {
  id: string;
  uri: string;
  name: string;
  duration_ms?: number;
  artists: { name: string }[];
  album?: { name: string };
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope: string;
}

export interface SpotifyConfig {
  clientId: string;
  /** Optional: with PKCE a secret is not required, but confidential apps may send it. */
  clientSecret?: string;
  redirectUri: string;
  fetchImpl?: FetchLike;
}

export function mapSpotifyTrack(t: SpotifyTrack): ProviderTrack {
  return {
    provider: 'spotify',
    id: t.id,
    uri: t.uri,
    title: t.name,
    artistName: t.artists.map((a) => a.name).join(', '),
    albumTitle: t.album?.name,
    durationMs: t.duration_ms,
  };
}

/** Spotify field filters: strip quotes so user text can't break the query. */
function field(name: string, value: string): string {
  return `${name}:"${value.replace(/"/g, '')}"`;
}

export class SpotifyProvider implements StreamingProvider {
  readonly id = 'spotify' as const;
  readonly displayName = 'Spotify';

  constructor(private readonly config: SpotifyConfig) {}

  private api<T>(path: string, accessToken: string, init: RequestInit = {}): Promise<T> {
    return fetchJson<T>(`${API_URL}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...init.headers },
      limiter,
      fetchImpl: this.config.fetchImpl,
    });
  }

  async searchTrack(query: TrackQuery, accessToken: string): Promise<ProviderTrack[]> {
    const q = `${field('track', query.title)} ${field('artist', query.artistName)}`;
    const params = new URLSearchParams({ q, type: 'track', limit: '10' });
    const res = await this.api<{ tracks?: { items: SpotifyTrack[] } }>(`/search?${params}`, accessToken);
    return (res.tracks?.items ?? []).map(mapSpotifyTrack);
  }

  async resolveTracks(queries: readonly TrackQuery[], accessToken: string): Promise<ResolvedTrack[]> {
    const out: ResolvedTrack[] = [];
    // Sequential on purpose: the limiter spaces requests, and order is preserved.
    for (const query of queries) {
      let candidates = await this.searchTrack(query, accessToken);
      if (candidates.length === 0) {
        // Field filters are strict; retry as a plain keyword search.
        const params = new URLSearchParams({ q: `${query.title} ${query.artistName}`, type: 'track', limit: '10' });
        const res = await this.api<{ tracks?: { items: SpotifyTrack[] } }>(`/search?${params}`, accessToken);
        candidates = (res.tracks?.items ?? []).map(mapSpotifyTrack);
      }
      out.push({ query, ...bestMatch(query, candidates) });
    }
    return out;
  }

  getAuthorizeUrl({ state, codeChallenge }: AuthorizeParams): string {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      scope: SPOTIFY_SCOPES.join(' '),
      redirect_uri: this.config.redirectUri,
      state,
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
    });
    return `${ACCOUNTS_URL}/authorize?${params}`;
  }

  private async token(body: Record<string, string>): Promise<OAuthTokens> {
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (this.config.clientSecret) {
      headers.Authorization = `Basic ${Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')}`;
    }
    const res = await fetchJson<TokenResponse>(`${ACCOUNTS_URL}/api/token`, {
      method: 'POST',
      headers,
      body: new URLSearchParams({ client_id: this.config.clientId, ...body }).toString(),
      retries: 1,
      fetchImpl: this.config.fetchImpl,
    });
    return {
      accessToken: res.access_token,
      refreshToken: res.refresh_token ?? body.refresh_token,
      expiresAt: Date.now() + res.expires_in * 1000,
      scope: res.scope,
    };
  }

  exchangeCode(code: string, codeVerifier: string): Promise<OAuthTokens> {
    return this.token({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.config.redirectUri,
      code_verifier: codeVerifier,
    });
  }

  refresh(refreshToken: string): Promise<OAuthTokens> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  async createPlaylist(
    accessToken: string,
    details: { name: string; description?: string; isPublic?: boolean },
  ): Promise<CreatedPlaylist> {
    const res = await this.api<{ id: string; external_urls?: { spotify?: string } }>('/me/playlists', accessToken, {
      method: 'POST',
      body: JSON.stringify({
        name: details.name,
        description: details.description ?? '',
        // Our scope only allows private playlists.
        public: details.isPublic ?? false,
      }),
    });
    return { id: res.id, url: res.external_urls?.spotify ?? `https://open.spotify.com/playlist/${res.id}` };
  }

  async addTracks(accessToken: string, playlistId: string, uris: readonly string[]): Promise<void> {
    for (let i = 0; i < uris.length; i += ADD_BATCH) {
      await this.api(`/playlists/${encodeURIComponent(playlistId)}/items`, accessToken, {
        method: 'POST',
        body: JSON.stringify({ uris: uris.slice(i, i + ADD_BATCH) }),
      });
    }
  }
}
