/**
 * Cookie helpers built on node:crypto, keyed by SESSION_SECRET.
 *
 * - signValue/verifyValue: HMAC-SHA256 signed (tamper-proof, readable). Used
 *   for the short-lived OAuth state + PKCE verifier cookie.
 * - sealValue/unsealValue: AES-256-GCM encrypted (tamper-proof AND
 *   confidential). Used for provider access tokens so they never sit in the
 *   browser in plaintext.
 *
 * Both embed an expiry so stale cookies are rejected even if replayed.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

interface Envelope<T> {
  v: T;
  exp: number; // epoch ms
}

function hmac(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function signValue<T>(value: T, secret: string, ttlMs: number, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ v: value, exp: now + ttlMs } satisfies Envelope<T>)).toString('base64url');
  return `${payload}.${hmac(secret, payload)}`;
}

export function verifyValue<T>(token: string | undefined, secret: string, now = Date.now()): T | undefined {
  if (!token) return undefined;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const payload = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(hmac(secret, payload));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  try {
    const env = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Envelope<T>;
    return env.exp > now ? env.v : undefined;
  } catch {
    return undefined;
  }
}

function aesKey(secret: string): Buffer {
  // Domain-separated so the encryption key differs from the HMAC key.
  return createHash('sha256').update(`concert-prep:seal:${secret}`).digest();
}

export function sealValue<T>(value: T, secret: string, ttlMs: number, now = Date.now()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', aesKey(secret), iv);
  const plaintext = JSON.stringify({ v: value, exp: now + ttlMs } satisfies Envelope<T>);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((b) => b.toString('base64url')).join('.');
}

export function unsealValue<T>(token: string | undefined, secret: string, now = Date.now()): T | undefined {
  if (!token) return undefined;
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const [iv, tag, ciphertext] = parts.map((p) => Buffer.from(p, 'base64url')) as [Buffer, Buffer, Buffer];
    const decipher = createDecipheriv('aes-256-gcm', aesKey(secret), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const env = JSON.parse(plaintext) as Envelope<T>;
    return env.exp > now ? env.v : undefined;
  } catch {
    return undefined;
  }
}

/** Only allow same-site relative paths as post-login redirects (no open redirects). */
export function safeReturnTo(value: string | null | undefined, fallback = '/'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  return value;
}

export const COOKIE_NAMES = {
  oauth: 'cp_oauth',
  spotify: 'cp_spotify',
} as const;
