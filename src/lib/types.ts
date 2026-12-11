/**
 * Shared domain types. Every module (sources, processing, providers, db, docs)
 * should speak in these shapes so pieces stay swappable.
 */

/** MusicBrainz ID: the canonical identity for artists, recordings and releases. */
export type Mbid = string;

export interface Artist {
  mbid: Mbid;
  name: string;
  disambiguation?: string;
  /** e.g. setlist.fm artist URL, used for attribution. */
  sourceUrl?: string;
}

export interface Tour {
  name: string;
  artistMbid: Mbid;
  /** True when a tour-status source reports upcoming dates. */
  isActive: boolean;
  upcomingDates?: UpcomingShow[];
}

export interface UpcomingShow {
  date: string; // ISO yyyy-mm-dd
  venue: string;
  city: string;
  country: string;
  ticketUrl?: string;
}

/** One song as performed at a show, straight from setlist.fm (after light parsing). */
export interface PerformedSong {
  rawTitle: string;
  /** Present when the song is a cover: the original artist. */
  coverOf?: { mbid?: Mbid; name: string };
  /** Guest performer(s) credited for this song. */
  withArtist?: { mbid?: Mbid; name: string };
  isTape: boolean; // pre-recorded intro/interlude
  /** Zero-based set index; the last set is usually the encore. */
  setIndex: number;
  isEncore: boolean;
  position: number; // order within the whole show
}

export interface Show {
  /** setlist.fm setlist id */
  id: string;
  artistMbid: Mbid;
  eventDate: string; // ISO yyyy-mm-dd
  tourName?: string;
  venue: string;
  city: string;
  country: string;
  isFestival: boolean;
  songs: PerformedSong[];
  sourceUrl: string; // link back to setlist.fm (attribution)
}

/** A song after title normalization, keyed so variants collapse together. */
export interface CanonicalSong {
  key: string; // normalized title key, e.g. "anti hero"
  title: string; // display title
  artistName: string; // performing/original artist (covers keep the original)
  isCover: boolean;
  albumTitle?: string;
  releaseMbid?: Mbid;
  recordingMbid?: Mbid;
}

/** Output of aggregating many shows. */
export interface SongStats {
  song: CanonicalSong;
  timesPlayed: number;
  /** timesPlayed / showsConsidered, 0..1 */
  frequency: number;
  /** Share of plays that were in the encore, 0..1 */
  encoreRate: number;
  /** Average relative position in the show, 0 (opener) .. 1 (closer). */
  avgPosition: number;
  tier: 'core' | 'rotating' | 'rare';
}

export interface TourProfile {
  artist: Artist;
  showsConsidered: number;
  songs: SongStats[];
  /** Albums weighted by how much of the setlist they account for. */
  albumWeights: { albumTitle: string; releaseMbid?: Mbid; weight: number }[];
  /** Openers, guests and covered artists worth including. */
  relatedArtists: { name: string; mbid?: Mbid; reason: 'opener' | 'guest' | 'cover' }[];
}

/**
 * Spoiler dial. 0 = "vibe only" (album-weighted, no guaranteed setlist songs),
 * 100 = "full prep" (every core setlist song included). Order is always shuffled.
 */
export type SpoilerLevel = 0 | 25 | 50 | 75 | 100;

export interface PlaylistRequest {
  artistMbid: Mbid;
  spoilerLevel: SpoilerLevel;
  targetLength: number; // number of tracks
  includeRelatedArtists: boolean;
  /** When false (default) rotating "surprise" songs and encore staples are held back. */
  revealSurprises: boolean;
  seed?: number; // deterministic shuffle for tests and share links
}

export interface PlaylistItem {
  title: string;
  artistName: string;
  albumTitle?: string;
  /** Why it was picked. Never exposes "this is on the setlist" to the UI by default. */
  source: 'setlist' | 'deep-cut' | 'related-artist';
}

export interface PlaylistDraft {
  request: PlaylistRequest;
  items: PlaylistItem[];
  generatedAt: string; // ISO timestamp
}

/** A track resolved on a streaming provider. */
export interface ProviderTrack {
  provider: StreamingProviderId;
  id: string;
  uri: string;
  title: string;
  artistName: string;
  albumTitle?: string;
  durationMs?: number;
}

export type StreamingProviderId = 'spotify' | 'apple-music';

/* ------------------------------------------------------------------------ */
/* Additions (scaffolding milestone). Existing names above are referenced    */
/* by the docs, so only add below this line.                                 */
/* ------------------------------------------------------------------------ */

/** One album's tracklist, used as the pool of non-setlist "deep cuts". */
export interface AlbumTracklist {
  albumTitle: string;
  artistName: string;
  /** MusicBrainz release (a specific edition) the tracklist was read from. */
  releaseMbid?: Mbid;
  /** MusicBrainz release group (the "album" across editions). */
  releaseGroupMbid?: Mbid;
  /** Artist MBID, so related-artist tracklists can be told apart from the headliner's. */
  artistMbid?: Mbid;
  tracks: { title: string; recordingMbid?: Mbid }[];
}

/**
 * Album tracklists for the headliner (deep cuts) and optionally for related
 * artists (openers/guests). buildPlaylist() removes setlist songs itself, so
 * callers may pass full tracklists.
 */
export type DeepCutCatalog = AlbumTracklist[];

/** Where a song sits on an album, as resolved via MusicBrainz. */
export interface AlbumRef {
  albumTitle: string;
  releaseMbid?: Mbid;
  releaseGroupMbid?: Mbid;
  recordingMbid?: Mbid;
}
