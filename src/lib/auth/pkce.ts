/** PKCE (RFC 7636) helpers using node:crypto only. */
import { createHash, randomBytes } from 'node:crypto';

/** 64 random bytes -> 86-char base64url verifier (spec allows 43..128). */
export function generateCodeVerifier(): string {
  return randomBytes(64).toString('base64url');
}

export function codeChallengeS256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function generateState(): string {
  return randomBytes(16).toString('base64url');
}
