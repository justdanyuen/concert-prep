/**
 * Apple Music provider — stub.
 *
 * TODO(milestone-apple-music): implement with MusicKit.
 *  1. Developer token: sign an ES256 JWT server-side with the .p8 private key
 *     (APPLE_MUSIC_PRIVATE_KEY), header { alg: 'ES256', kid: APPLE_MUSIC_KEY_ID },
 *     claims { iss: APPLE_MUSIC_TEAM_ID, iat, exp (<= 6 months) }. node:crypto
 *     can sign with `crypto.sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' })`,
 *     so no JWT dependency is needed. Cache it until shortly before exp.
 *  2. User token: Apple has no OAuth redirect; the browser runs MusicKit JS
 *     (`MusicKit.configure({ developerToken })` then `authorize()`), which
 *     returns a Music-User-Token. POST it to an API route and seal it in a
 *     cookie like the Spotify tokens. getAuthorizeUrl/exchangeCode therefore
 *     do not map 1:1 and the interface may need a "client-side auth" variant.
 *  3. Search: GET https://api.music.apple.com/v1/catalog/{storefront}/search
 *     ?types=songs&term=... (storefront from GET /v1/me/storefront).
 *  4. Create: POST /v1/me/library/playlists with
 *     { attributes: { name, description }, relationships: { tracks: { data: [{ id, type: 'songs' }] } } }.
 *  5. Add: POST /v1/me/library/playlists/{id}/tracks.
 */
import type { ProviderTrack } from '@/lib/types';
import {
  NotImplementedError,
  type CreatedPlaylist,
  type OAuthTokens,
  type ResolvedTrack,
  type StreamingProvider,
  type TrackQuery,
} from './types';

export class AppleMusicProvider implements StreamingProvider {
  readonly id = 'apple-music' as const;
  readonly displayName = 'Apple Music';

  searchTrack(_query: TrackQuery, _token: string): Promise<ProviderTrack[]> {
    return Promise.reject(new NotImplementedError('Apple Music search'));
  }
  resolveTracks(_queries: readonly TrackQuery[], _token: string): Promise<ResolvedTrack[]> {
    return Promise.reject(new NotImplementedError('Apple Music track resolution'));
  }
  getAuthorizeUrl(): string {
    throw new NotImplementedError('Apple Music authorization');
  }
  exchangeCode(): Promise<OAuthTokens> {
    return Promise.reject(new NotImplementedError('Apple Music token exchange'));
  }
  createPlaylist(): Promise<CreatedPlaylist> {
    return Promise.reject(new NotImplementedError('Apple Music playlist creation'));
  }
  addTracks(): Promise<void> {
    return Promise.reject(new NotImplementedError('Apple Music add tracks'));
  }
}
