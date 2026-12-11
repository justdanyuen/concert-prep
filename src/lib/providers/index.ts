/**
 * Provider registry. Providers are built lazily from env so importing this
 * module never requires keys; asking for an unconfigured provider throws
 * MissingConfigError (-> 503 in route handlers).
 */
import type { StreamingProviderId } from '@/lib/types';
import { requireEnv, getEnv } from '@/lib/config/env';
import { AppleMusicProvider } from './apple-music';
import { SpotifyProvider } from './spotify';
import type { StreamingProvider } from './types';

export type { StreamingProvider } from './types';

export function getSpotifyProvider(): SpotifyProvider {
  const env = requireEnv(['SPOTIFY_CLIENT_ID', 'SPOTIFY_REDIRECT_URI']);
  return new SpotifyProvider({
    clientId: env.SPOTIFY_CLIENT_ID,
    redirectUri: env.SPOTIFY_REDIRECT_URI,
    clientSecret: getEnv().SPOTIFY_CLIENT_SECRET,
  });
}

const factories: Record<StreamingProviderId, () => StreamingProvider> = {
  spotify: getSpotifyProvider,
  'apple-music': () => new AppleMusicProvider(),
};

export function getProvider(id: StreamingProviderId): StreamingProvider {
  return factories[id]();
}

export const PROVIDER_IDS = Object.keys(factories) as StreamingProviderId[];
