/**
 * Streaming provider abstraction. Each provider (Spotify, Apple Music, ...)
 * implements this so the export flow stays provider-agnostic.
 */
import type { ProviderTrack, StreamingProviderId } from '@/lib/types';

export interface TrackQuery {
  title: string;
  artistName: string;
  albumTitle?: string;
}

export interface ResolvedTrack {
  query: TrackQuery;
  /** Best candidate, or null when nothing scored above the threshold. */
  match: ProviderTrack | null;
  /** 0..1 fuzzy match score of `match`. */
  score: number;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  scope: string;
}

export interface AuthorizeParams {
  state: string;
  /** PKCE S256 challenge derived from the verifier kept server-side. */
  codeChallenge: string;
}

export interface CreatedPlaylist {
  id: string;
  url: string;
}

export interface StreamingProvider {
  readonly id: StreamingProviderId;
  readonly displayName: string;

  searchTrack(query: TrackQuery, accessToken: string): Promise<ProviderTrack[]>;
  /** Search each query and keep the best fuzzy match per query. */
  resolveTracks(queries: readonly TrackQuery[], accessToken: string): Promise<ResolvedTrack[]>;

  getAuthorizeUrl(params: AuthorizeParams): string;
  exchangeCode(code: string, codeVerifier: string): Promise<OAuthTokens>;

  createPlaylist(
    accessToken: string,
    details: { name: string; description?: string; isPublic?: boolean },
  ): Promise<CreatedPlaylist>;
  addTracks(accessToken: string, playlistId: string, uris: readonly string[]): Promise<void>;
}

export class NotImplementedError extends Error {
  constructor(what: string) {
    super(`${what} is not implemented yet`);
    this.name = 'NotImplementedError';
  }
}
