import { z } from 'zod';

/**
 * Environment configuration.
 *
 * Every variable is optional at parse time so `next build`, `npm test` and the
 * typechecker work on a fresh clone with no keys. Code that actually needs a
 * key calls `requireEnv([...])`, which throws `MissingConfigError`; route
 * handlers turn that into a 503 JSON response (see src/lib/http/responses.ts).
 */

const optionalString = z
  .string()
  .trim()
  .transform((v) => (v === '' ? undefined : v))
  .optional();

const optionalUrl = z
  .string()
  .trim()
  .transform((v) => (v === '' ? undefined : v))
  .pipe(z.url().optional())
  .optional();

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  // Data sources
  SETLISTFM_API_KEY: optionalString,
  TICKETMASTER_API_KEY: optionalString,
  /** MusicBrainz requires a meaningful User-Agent: "AppName/version ( contact )". */
  MUSICBRAINZ_USER_AGENT: optionalString,

  // Streaming providers
  SPOTIFY_CLIENT_ID: optionalString,
  SPOTIFY_CLIENT_SECRET: optionalString,
  SPOTIFY_REDIRECT_URI: optionalUrl,
  APPLE_MUSIC_TEAM_ID: optionalString,
  APPLE_MUSIC_KEY_ID: optionalString,
  APPLE_MUSIC_PRIVATE_KEY: optionalString,

  // Infrastructure
  DATABASE_URL: optionalString,
  REDIS_URL: optionalString,
  /** Used to sign/encrypt cookies. Must be at least 32 characters when set. */
  SESSION_SECRET: optionalString.pipe(z.string().min(32).optional()),
  APP_BASE_URL: optionalUrl,
});

export type Env = z.infer<typeof envSchema>;
export type EnvKey = Exclude<keyof Env, 'NODE_ENV'>;

/** Thrown when a feature needs configuration that is not present. */
export class MissingConfigError extends Error {
  readonly missing: EnvKey[];
  constructor(missing: EnvKey[]) {
    super(`Missing required configuration: ${missing.join(', ')}`);
    this.name = 'MissingConfigError';
    this.missing = missing;
  }
}

let cached: Env | undefined;

/** Lazily parse and cache process.env. Throws on *malformed* values only. */
export function getEnv(): Env {
  if (!cached) {
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw new Error(`Invalid environment configuration: ${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** Test helper: forget the cached parse so a changed process.env is re-read. */
export function resetEnvCache(): void {
  cached = undefined;
}

type RequiredEnv<K extends EnvKey> = { [P in K]: NonNullable<Env[P]> };

/** Return the requested keys, or throw MissingConfigError listing the absent ones. */
export function requireEnv<K extends EnvKey>(keys: readonly K[]): RequiredEnv<K> {
  const env = getEnv();
  const missing = keys.filter((k) => env[k] === undefined || env[k] === null);
  if (missing.length > 0) throw new MissingConfigError(missing);
  return Object.fromEntries(keys.map((k) => [k, env[k]])) as RequiredEnv<K>;
}

/** True when every key is configured. Handy for health checks and feature flags. */
export function isConfigured(keys: readonly EnvKey[]): boolean {
  const env = getEnv();
  return keys.every((k) => env[k] !== undefined);
}
