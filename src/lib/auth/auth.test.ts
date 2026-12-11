import { describe, expect, it } from 'vitest';
import { safeReturnTo, sealValue, signValue, unsealValue, verifyValue } from './cookies';
import { codeChallengeS256, generateCodeVerifier } from './pkce';

const SECRET = 'x'.repeat(32);

describe('signed cookies', () => {
  it('round-trips and rejects tampering, wrong secrets and expiry', () => {
    const token = signValue({ state: 's' }, SECRET, 1000, 0);
    expect(verifyValue(token, SECRET, 500)).toEqual({ state: 's' });
    expect(verifyValue(token, SECRET, 1500)).toBeUndefined();
    expect(verifyValue(token, 'y'.repeat(32), 500)).toBeUndefined();
    expect(verifyValue(`${token.slice(0, -2)}AA`, SECRET, 500)).toBeUndefined();
    expect(verifyValue(undefined, SECRET)).toBeUndefined();
  });
});

describe('sealed cookies', () => {
  it('round-trips, hides the payload and rejects tampering', () => {
    const token = sealValue({ accessToken: 'secret-token' }, SECRET, 1000, 0);
    expect(token).not.toContain('secret-token');
    expect(unsealValue(token, SECRET, 500)).toEqual({ accessToken: 'secret-token' });
    expect(unsealValue(token, SECRET, 1500)).toBeUndefined();
    expect(unsealValue(token, 'y'.repeat(32), 500)).toBeUndefined();
    expect(unsealValue('a.b.c', SECRET)).toBeUndefined();
  });
});

describe('PKCE', () => {
  it('produces a valid verifier and the RFC 7636 S256 challenge', () => {
    const v = generateCodeVerifier();
    expect(v).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    // Test vector from RFC 7636 appendix B.
    expect(codeChallengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('safeReturnTo', () => {
  it('only allows same-site relative paths', () => {
    expect(safeReturnTo('/artist/abc?x=1')).toBe('/artist/abc?x=1');
    expect(safeReturnTo('//evil.example')).toBe('/');
    expect(safeReturnTo('https://evil.example')).toBe('/');
    expect(safeReturnTo('/\\evil.example')).toBe('/');
    expect(safeReturnTo(null)).toBe('/');
  });
});
