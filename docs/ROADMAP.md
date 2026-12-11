# Roadmap

Milestones are ordered. Each checkbox is sized to become one GitHub issue (or a small group). If you pick one up, open or comment on the issue first so work isn't duplicated.

Design references: [ARCHITECTURE.md](ARCHITECTURE.md), [PROCESSING.md](PROCESSING.md), [DATA_SOURCES.md](DATA_SOURCES.md).

## M0: Scaffold

Goal: a repo anyone can clone, run and test, with no live API calls needed for tests.

- [ ] Next.js (App Router, TypeScript) app with home page and `artist/[mbid]` page placeholders
- [ ] Shared domain types in `src/lib/types.ts`
- [ ] Zod-validated env loading in `src/lib/config/env.ts`, with a clear error listing missing variables
- [ ] `.env.example` documenting every variable
- [ ] `docker-compose.yml` with Postgres 17 and Redis
- [ ] `db/migrations/001_init.sql` and `npm run db:migrate` runner
- [ ] vitest set up with a first passing test
- [ ] Lint and typecheck scripts
- [x] GitHub Actions CI: install, typecheck, test, build (no secrets)
- [ ] Add ESLint once eslint-config-next supports TypeScript 7
- [ ] README, CONTRIBUTING, CODE_OF_CONDUCT, LICENSE, issue and PR templates
- [ ] Design docs in `docs/`

## M1: setlist.fm + Spotify proof of concept

Goal: for one artist, go from name to a list of Spotify tracks based on real recent setlists.

- [ ] setlist.fm client: artist setlists by MBID, pagination, `Accept: application/json`, rate limiter, 429 backoff
- [ ] Parse setlist.fm JSON into `Show` / `PerformedSong` (sets, encores, tapes, covers, guests)
- [ ] MusicBrainz client: artist search with disambiguation, User-Agent enforcement, 1 req/s limiter
- [ ] MusicBrainz: recording search and canonical release group selection
- [ ] MusicBrainz: album tracklists for the deep-cut pool
- [ ] Title normalization (`normalize.ts`) with the full example table as tests
- [ ] Medley splitting and tape handling
- [ ] Aggregation (`aggregate.ts`): frequency, encore rate, average position, tiers
- [ ] Festival detection and down-weighting
- [ ] Album weights
- [ ] Spotify provider: client credentials, track search with ISRC first, fuzzy scoring and thresholds
- [ ] Persist shows, setlist entries, canonical songs, provider mappings, tour profiles
- [ ] `worker:ingest --artist "<name>"` end to end
- [ ] Test fixtures: small hand-written setlists (no bulk setlist.fm data)
- [ ] Artist search API route (`/api/artists/search`) and search UI
- [ ] setlist.fm attribution on the artist page with links to source shows

## M2: Spoiler dial + export

Goal: the product as described in the README, usable by anonymous users, with Spotify export for allowlisted users.

- [ ] Spoiler dial composition (`spoiler.ts`) per PROCESSING.md section 7, with tests for every level
- [ ] Playlist assembly (`playlist.ts`): pool picking, seeded PRNG, shuffle, anti-ordering repair passes
- [ ] "Reveal surprises" toggle (rotating songs and encore staples)
- [ ] Related artists: openers, guests, covered artists; include/exclude toggle
- [ ] `/api/playlists/generate` route with zod validation and per-IP rate limiting
- [ ] Artist page: dial, length, toggles, preview list
- [ ] Export as plain text list (copy to clipboard, download .txt)
- [ ] Share links that encode the request and seed
- [ ] Spotify OAuth: `/api/auth/spotify/login` and `/callback` with PKCE, state check, encrypted httpOnly session cookie
- [ ] `/api/playlists/export`: create private playlist via `POST /me/playlists`, add items in batches, report tracks not found
- [ ] Logout / disconnect that clears the session
- [ ] Ticketmaster client: touring status and upcoming dates on the artist page
- [ ] Few-setlist fallbacks and the "no setlists" album-only mode
- [ ] Scheduled nightly ingest (GitHub Actions workflow or Fly machine) for tracked artists
- [ ] setlist.fm data retention: prune raw setlists outside the window
- [ ] Privacy notice page
- [ ] Spotify attribution and link-back on matched tracks
- [ ] Deployment guide for Vercel + Neon and Fly.io
- [ ] Health endpoint and structured logging with URL redaction

## M3: Accounts, saved concerts, reminders

Goal: optional accounts for people who want to come back before the show.

- [ ] Decide account model (sign in with the streaming provider vs. email magic link); write an ADR
- [ ] `users` and `saved_concerts` tables (migration)
- [ ] Save a concert: artist, date, venue, chosen dial settings, seed
- [ ] "My concerts" page
- [ ] Reminder email the week before the show to refresh the playlist (opt-in, with unsubscribe)
- [ ] Refresh an exported playlist in place (opt-in persistent refresh tokens, encrypted at rest)
- [ ] Delete-my-data endpoint and UI; delete personal data within 5 days of disconnect
- [ ] Regional profiles: weight shows by the user's concert region
- [ ] Apply for Spotify extended quota (or document why not)

## M4: More providers

Goal: export beyond Spotify via the `StreamingProvider` interface.

- [ ] Apple Music provider: developer token minting (ES256 JWT), catalog search, ISRC lookup
- [ ] MusicKit JS authorization flow in the browser and server-side token handling
- [ ] Apple Music library playlist creation
- [ ] YouTube Music provider investigation (official API options and terms)
- [ ] Tidal provider investigation
- [ ] Provider picker in the UI; remember last choice locally (no account needed)
- [ ] Bandsintown or Songkick as an alternative tour-date source
- [ ] Per-provider match-rate metrics

## Later / ideas

- [ ] Localization of the UI
- [ ] Accessibility audit
- [ ] "Learn the chorus" mode: lyrics links (licensing permitting)
- [ ] Self-hosted MusicBrainz mirror guide for larger deployments
