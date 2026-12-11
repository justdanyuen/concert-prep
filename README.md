# concert-prep

**Spoiler-light pre-concert playlists built from public setlist data.**

You bought tickets to see an artist with someone who loves them: your kid, your partner, a friend. You know two songs. The show is in three weeks. You want to sing along without spending a month on the band's discography, and without memorizing the exact setlist and ruining the surprises for yourself.

concert-prep builds that playlist for you. Search an artist who is on tour right now. The site looks at what they have actually been playing on this tour, works out which albums and eras the show draws from, and builds a playlist that mixes some songs from the setlist with deep cuts from the same records, plus openers, guests and the artists they cover. You get familiar with the sound and the songs. You do not get the running order.

A **spoiler dial** sets how much of the real setlist leaks in.

> Status: **early scaffold**. The design is written down (see [docs/](docs/)) and the code is being built. Expect missing pieces and breaking changes. See [docs/ROADMAP.md](docs/ROADMAP.md).

## How it works

1. **Find the tour.** You search an artist. We identify them by their [MusicBrainz](https://musicbrainz.org) ID (MBID), so two bands with the same name don't get mixed up, and check whether they have upcoming dates.
2. **Read recent setlists.** We pull the last 10 to 20 shows of the current tour from [setlist.fm](https://www.setlist.fm).
3. **Clean up the titles.** "Song (Live)", "Song - 2019 Remaster" and "song" become one song. Medleys are split, intro tapes are dropped, covers keep their original artist.
4. **Count.** For each song: how often it is played, how often in the encore, and where in the show it usually falls. Songs land in tiers: **core** (played at about 70% or more of shows), **rotating** (about 20 to 70%) and **rare** (under 20%). Each album gets a weight based on its share of the setlist.
5. **Build the playlist.** The spoiler dial decides how many setlist songs go in. The rest is filled with non-setlist tracks from the same albums, weighted by album, and optionally songs by related artists. The order is always shuffled. Rotating "surprise" songs and encore staples are held back unless you ask for them.
6. **Take it with you.** Preview it in the browser, copy it as a plain list, share a link, or sign in with Spotify to save it as a private playlist.

The algorithms are described in detail in [docs/PROCESSING.md](docs/PROCESSING.md).

## The spoiler dial

| Level | Name | What you get |
|------:|------|--------------|
| 0 | Vibe only | Tracks from the albums the tour draws on, weighted by how much each album is played. No setlist song is guaranteed (some may appear by chance as album tracks). |
| 25 | Light | A few core songs (about a fifth of the playlist) mixed into mostly deep cuts. |
| 50 | Balanced | About 40% core songs; the rest deep cuts and related artists. |
| 75 | Prepared | About 60% core songs (or all of them, if the core set is smaller). |
| 100 | Full prep | Every core song is included (encore staples only with reveal surprises on). |

At every level the order is shuffled and never follows the show's running order. Rotating songs and encore staples stay out unless you switch on **reveal surprises**. Exact proportions per level are in [docs/PROCESSING.md](docs/PROCESSING.md#7-spoiler-dial-composition).

## Features

Planned for the first releases (see the [roadmap](docs/ROADMAP.md) for progress):

- Artist search with disambiguation (MusicBrainz IDs)
- Tour detection and upcoming dates
- Setlist aggregation across recent shows, with festival sets flagged and down-weighted
- Spoiler dial (0 / 25 / 50 / 75 / 100) and a "reveal surprises" switch
- Deep cuts from the same albums, plus openers, guests and covered artists
- Seeded shuffle, so a share link reproduces the same playlist
- Export as a plain text list or share link, no account needed
- Save to Spotify (OAuth with PKCE, private playlist, minimal scopes)
- Apple Music support (provider stub in place, implementation planned)
- Nightly refresh of setlist data for touring artists

## Quick start

Requirements: Node.js 22 or newer, Docker (for local Postgres and Redis), and your own API keys (see below).

```bash
git clone https://github.com/<your-fork>/concert-prep.git
cd concert-prep
cp .env.example .env          # then fill in your keys
docker compose up -d          # Postgres 17 + Redis
npm install
npm run db:migrate
npm run dev                   # http://localhost:3000
```

Setlist data is ingested by a separate worker. To load one artist:

```bash
npm run worker:ingest -- --artist "<artist name>"
```

Other scripts:

| Script | Purpose |
|--------|---------|
| `npm run build` | Production build |
| `npm run typecheck` | TypeScript type check |
| `npm test` | Unit tests (vitest, no network) |
| `npm run db:migrate` | Apply SQL migrations in `db/migrations/` |
| `npm run worker:ingest` | Ingest setlists and recompute tour profiles |

## Getting API keys

Every contributor and every deployment uses **its own keys**. Keys go in `.env`, which is git-ignored. Never commit them. `.env.example` lists every variable.

| Variable(s) | Service | Where to get it |
|-------------|---------|-----------------|
| `SETLISTFM_API_KEY` | setlist.fm | Create a setlist.fm account, then apply for a key at <https://www.setlist.fm/settings/api>. Free for non-commercial use. Docs: <https://api.setlist.fm/docs/1.0/index.html> |
| `MUSICBRAINZ_USER_AGENT` | MusicBrainz | No key needed. Set a meaningful User-Agent with an app name, version and contact, for example `concert-prep/0.1.0 ( you@example.com )`. Rules: <https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting> |
| `TICKETMASTER_API_KEY` | Ticketmaster Discovery API | Register at <https://developer.ticketmaster.com/> and create an app. The "Consumer Key" is the API key. |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI` | Spotify Web API | Create an app at <https://developer.spotify.com/dashboard>. Add `http://127.0.0.1:3000/api/auth/spotify/callback` as a redirect URI (Spotify does not accept `localhost` for new redirect URIs; use the loopback IP). See the note below about development mode. |
| `APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_KEY_ID`, `APPLE_MUSIC_PRIVATE_KEY` | Apple MusicKit | Requires an Apple Developer Program membership. Create a MusicKit key under Certificates, Identifiers & Profiles at <https://developer.apple.com/account/resources/authkeys/list>. Optional until the Apple Music provider is implemented. |
| `DATABASE_URL` | Postgres | `docker compose` gives you a local one. For hosting, Neon or Supabase free tiers work. |
| `REDIS_URL` | Redis (optional) | Local via `docker compose`. Leave empty to use Postgres-only caching. |
| `SESSION_SECRET` | This app | A random string of at least 32 characters, for example `openssl rand -base64 32`. |
| `APP_BASE_URL` | This app | `http://127.0.0.1:3000` locally. |

**Spotify development mode.** A new Spotify app runs in development mode. As of February 2026, Spotify limits development-mode apps to a handful of allowlisted users (five at the time of writing), requires the app owner to have Spotify Premium, and allows one development-mode client ID per developer. Add yourself and your testers in the dashboard under *User Management*. Extended quota for a public launch needs an application and approval from Spotify, and the bar is high. Anonymous preview and plain-list export work without any Spotify sign-in. See [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md#spotify-web-api).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): system design, data model, request flows, security
- [docs/PROCESSING.md](docs/PROCESSING.md): normalization, matching, aggregation, spoiler dial
- [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md): each external API, its limits and its terms
- [docs/ROADMAP.md](docs/ROADMAP.md): milestones
- [CONTRIBUTING.md](CONTRIBUTING.md): how to help

## Data attribution

concert-prep stands on other people's data. Please keep these credits in any deployment.

- **Setlist data** comes from [setlist.fm](https://www.setlist.fm), used under the setlist.fm API terms for non-commercial use. Every playlist links back to the setlist.fm pages of the shows it was built from. This repository does **not** contain and must not ship dumps of setlist.fm data; each deployment fetches its own data with its own key.
- **Artist, recording and release data** comes from [MusicBrainz](https://musicbrainz.org). MusicBrainz core data is released under CC0.
- **Tour dates** come from the [Ticketmaster Discovery API](https://developer.ticketmaster.com/).
- **Track metadata and playlists** come from [Spotify](https://www.spotify.com) (and, later, Apple Music). Content from Spotify is shown with Spotify attribution and links back to Spotify, and is cached only as the Spotify Developer Terms allow.

concert-prep is not affiliated with or endorsed by setlist.fm, MusicBrainz, Ticketmaster, Spotify, Apple or any artist.

## License

[MIT](LICENSE). Copyright 2026 concert-prep contributors.

The MIT license covers this code. It does not cover data fetched from the services above, which stays under each service's own terms.
