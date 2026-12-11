# Architecture

This document describes how concert-prep is put together: what it is for, its components, how requests flow, how data is stored and cached, and how we handle users, secrets and third-party limits. The algorithms themselves live in [PROCESSING.md](PROCESSING.md). Details on each external API live in [DATA_SOURCES.md](DATA_SOURCES.md).

Type names in this document (`Artist`, `Show`, `PerformedSong`, `CanonicalSong`, `SongStats`, `TourProfile`, `SpoilerLevel`, `PlaylistRequest`, `PlaylistDraft`, `ProviderTrack`) refer to `src/lib/types.ts`.

## 1. Goals and non-goals

### Goals

- Help someone who is not a fan get familiar with an artist's current live material before a concert.
- Base the playlist on what the artist is actually playing on the current tour, not on their all-time top tracks.
- Let the listener choose how much of the real setlist to see (the spoiler dial), and never reveal the running order.
- Work without an account. Signing in is needed only to write a playlist to a streaming service.
- Run on a hobby budget: one small web deployment, one managed Postgres, a scheduled worker.
- Be easy to fork and run with your own API keys. Respect the terms of every data source.
- Keep streaming providers pluggable (Spotify first, Apple Music next, others later).

### Non-goals

- Not a setlist database or a setlist.fm mirror. We store only what we need to compute tour profiles, and we never publish bulk setlist data.
- Not a ticketing or concert discovery site. Tour dates are only used to decide whether an artist is touring and to show context.
- Not a recommendation engine for artists you don't already have tickets for.
- Not a music player. Playback happens in the user's streaming app.
- No commercial use. setlist.fm's API is free for non-commercial use only.
- No social features (comments, follows) in the foreseeable future.

## 2. Components

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js pages<br/>search, artist page,<br/>spoiler dial, preview]
  end

  subgraph Web["Next.js app (Vercel or Fly.io)"]
    API[Route handlers<br/>src/app/api/*]
    PROC[Processing<br/>src/lib/processing/*]
    PROV[StreamingProvider<br/>src/lib/providers/*]
    SRC[Source clients<br/>src/lib/sources/*]
  end

  subgraph Worker["Scheduled worker"]
    ING[src/worker/ingest.ts]
  end

  DB[(Postgres<br/>Neon / Supabase / local)]
  CACHE[(Redis / edge cache<br/>optional)]

  SFM[setlist.fm API]
  MB[MusicBrainz API]
  TM[Ticketmaster<br/>Discovery API]
  SP[Spotify Web API]
  AM[Apple MusicKit]

  UI -->|fetch JSON| API
  API --> PROC
  API --> PROV
  API --> SRC
  API --> DB
  API --> CACHE
  PROV --> SP
  PROV -.planned.-> AM
  SRC --> MB
  SRC --> TM
  ING --> SRC
  ING --> PROC
  ING --> PROV
  ING --> DB
  SRC --> SFM
```

| Component | Path | Role |
|-----------|------|------|
| Pages | `src/app/page.tsx`, `src/app/artist/[mbid]/page.tsx` | Artist search; artist page with spoiler dial, preview and export buttons. |
| Route handlers | `src/app/api/**` | Thin API layer. Holds API keys, runs OAuth token exchange, calls processing. No business logic beyond wiring. |
| Source clients | `src/lib/sources/{setlistfm,musicbrainz,ticketmaster}.ts` | Typed HTTP clients with per-API rate limiting, retries with backoff and response parsing into domain types. |
| Processing | `src/lib/processing/{normalize,aggregate,spoiler,playlist}.ts` | Pure functions: title normalization, aggregation into `TourProfile`, spoiler dial composition, playlist assembly. Unit tested. |
| Providers | `src/lib/providers/{types,spotify,apple-music,index}.ts` | `StreamingProvider` interface and implementations. Spotify is the first real one; Apple Music is a stub. |
| Database | `src/lib/db/{client,migrate}.ts`, `db/migrations/*.sql` | Postgres connection pool and a minimal SQL migration runner. |
| Config | `src/lib/config/env.ts` | Loads and validates environment variables with zod; fails fast on startup. |
| Worker | `src/worker/ingest.ts` | Ingests setlists for touring artists, resolves songs, precomputes `TourProfile`s. Runs on a schedule or on demand with `--artist`. |

The split matters for keys and limits. The web app never calls setlist.fm on a user request if a fresh `TourProfile` exists; the worker does the heavy, rate-limited work in the background.

## 3. Request flows

### 3.1 Generate a playlist

The user is on `/artist/[mbid]`, sets the dial and clicks **Generate**.

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant P as Artist page
  participant R as POST /api/playlists/generate
  participant C as Cache (Redis, optional)
  participant D as Postgres
  participant W as Ingest (inline, limited)
  participant X as Processing

  U->>P: set spoiler level, length, toggles
  P->>R: PlaylistRequest {artistMbid, spoilerLevel, targetLength, includeRelatedArtists, revealSurprises, seed?}
  R->>R: validate with zod
  R->>C: get tour_profile:{mbid}
  alt cache hit
    C-->>R: TourProfile
  else miss
    R->>D: select from tour_profiles where artist_mbid = $1
    alt profile fresh (< 24h)
      D-->>R: TourProfile
    else missing or stale
      R->>W: ingest one artist (bounded: N setlists, time budget)
      W-->>D: shows, setlist entries, profile
      D-->>R: TourProfile
    end
    R->>C: set tour_profile:{mbid} (TTL)
  end
  R->>D: load deep-cut candidates (album tracklists) and track mappings
  R->>X: buildPlaylist(profile, candidates, request)
  X-->>R: PlaylistDraft (seeded shuffle)
  R-->>P: PlaylistDraft + attribution links (setlist.fm show URLs)
  P-->>U: preview, copy as list, share link, "Save to Spotify"
```

Notes:

- If no seed is given, the server picks one and returns it, so the share link can reproduce the same playlist.
- An inline ingest on a cache miss is allowed only for a small number of setlists and within a short time budget. If the budget runs out, the response says the profile is partial and the worker finishes the job later.
- The response never labels which items are setlist songs unless `revealSurprises` is on and the UI chooses to show it (see `PlaylistItem.source`).

### 3.2 Export to Spotify (OAuth with PKCE)

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant B as Browser
  participant L as GET /api/auth/spotify/login
  participant S as Spotify Accounts
  participant CB as GET /api/auth/spotify/callback
  participant E as POST /api/playlists/export
  participant API as Spotify Web API

  U->>B: click "Save to Spotify"
  B->>L: request (draft kept client-side or by share id)
  L->>L: create code_verifier, code_challenge (S256), state
  L->>B: Set-Cookie oauth_tx (encrypted, httpOnly, 10 min) and 302 to Spotify /authorize<br/>scope=playlist-modify-private, state, code_challenge
  B->>S: authorize
  U->>S: log in and consent
  S->>B: 302 to redirect URI with code and state
  B->>CB: code, state (+ oauth_tx cookie)
  CB->>CB: decrypt cookie, compare state (constant time)
  CB->>S: POST /api/token (code, code_verifier, client credentials)
  S-->>CB: access_token, refresh_token, expires_in
  CB->>B: Set-Cookie session (encrypted, httpOnly, Secure, SameSite=Lax), clear oauth_tx, 302 back to artist page
  B->>E: export draft (CSRF token header)
  E->>E: decrypt session, check expiry, refresh if needed
  E->>API: search / resolve tracks (cached mappings first)
  E->>API: POST /me/playlists (private)
  E->>API: POST /playlists/{id}/items (batches)
  API-->>E: playlist id and URL
  E-->>B: link to open playlist in Spotify, list of tracks not found
```

The Spotify playlist endpoints changed in February 2026 (`POST /me/playlists`, `/playlists/{id}/items`). See [DATA_SOURCES.md](DATA_SOURCES.md#spotify-web-api).

### 3.3 Nightly ingestion

```mermaid
sequenceDiagram
  autonumber
  participant Cron as Scheduler (cron / GitHub Actions / Fly machine)
  participant W as worker/ingest.ts
  participant D as Postgres
  participant TM as Ticketmaster
  participant SF as setlist.fm
  participant MB as MusicBrainz
  participant SP as Spotify (client credentials)

  Cron->>W: run (nightly)
  W->>D: select tracked artists (searched recently or saved)
  loop each artist, within daily API budgets
    W->>TM: upcoming events for artist
    TM-->>W: dates or none
    W->>D: update tours.is_active, upcoming dates
    alt touring or played in last 30 days
      W->>SF: GET /artist/{mbid}/setlists?p=1..n
      SF-->>W: recent setlists
      W->>D: upsert shows and setlist entries (skip known ids)
      W->>W: normalize titles into canonical songs
      W->>MB: resolve new songs to recordings and releases (1 req/s)
      W->>MB: fetch tracklists for weighted albums (deep-cut pool)
      W->>SP: match unmapped canonical songs to track ids
      W->>D: upsert canonical songs, mappings, album tracks
      W->>W: aggregate into TourProfile
      W->>D: upsert tour_profiles (computed_at = now)
    end
  end
  W->>D: record run stats (counts, errors, API usage)
```

The worker can also be run for one artist: `npm run worker:ingest -- --artist "<name>"`.

## 4. Data model

Postgres is the system of record for everything we compute. Initial schema: `db/migrations/001_init.sql`.

```mermaid
erDiagram
  ARTISTS ||--o{ SHOWS : "performs"
  ARTISTS ||--o{ TOURS : "has"
  ARTISTS ||--o| TOUR_PROFILES : "summarized by"
  SHOWS ||--o{ SETLIST_ENTRIES : "contains"
  CANONICAL_SONGS ||--o{ SETLIST_ENTRIES : "is performed as"
  CANONICAL_SONGS ||--o{ SONG_PROVIDER_TRACKS : "maps to"
  RELEASES ||--o{ RELEASE_TRACKS : "lists"
  CANONICAL_SONGS }o--o| RELEASES : "appears on"
  ARTISTS ||--o{ RELEASES : "released"

  ARTISTS {
    text mbid PK
    text name
    text disambiguation
    text source_url
    timestamptz last_requested_at
    timestamptz updated_at
  }
  TOURS {
    bigint id PK
    text artist_mbid FK
    text name
    boolean is_active
    jsonb upcoming_dates
    timestamptz checked_at
  }
  SHOWS {
    text id PK "setlist.fm setlist id"
    text artist_mbid FK
    date event_date
    text tour_name
    text venue
    text city
    text country
    boolean is_festival
    text source_url
    timestamptz fetched_at
  }
  SETLIST_ENTRIES {
    bigint id PK
    text show_id FK
    text song_key FK
    text raw_title
    int set_index
    boolean is_encore
    int position
    boolean is_tape
    text cover_of_name
    text cover_of_mbid
    text with_artist_name
    text with_artist_mbid
  }
  CANONICAL_SONGS {
    text artist_mbid PK
    text key PK "normalized title"
    text title
    text artist_name
    boolean is_cover
    text album_title
    text release_mbid
    text recording_mbid
  }
  RELEASES {
    text mbid PK "release group or release"
    text artist_mbid FK
    text title
    date first_release_date
    text primary_type
  }
  RELEASE_TRACKS {
    text release_mbid PK
    int position PK
    text title
    text song_key
    text recording_mbid
  }
  SONG_PROVIDER_TRACKS {
    text artist_mbid PK
    text song_key PK
    text provider PK "spotify | apple-music"
    text track_id "nullable: not found"
    real match_score
    text match_method "isrc | search | manual"
    timestamptz checked_at
  }
  TOUR_PROFILES {
    text artist_mbid PK
    int shows_considered
    jsonb profile "TourProfile"
    timestamptz computed_at
    int schema_version
  }
```

Notes:

- Canonical songs are keyed by `(artist_mbid, key)` where `key` is `CanonicalSong.key`. Covers are stored under the performing artist's MBID with `is_cover = true` and `artist_name` set to the original artist.
- `SONG_PROVIDER_TRACKS` stores provider IDs only, plus a score and timestamp. We do not store Spotify titles, artwork or audio. Display data comes from our own canonical song rows (MusicBrainz data) or is fetched live from the provider.
- `TOUR_PROFILES.profile` holds the serialized `TourProfile` so the web app can serve a request with one read. It is a cache and can be dropped and recomputed at any time.
- The exact columns may differ from the diagram as the migrations evolve. The migration files are the source of truth.
- There is no `users` table in the first milestones. See section 7.

## 5. Caching and refresh cadence

| Data | Where | Fresh for | Refreshed by |
|------|-------|-----------|--------------|
| Artist search results (MusicBrainz) | Redis or in-memory LRU | 7 days | On demand |
| Tour status and upcoming dates (Ticketmaster) | `tours` | 24 hours | Nightly worker |
| Setlists (setlist.fm) | `shows`, `setlist_entries` | New shows checked every 24 h while touring; shows older than about 14 days are not re-fetched; rows pruned after leaving the window (see below) | Nightly worker; inline on first request (bounded) |
| Song to recording/release mapping (MusicBrainz) | `canonical_songs` | 90 days | Worker, only for new or unresolved songs |
| Album tracklists (MusicBrainz) | `releases`, `release_tracks` | 90 days | Worker |
| Song to provider track ID | `song_provider_tracks` | 30 days for hits, 7 days for misses | Worker and export path |
| `TourProfile` | `tour_profiles` + Redis | 24 hours | Recomputed whenever new shows arrive |
| Generated `PlaylistDraft` | Not stored. Reproduced from request and seed | n/a | n/a |
| Spotify access tokens | Encrypted session cookie only | Token lifetime (about 1 h), refreshed on use | Export path |

Rules:

- Artists are tracked when someone searched them in the last 30 days, or (later) when a saved concert refers to them. Untracked artists are not refreshed.
- A setlist.fm setlist can be edited after the show (fans add songs over days). Shows from the last 14 days are re-fetched on each run; older shows are left alone.
- **setlist.fm retention.** setlist.fm's API terms allow caching "for short periods". Raw `shows` and `setlist_entries` are therefore kept only while a show is inside an artist's current window (about 20 shows) plus a grace period (proposed 30 days), and deleted for artists no longer tracked. The long-lived artifact is the aggregated `TourProfile`. This retention is marked "verify before launch" in DATA_SOURCES.md.
- How long we may keep each provider's data is governed by its terms. See [DATA_SOURCES.md](DATA_SOURCES.md). When in doubt, store IDs, not content.
- Redis is optional. Without `REDIS_URL` everything falls back to Postgres reads, which is fine at hobby scale.

## 6. Rate-limit budgets

Each source client has a token-bucket limiter shared by all callers in the same process, and backs off on HTTP 429 or 503 honoring `Retry-After` when present. The numbers below are the limits we design around. Treat all of them as **verify before launch**; see [DATA_SOURCES.md](DATA_SOURCES.md) for sources.

| API | Published or commonly cited limit | Our budget |
|-----|-----------------------------------|------------|
| setlist.fm | About 2 req/s and 1,440 req/day for a standard key (commonly cited by client libraries, not found on the official docs page) | 1 req/s. Nightly run reserves about 1,000 calls, leaving the rest for inline first-time requests. With 20 setlists per page, 1 page per artist per night covers most cases, so about 500 to 900 tracked artists per night. |
| MusicBrainz | 1 req/s average per IP, meaningful User-Agent required | 1 req/s, single worker. Song resolution only for new songs; album tracklists cached for 90 days. |
| Ticketmaster Discovery | 5,000 calls/day, 5 req/s (default quota) | 2 req/s, about 1 call per tracked artist per night. |
| Spotify Web API | Rolling 30-second window, number not published; development mode has lower limits | Batch and cache aggressively; search only unmapped songs; back off on 429 with `Retry-After`. Search `limit` is capped at 10 per request since February 2026. |
| Apple Music API | Not published | Same approach as Spotify once implemented. |

If a nightly run hits a budget, it stops cleanly and resumes from the least recently refreshed artist on the next run.

## 7. User management and privacy

- **Accounts are optional.** Anonymous users can search, generate, preview, copy a plain list and create a share link.
- **Share links** encode the `PlaylistRequest` (artist MBID, spoiler level, length, toggles, seed) in the URL. Nothing about the user is stored to make them work.
- **Streaming sign-in is only for writing a playlist.** We use OAuth Authorization Code with PKCE, request the minimum scope (`playlist-modify-private` on Spotify), and never see or store passwords.
- **Tokens live server-side in an encrypted session cookie**, httpOnly and Secure, scoped to the site. They are not written to the database by default. Logging out or closing the session discards them. Refresh tokens are kept in the same cookie for the life of the session only.
- **What we store about people by default: nothing personal.** Postgres holds music data. Server logs hold request metadata (path, status, timing) without tokens, and IP addresses are not retained beyond the hosting provider's defaults.
- **Later (M3, opt-in):** accounts for saved concerts and a reminder the week before the show to refresh the playlist. That needs a `users` table (provider user ID, email if the user gives one for reminders), a `saved_concerts` table, and a clear privacy notice and delete-my-data path. Persisting refresh tokens for scheduled refreshes would be a separate, explicit opt-in with tokens encrypted at rest.

## 8. Security

- **Secrets.** All keys live in environment variables, loaded and validated by `src/lib/config/env.ts`. `.env` is git-ignored; `.env.example` documents every variable with no real values. CI uses no real keys; tests use fixtures. Hosting platforms' secret stores hold production values.
- **Keys stay on the server.** Only route handlers and the worker read keys. Nothing prefixed `NEXT_PUBLIC_` may contain a secret.
- **OAuth.** Authorization Code with PKCE (`S256`). The `code_verifier` and a random `state` are kept in a short-lived (10 minute) encrypted httpOnly cookie. The callback rejects missing or mismatched `state` with a constant-time comparison and clears the cookie after one use. The redirect URI is fixed by configuration (`SPOTIFY_REDIRECT_URI`), never taken from the request.
- **Session cookies.** Encrypted and authenticated with a key derived from `SESSION_SECRET` (for example AES-256-GCM or a library such as iron-session or jose JWE). Flags: `HttpOnly`, `Secure` (except on local loopback), `SameSite=Lax`, `Path=/`. Rotate `SESSION_SECRET` to invalidate all sessions.
- **CSRF.** State-changing endpoints (`POST /api/playlists/export`, logout) require `SameSite=Lax` cookies plus either an `Origin` check against `APP_BASE_URL` or a double-submit CSRF token. GET handlers never change state.
- **Token handling.** Access tokens are never sent to the browser, never logged and never stored in the database by default. Refresh happens server-side.
- **Input validation.** Every route handler validates its input with zod. MBIDs are checked as UUIDs. `targetLength` is bounded (for example 10 to 60).
- **Abuse.** Per-IP rate limiting on `generate` and `export` (Redis or the hosting platform's edge limits), because each cache miss spends shared third-party quota.
- **Dependencies.** Lockfile committed, Dependabot or Renovate, `npm audit` in CI.
- **Headers.** Content-Security-Policy, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`.

## 9. Deployment options

Target: hobby budget, ideally free tiers.

| Option | Web | Worker | Database | Notes |
|--------|-----|--------|----------|-------|
| A. Vercel + Neon | Vercel (Next.js native) | GitHub Actions scheduled workflow running `npm run worker:ingest` | Neon Postgres | Simplest. Vercel Cron could trigger an API route instead, but function time limits make a long ingest awkward; GitHub Actions has no such limit for this job size. |
| B. Fly.io | Fly app (Node server, `next start`) | Fly scheduled machine running the worker | Fly Postgres, Neon or Supabase | One platform for both; good if you want Redis (Upstash on Fly) close to the app. |
| C. Self-hosted | Docker on a small VPS | System cron | Postgres container | Uses the same `docker-compose.yml` as local development, plus the app container. |

In every option:

- Run `npm run db:migrate` as a release step before the new version serves traffic.
- Set the Spotify redirect URI in the Spotify dashboard to `${APP_BASE_URL}/api/auth/spotify/callback`.
- Use a separate set of API keys per deployment.

## 10. Observability

- **Structured logs** (JSON) from route handlers and the worker: request id, route, status, duration, cache hit or miss, upstream API and status. Never tokens, keys or full query strings containing keys (Ticketmaster puts its key in the query string, so URLs are redacted before logging).
- **Worker run summary** stored in the database and printed at the end: artists processed, shows added, songs resolved, match rate, API calls per source, 429 count, duration.
- **Health endpoint** (`/api/health`) that checks the database connection.
- **Metrics worth watching:** daily API usage per source against its budget; share of songs with no provider match; profile age at request time; generate latency p50/p95.
- Error tracking (for example Sentry) is optional and must scrub cookies and authorization headers.

## 11. Scaling notes

The design is meant for hundreds of tracked artists and modest traffic. What changes as it grows:

- **Read path is cheap.** A generate request is one profile read plus an in-memory computation. Put `TourProfile` in Redis or an edge cache and the web tier scales horizontally.
- **Write path is quota-bound, not CPU-bound.** setlist.fm's daily quota is the first wall. Mitigations: refresh only artists that are touring and recently requested; refresh less often between tour legs; ask setlist.fm for a higher limit if the project qualifies.
- **MusicBrainz at 1 req/s** limits how many new songs can be resolved per night (about 86,000 calls/day in theory, far fewer in practice). Caching recordings for 90 days keeps steady-state usage small. A self-hosted MusicBrainz mirror is the escape hatch at larger scale.
- **Spotify extended quota** is the gate for public launch with streaming export. Without it, export works for allowlisted users only, and everyone else uses the plain-list export.
- **Multiple workers** need a shared limiter (Redis) or a single queue, so they don't jointly exceed per-key limits.

## 12. Edge cases

| Case | Handling |
|------|----------|
| New tour with few setlists (fewer than 5 shows) | Widen the window to the previous tour or last 12 months; mark the profile low-confidence; bias the dial toward album-weighted deep cuts. See [PROCESSING.md](PROCESSING.md#9-few-setlist-fallbacks). |
| No setlists at all | Fall back to the artist's most recent albums from MusicBrainz; dial is locked to 0 and the UI says why. |
| Festival sets | `Show.isFestival` flagged (festival name in event, or short set); their weight in frequency counts is reduced. |
| Artist name collisions | Search returns candidates with MusicBrainz disambiguation text; everything downstream is keyed by MBID. |
| Regional setlist variation | Profiles are computed over all recent shows; a later version may compute per-region frequencies and pick by the user's concert location. |
| Songs not on streaming services | Kept in the plain-list export, reported as "not found on Spotify" in the export result, skipped in the provider playlist. |
| Covers | Kept with the original artist so the provider search finds the right recording, and the original artist counts as a related artist. |
| Medleys, tapes, intros | Medleys split on "/"; tapes excluded from stats. See PROCESSING.md. |
| Unreleased or new songs | No album; can appear as setlist songs if found on a provider, never as deep cuts. |
| Artist not touring | Still allowed; the page says the data comes from the most recent shows and when they were. |

## 13. Open questions

- What counts as "the current tour" when setlist.fm tour names are missing or inconsistent? Current plan: shows in the last 6 months, split at gaps longer than 60 days.
- Should spoiler-free mode also hide which albums are weighted most? Album weights themselves are a mild spoiler.
- How to treat songs that appear in two releases (single and album, studio and live album)? Current plan: prefer the earliest official studio album release group.
- Is a server-side session store (Redis) needed once tokens plus draft no longer fit comfortably in a 4 KB cookie?
- Will Spotify grant extended quota to a non-commercial open-source project under the 2025 criteria? If not, Apple Music or YouTube Music may become the primary export target.
- Does storing recent setlists in Postgres for aggregation fit setlist.fm's "short periods" caching rule? Ask setlist.fm before a public launch.
- Exact retention limits for provider metadata (see DATA_SOURCES.md, items marked "verify before launch").
- Regional profiles: worth the complexity, or is one global profile good enough?
