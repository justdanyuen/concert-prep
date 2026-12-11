import { describe, expect, it } from 'vitest';
import { bestMatch, MATCH_THRESHOLD, scoreMatch } from './match';
import type { ProviderTrack } from '@/lib/types';

const track = (title: string, artistName: string, albumTitle?: string): ProviderTrack => ({
  provider: 'spotify',
  id: title,
  uri: `spotify:track:${title}`,
  title,
  artistName,
  albumTitle,
});

describe('scoreMatch', () => {
  const q = { title: 'Re-Entry', artistName: 'The Paper Lanterns', albumTitle: 'Low Orbit' };

  it('scores exact matches at 1 and tolerates remaster suffixes', () => {
    expect(scoreMatch(q, track('Re-Entry', 'The Paper Lanterns', 'Low Orbit'))).toBe(1);
    expect(scoreMatch(q, track('Re-Entry - Remastered 2030', 'The Paper Lanterns', 'Low Orbit'))).toBe(1);
  });

  it('penalizes live/karaoke versions and wrong artists', () => {
    const live = scoreMatch(q, track('Re-Entry - Live', 'The Paper Lanterns', 'Live at Nowhere'));
    const karaoke = scoreMatch(q, track('Re-Entry', 'Karaoke Kings', 'Karaoke Hits'));
    expect(live).toBeLessThan(1);
    expect(karaoke).toBeLessThan(MATCH_THRESHOLD);
  });

  it('accepts multi-artist credits', () => {
    expect(scoreMatch({ title: 'Satellite Heart', artistName: 'The Paper Lanterns' }, track('Satellite Heart', 'Juniper Vale, The Paper Lanterns'))).toBe(1);
  });
});

describe('bestMatch', () => {
  it('returns null below the threshold', () => {
    expect(bestMatch({ title: 'Undertow', artistName: 'The Paper Lanterns' }, [track('Overflow', 'Someone Else')]).match).toBeNull();
  });

  it('picks the highest scoring candidate', () => {
    const r = bestMatch({ title: 'Undertow', artistName: 'The Paper Lanterns' }, [
      track('Undertow', 'A Cover Band'),
      track('Undertow', 'The Paper Lanterns'),
    ]);
    expect(r.match?.artistName).toBe('The Paper Lanterns');
  });
});
