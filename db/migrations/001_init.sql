-- 001_init: core schema for concert-prep.
-- Applied by src/lib/db/migrate.ts (tracked in schema_migrations).

CREATE TABLE IF NOT EXISTS artists (
  mbid            text PRIMARY KEY,
  name            text NOT NULL,
  disambiguation  text,
  source_url      text,
  -- Set by the worker from Ticketmaster; drives the nightly ingest list.
  is_touring      boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS artists_name_lower_idx ON artists (lower(name));
CREATE INDEX IF NOT EXISTS artists_touring_idx ON artists (is_touring) WHERE is_touring;

CREATE TABLE IF NOT EXISTS tours (
  id              bigserial PRIMARY KEY,
  artist_mbid     text NOT NULL REFERENCES artists (mbid) ON DELETE CASCADE,
  name            text NOT NULL,
  is_active       boolean NOT NULL DEFAULT false,
  upcoming_dates  jsonb NOT NULL DEFAULT '[]'::jsonb,   -- UpcomingShow[]
  openers         jsonb NOT NULL DEFAULT '[]'::jsonb,   -- { name, mbid? }[]
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (artist_mbid, name)
);

CREATE TABLE IF NOT EXISTS shows (
  id              text PRIMARY KEY,                     -- setlist.fm setlist id
  artist_mbid     text NOT NULL REFERENCES artists (mbid) ON DELETE CASCADE,
  tour_id         bigint REFERENCES tours (id) ON DELETE SET NULL,
  tour_name       text,
  event_date      date NOT NULL,
  venue           text NOT NULL,
  city            text NOT NULL DEFAULT '',
  country         text NOT NULL DEFAULT '',
  is_festival     boolean NOT NULL DEFAULT false,
  source_url      text NOT NULL,
  fetched_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shows_artist_date_idx ON shows (artist_mbid, event_date DESC);

-- Songs after normalization, one row per (artist, title key).
CREATE TABLE IF NOT EXISTS canonical_songs (
  id                  bigserial PRIMARY KEY,
  artist_mbid         text NOT NULL REFERENCES artists (mbid) ON DELETE CASCADE,
  key                 text NOT NULL,                    -- titleKey()
  title               text NOT NULL,
  performing_artist   text NOT NULL,                    -- original artist for covers
  is_cover            boolean NOT NULL DEFAULT false,
  album_title         text,
  release_mbid        text,
  release_group_mbid  text,
  recording_mbid      text,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (artist_mbid, key)
);

CREATE TABLE IF NOT EXISTS setlist_entries (
  show_id             text NOT NULL REFERENCES shows (id) ON DELETE CASCADE,
  position            integer NOT NULL,
  raw_title           text NOT NULL,
  canonical_song_id   bigint REFERENCES canonical_songs (id) ON DELETE SET NULL,
  set_index           integer NOT NULL,
  is_encore           boolean NOT NULL DEFAULT false,
  is_tape             boolean NOT NULL DEFAULT false,
  cover_of            jsonb,                            -- { name, mbid? }
  with_artist         jsonb,                            -- { name, mbid? }
  PRIMARY KEY (show_id, position)
);
CREATE INDEX IF NOT EXISTS setlist_entries_song_idx ON setlist_entries (canonical_song_id);

-- Cached aggregation output: what the web app reads. Recomputed by the worker.
-- (Chosen over a normalized song_stats table: it is always read whole.)
CREATE TABLE IF NOT EXISTS tour_profiles (
  artist_mbid       text PRIMARY KEY REFERENCES artists (mbid) ON DELETE CASCADE,
  tour_id           bigint REFERENCES tours (id) ON DELETE SET NULL,
  profile           jsonb NOT NULL,                     -- TourProfile
  deep_cut_catalog  jsonb NOT NULL DEFAULT '[]'::jsonb, -- DeepCutCatalog
  shows_considered  integer NOT NULL,
  computed_at       timestamptz NOT NULL DEFAULT now()
);

-- Cache of provider search results so repeat exports skip the search API.
CREATE TABLE IF NOT EXISTS provider_track_mappings (
  provider            text NOT NULL,                    -- 'spotify' | 'apple-music'
  song_key            text NOT NULL,                    -- titleKey(title)
  artist_name_key     text NOT NULL,                    -- lower(artist name)
  provider_track_id   text,                             -- NULL = searched, no match
  provider_uri        text,
  match_score         real,
  resolved_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, song_key, artist_name_key)
);

CREATE TABLE IF NOT EXISTS ingestion_runs (
  id              bigserial PRIMARY KEY,
  artist_mbid     text REFERENCES artists (mbid) ON DELETE SET NULL,
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  status          text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  shows_fetched   integer NOT NULL DEFAULT 0,
  error           text,
  stats           jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS ingestion_runs_artist_idx ON ingestion_runs (artist_mbid, started_at DESC);
