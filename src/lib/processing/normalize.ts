/**
 * Title normalization. Setlist.fm, MusicBrainz and streaming catalogs all spell
 * the same song differently ("Anti-Hero", "Anti‐Hero (Live)", "Anti-Hero -
 * Remastered 2011"). `titleKey` collapses those variants to a single key used
 * for joining; `normalizeTitle` produces a clean display title.
 */
import type { PerformedSong } from '@/lib/types';

export interface NormalizeOptions {
  /**
   * Strip re-recording markers such as "[Taylor's Version]" / "(Taylor's Version)"
   * so re-records join with originals. Default true. Turn off when the
   * distinction matters (e.g. you want to prefer the re-record on export).
   */
  stripVersionMarkers?: boolean;
}

const DEFAULTS: Required<NormalizeOptions> = { stripVersionMarkers: true };

/** Trailing bracketed qualifiers that never change song identity. */
const BRACKET_QUALIFIERS = [
  /\s*[([](?:live|live at [^)\]]*|live from [^)\]]*|live version|acoustic|acoustic version|unplugged|radio edit|single version|album version|edit|mono|stereo|remaster(?:ed)?(?: \d{4})?(?: version)?|\d{4} remaster(?:ed)?)[)\]]\s*$/i,
  // (feat. X), [ft. X], (featuring X), (with X)
  /\s*[([](?:feat\.?|ft\.?|featuring|with)\s+[^)\]]*[)\]]\s*$/i,
];

/** " - Remastered 2011", " - Live at Wembley", " - 2009 Remaster", " - Single Version" */
const DASH_QUALIFIER =
  /\s+[-–—]\s+(?:(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?|live(?:\s+.*)?|single version|radio edit|album version|mono|stereo|acoustic(?: version)?)\s*$/i;

/** Inline "feat. X" without brackets: "Song feat. Someone". */
const INLINE_FEAT = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i;

/** "[Taylor's Version]", "(Taylor’s Version)", "(From The Vault)" style markers. */
const VERSION_MARKER = /\s*[([](?:[^)\]]*['’]s version|from the vault)[)\]]/gi;

/** Clean display title: remove noise qualifiers, keep original casing/punctuation. */
export function normalizeTitle(raw: string, options: NormalizeOptions = {}): string {
  const opts = { ...DEFAULTS, ...options };
  let t = raw.normalize('NFC').replace(/\s+/g, ' ').trim();

  if (opts.stripVersionMarkers) t = t.replace(VERSION_MARKER, '');

  // Qualifiers can stack ("Song (feat. X) (Live)"), so strip until stable.
  for (let prev = ''; prev !== t; ) {
    prev = t;
    for (const re of BRACKET_QUALIFIERS) t = t.replace(re, '');
    t = t.replace(DASH_QUALIFIER, '');
    t = t.replace(INLINE_FEAT, '');
    t = t.trim();
  }
  return t || raw.trim();
}

/**
 * Join key: normalized title, lowercased, diacritics removed, "&" -> "and",
 * apostrophes dropped (so "Don't" == "Dont"), other punctuation -> spaces.
 */
export function titleKey(raw: string, options: NormalizeOptions = {}): string {
  return normalizeTitle(raw, options)
    .normalize('NFD')
    .replace(/\p{M}+/gu, '') // combining diacritics
    .toLowerCase()
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s*\+\s*/g, ' and ')
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** "Song A / Song B" medleys are listed as one setlist.fm entry. */
export function splitMedley(rawTitle: string): string[] {
  return rawTitle
    .split(/\s+\/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** A single song occurrence after tapes are dropped and medleys split. */
export interface NormalizedPerformance {
  key: string;
  title: string;
  coverOf?: PerformedSong['coverOf'];
  withArtist?: PerformedSong['withArtist'];
  isEncore: boolean;
  /** Position in the show's song list (tapes excluded); medley parts share it. */
  position: number;
  /** 0 (opener) .. 1 (closer). */
  relativePosition: number;
}

/**
 * Normalize one show's songs: drop tapes, split medleys, compute keys and
 * relative positions. Songs whose title normalizes to an empty key are dropped.
 */
export function normalizeShowSongs(
  songs: readonly PerformedSong[],
  options: NormalizeOptions = {},
): NormalizedPerformance[] {
  const live = [...songs].filter((s) => !s.isTape).sort((a, b) => a.position - b.position);
  const last = Math.max(1, live.length - 1);

  return live.flatMap((song, index) =>
    splitMedley(song.rawTitle)
      .map((part) => ({
        key: titleKey(part, options),
        title: normalizeTitle(part, options),
        coverOf: song.coverOf,
        withArtist: song.withArtist,
        isEncore: song.isEncore,
        position: index,
        relativePosition: live.length === 1 ? 0 : index / last,
      }))
      .filter((p) => p.key.length > 0),
  );
}
