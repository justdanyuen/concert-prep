# Data sources

concert-prep depends on several external APIs. This document lists what we use each one for, which endpoints, how we authenticate, the rate limits we design around, and what each provider's terms require of us.

**Read the providers' own terms before you deploy.** This page is a summary written by contributors, not legal advice, and terms change. Anything marked **verify before launch** is a point where we either could not find an authoritative number or where our reading of the terms is uncertain. Last reviewed: December 2026.

Summary:

| Source | Used for | Auth | Key env var(s) | Required? |
|--------|----------|------|----------------|-----------|
| setlist.fm | Recent setlists per artist | API key header | `SETLISTFM_API_KEY` | Yes |
| MusicBrainz | Artist identity, song to album mapping, tracklists, covers, guests | None (User-Agent) | `MUSICBRAINZ_USER_AGENT` | Yes |
| Ticketmaster Discovery | Tour status, upcoming dates, support acts | API key query param | `TICKETMASTER_API_KEY` | Recommended |
| Spotify Web API | Track search, playlist creation | OAuth 2.0 (client credentials, auth code + PKCE) | `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI` | For Spotify export |
| Apple MusicKit / Apple Music API | Track search, playlist creation (planned) | Developer token (JWT) + Music User Token | `APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_KEY_ID`, `APPLE_MUSIC_PRIVATE_KEY` | For Apple export (planned) |
| Bandsintown, Songkick | Alternative tour-date sources | Varies | not yet | Optional, future |

---

## setlist.fm

- **Docs:** <https://api.setlist.fm/docs/1.0/index.html>
- **API terms:** <https://www.setlist.fm/help/api-terms>
- **Get a key:** <https://www.setlist.fm/settings/api> (requires a setlist.fm account)
- **Client:** `src/lib/sources/setlistfm.ts`

### What we use it for

The core input: what the artist has actually been playing on recent shows. Each setlist becomes a `Show` with `PerformedSong` entries (title, cover info, guest info, tape flag, set and encore markers).

### Endpoints

| Endpoint | Purpose |
|----------|---------|
| `GET /rest/1.0/search/artists?artistName=...` | Fallback artist lookup (we normally search MusicBrainz and use the MBID directly) |
| `GET /rest/1.0/artist/{mbid}/setlists?p={page}` | Recent setlists for an artist, newest first, 20 per page |
| `GET /rest/1.0/setlist/{setlistId}` | Re-fetch a single setlist (recent shows get edited) |
| `GET /rest/1.0/search/setlists?artistMbid=...&date=...` | Find setlists on a specific date, used to find openers at the same venue |

### Auth and format

- Header `x-api-key: <SETLISTFM_API_KEY>`.
- Header `Accept: application/json` (the default response format is XML).
- API version 1.0.

### Rate limits

- The official docs page does not state numbers. Client libraries commonly cite **2 requests per second and 1,440 requests per day** for a standard key, and higher for approved projects. **Verify before launch** (check the response headers and your key's settings page).
- The terms let setlist.fm limit the call rate at any time.
- Our client: 1 request per second, daily budget counter, exponential backoff on 429.

### Terms and attribution

- **Non-commercial only.** Free use is limited to non-commercial purposes. An app whose primary purpose is generating revenue is commercial and needs a separate agreement with setlist.fm. concert-prep must not run ads, sell access, or add affiliate ticket links without revisiting this.
- **Attribution wherever setlist.fm data is used.** Display attribution and use the attribution link provided in each API response (each setlist's `url`), falling back to the setlist.fm homepage. Links must not be `nofollow`. In the UI: a "Source: setlist.fm" credit on the artist page, with links to the setlist.fm pages of the shows the profile was built from (`Show.sourceUrl`).
- **Do not share the API key** with third parties. Each deployment and each contributor uses its own key.
- **No trademarks or logos** without written permission. Use the name "setlist.fm" as text only.
- **No competing product.** We are not a setlist database and must not become one.

### Caching and storage: **verify before launch**

The API terms allow "retaining cached information for short periods" and ask that data be delivered to end users on receipt. Our design stores recent setlists in Postgres so we can aggregate them without re-fetching every show for every request. Our reading:

- We store only setlists inside the current window (about 20 shows per tracked artist), refresh them nightly, and delete raw setlist entries for shows that fall out of the window or for artists no longer tracked (proposed: 30 days after leaving the window).
- What we keep long-term is the derived `TourProfile` (aggregate counts), not copies of setlists.
- We never expose raw setlists through our API in bulk, and **the repository must never contain setlist dumps**. Test fixtures are small, hand-written or heavily trimmed examples.

Whether this retention fits "short periods" is not certain. Before a public launch, ask setlist.fm to confirm, and adjust retention if needed.

---

## MusicBrainz

- **API docs:** <https://musicbrainz.org/doc/MusicBrainz_API>
- **Rate limiting rules:** <https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting>
- **Data licensing:** <https://musicbrainz.org/doc/About/Data_License>
- **Client:** `src/lib/sources/musicbrainz.ts`

### What we use it for

- **Identity:** artist search with disambiguation, so "the band called X" and "the rapper called X" stay separate. MBIDs are the primary key for `Artist` everywhere.
- **Song to album:** map a performed song title to a recording and its canonical release group (studio album preferred).
- **Deep cuts:** tracklists of the albums the tour draws from.
- **Covers and guests:** resolve original artists and guest performers to MBIDs.
- **ISRCs:** when available, used for exact matching on streaming providers.

### Endpoints

| Endpoint | Purpose |
|----------|---------|
| `GET /ws/2/artist?query=...&fmt=json` | Artist search |
| `GET /ws/2/artist/{mbid}?inc=release-groups&fmt=json` | Artist's release groups |
| `GET /ws/2/recording?query=recording:"..." AND arid:{mbid}&fmt=json` | Song title to recordings |
| `GET /ws/2/recording/{mbid}?inc=releases+release-groups+isrcs&fmt=json` | Recording details |
| `GET /ws/2/release?release-group={mbid}&inc=recordings&fmt=json` | Tracklists for a release group's releases |

Base URL: `https://musicbrainz.org/ws/2/`.

### Auth and rate limits

- No key for read-only access.
- **User-Agent is mandatory** and must identify the application, with a version and a contact: `concert-prep/0.1.0 ( https://<your-fork> or you@example.com )`. Set it in `MUSICBRAINZ_USER_AGENT`. Requests with missing or generic user agents may be blocked.
- **Rate limit: 1 request per second on average** per client IP (excess requests get HTTP 503). Our client serializes requests with a 1.1 s spacing and backs off on 503.
- At larger scale, run a local MusicBrainz mirror instead of increasing request rates.

### Terms, attribution and caching

- **Core data is CC0** (public domain dedication): artists, recordings, releases, release groups, tracklists, ISRCs. We can cache it indefinitely and redistribute it.
- Some supplementary data (for example annotations and edit history) is under CC BY-NC-SA. We do not use it.
- Attribution is not legally required for CC0 data, but we credit MusicBrainz in the README and the site footer as a courtesy, and consider donating or sponsoring if the project grows.
- We cache recordings and tracklists for 90 days.

---

## Ticketmaster Discovery API

- **Docs:** <https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/>
- **Getting started and limits:** <https://developer.ticketmaster.com/products-and-docs/apis/getting-started/>
- **Get a key:** register at <https://developer.ticketmaster.com/> and create an app (the Consumer Key is the API key)
- **Client:** `src/lib/sources/ticketmaster.ts`

### What we use it for

- Is this artist touring right now? (`Tour.isActive`)
- Upcoming dates for context (`UpcomingShow`), shown on the artist page.
- Support acts on upcoming events, as candidate openers for `relatedArtists`.

### Endpoints

| Endpoint | Purpose |
|----------|---------|
| `GET /discovery/v2/attractions.json?keyword=...` | Find the artist's attraction id (match by name, then confirm with MusicBrainz external links or upcoming venue overlap) |
| `GET /discovery/v2/events.json?attractionId=...&classificationName=music&sort=date,asc` | Upcoming events and their lineups |

Base URL: `https://app.ticketmaster.com`.

### Auth and rate limits

- Key in the query string: `?apikey=<TICKETMASTER_API_KEY>`. Because the key is in the URL, **redact URLs before logging**.
- Default quota: **5,000 calls per day, 5 requests per second**. Higher limits are granted case by case after a compliance review. Over-quota responses are HTTP 429; headers such as `Rate-Limit-Available` show remaining quota.
- Our budget: about 1 call per tracked artist per night, 2 requests per second.

### Terms and attribution: **verify before launch**

- Use is governed by the Ticketmaster developer Terms of Use and branding guide. The getting-started page asks that Ticketmaster data be represented properly; we did not find exact attribution wording. Read the current terms before launch.
- We link each upcoming date to its Ticketmaster event URL and do not alter event data.
- Caching limits for event data: not confirmed. We keep a 24-hour cache and refresh nightly. **Verify before launch.**
- Coverage is strongest in North America and parts of Europe. Tours elsewhere may show as "not touring" even when they are. The UI should say "no dates found" rather than "not touring".

### Alternatives

- **Bandsintown API** (see Bandsintown's developer documentation): artist-centric event data. Access requires an app id and agreement to the Bandsintown data application terms. Terms around who may get a key have changed over the years. **Verify before use.**
- **Songkick API**: historically good tour data, but new API keys have been hard or impossible to get for hobby projects. **Verify before use.**

Both would plug in behind the same tour-status interface as Ticketmaster.

---

## Spotify Web API

- **Docs:** <https://developer.spotify.com/documentation/web-api>
- **Dashboard (create an app):** <https://developer.spotify.com/dashboard>
- **Developer Terms:** <https://developer.spotify.com/terms>
- **Developer Policy:** <https://developer.spotify.com/policy>
- **Design and branding guidelines:** <https://developer.spotify.com/documentation/design>
- **Client:** `src/lib/providers/spotify.ts`

### What we use it for

- Resolve canonical songs to Spotify track IDs (`ProviderTrack`).
- Create a private playlist in the signed-in user's library and add the tracks.

We do **not** use Spotify for recommendations, related artists or audio features. Those endpoints (`/recommendations`, `/artists/{id}/related-artists`, `/audio-features`, `/audio-analysis` and some others) were deprecated for new apps in November 2024. Related artists come from setlists (openers, guests, covers) instead.

### Endpoints

| Endpoint | Purpose | Token |
|----------|---------|-------|
| `POST https://accounts.spotify.com/api/token` | Client credentials (worker search) and auth code exchange / refresh | n/a |
| `GET https://accounts.spotify.com/authorize` | User authorization (PKCE) | n/a |
| `GET /v1/search?type=track&q=...&limit=10` | Track search, including `isrc:` queries | app or user |
| `GET /v1/me` | Signed-in user's id (display only) | user |
| `POST /v1/me/playlists` | Create a playlist for the current user | user |
| `POST /v1/playlists/{id}/items` | Add tracks (up to 100 URIs per request) | user |

**February 2026 changes** (see the [migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)):

- `POST /users/{user_id}/playlists` was removed; use `POST /me/playlists`.
- `POST /playlists/{id}/tracks` (and other `/tracks` playlist endpoints) were replaced by `/playlists/{id}/items`; the playlist object's `tracks` field became `items`.
- `GET /search` `limit` maximum dropped from 50 to 10 (default 5).
- Per the migration guide, some endpoint changes for existing integrations were postponed. New apps should assume the new endpoints only.

### Auth

- **Worker and anonymous search:** Client Credentials flow with `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`. No user data involved.
- **Export:** Authorization Code with PKCE (S256), scope **`playlist-modify-private` only**. The token exchange runs server-side in `src/app/api/auth/spotify/callback`. Tokens are kept in an encrypted httpOnly session cookie, not in the database.
- **Redirect URI:** must exactly match one registered in the dashboard. For local development use the loopback IP form `http://127.0.0.1:3000/api/auth/spotify/callback`. Spotify stopped accepting `localhost` redirect URIs and requires HTTPS for anything that is not a loopback address. **Verify before launch** against the current dashboard rules.

### Development mode and extended quota

- New apps start in **development mode**. Since February 2026 (new client IDs from February 11, existing ones from March 9, 2026): up to **5 authorized users** per development-mode client ID, the app owner must have **Spotify Premium**, and each developer gets **one** development-mode client ID. Allowlisted users are added in the dashboard under User Management. Source: [Spotify developer blog, February 6, 2026](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security).
- **Extended quota** (public use) requires an application. Since May 2025 the criteria favor "established, scalable, and impactful use cases" ([blog, April 15, 2025](https://developer.spotify.com/blog/2025-04-15-updating-the-criteria-for-web-api-extended-access)); in practice this has been reported as aimed at organizations with a large existing user base. A small non-commercial project may not qualify. **Verify before launch.**
- Consequence for the product: anonymous preview and plain-list export must be first-class, because most visitors may never be able to use Spotify export on a public instance.

### Rate limits

- Spotify computes limits over a rolling 30-second window and does not publish the number; development-mode apps get a lower limit than extended-quota apps. On HTTP 429, wait for `Retry-After` seconds. **Verify before launch** by monitoring 429s.
- We search only unmapped songs, cache mappings, and batch playlist writes (100 URIs per call).

### Terms, attribution and caching

From the Spotify Developer Policy and Terms (read the originals):

- **Attribution:** content shown from Spotify must be credited to Spotify using Spotify's marks per the branding guidelines, and metadata or cover art must link back to the corresponding Spotify item. When we show Spotify-matched tracks, each links to `open.spotify.com`, with Spotify attribution.
- **No standalone metadata product:** we must not offer Spotify metadata or cover art on its own.
- **No derived metrics or ML:** the policy prohibits analyzing Spotify content to create derived metrics or user profiles, and using Spotify content to train ML models. Our statistics come from setlist.fm, not Spotify. Using Spotify's `popularity` field as a ranking tie-breaker is a grey area; **verify before launch**, or drop it.
- **No mixing streams from other services:** the policy forbids products "integrated with streams or any other content from another service". Our multi-provider design writes to one service per export and never mixes playback. **Verify before launch** that offering Spotify and Apple Music side by side is fine.
- **Caching:** the policy sets no fixed duration for content caching that we could find. We store only Spotify track IDs and match scores (`song_provider_tracks`), never titles, artwork, previews or audio from Spotify, and refresh mappings every 30 days. **Verify before launch** against the current Developer Terms.
- **User data:** collect only what is needed, provide an easy way to disconnect, delete a user's personal data within 5 days of disconnection, and publish a privacy policy. We store no Spotify user data by default; a logout clears the session.
- **Commercial use:** generally not allowed for this kind of app.

---

## Apple MusicKit / Apple Music API (planned)

- **Docs:** <https://developer.apple.com/documentation/applemusicapi>
- **MusicKit JS:** <https://developer.apple.com/documentation/musickitjs>
- **Keys:** <https://developer.apple.com/account/resources/authkeys/list> (requires a paid Apple Developer Program membership)
- **Client:** `src/lib/providers/apple-music.ts` (stub)

### What we will use it for

Same as Spotify: resolve songs to Apple Music catalog IDs and create a playlist in the user's library.

### Endpoints (planned)

| Endpoint | Purpose |
|----------|---------|
| `GET /v1/catalog/{storefront}/search?types=songs&term=...` | Catalog search |
| `GET /v1/catalog/{storefront}/songs?filter[isrc]=...` | ISRC lookup |
| `POST /v1/me/library/playlists` | Create a library playlist with tracks |

Base URL: `https://api.music.apple.com`.

### Auth

- **Developer token:** a JWT signed with ES256 using the MusicKit private key (`APPLE_MUSIC_PRIVATE_KEY`), key id (`APPLE_MUSIC_KEY_ID`) and team id (`APPLE_MUSIC_TEAM_ID`). Maximum lifetime is about 6 months; we mint short-lived tokens server-side. **Verify** the current maximum.
- **Music User Token:** obtained in the browser through MusicKit JS when the user authorizes. Apple does not use a standard OAuth redirect flow here, so the "export" flow differs from Spotify's; the token is posted to our server and kept in the encrypted session cookie, like Spotify tokens.
- Storefront: from the user's account (`GET /v1/me/storefront`) for library writes; a default storefront for anonymous search.

### Rate limits and terms: **verify before launch**

- Apple does not publish rate-limit numbers for the Apple Music API; 429 responses are documented. Back off and cache.
- Usage is governed by the Apple Developer Program License Agreement and Apple Music identity guidelines (attribution and badges). Review both before shipping.

---

## Data we never commit

- No API keys, tokens or `.env` files.
- No setlist.fm data beyond small test fixtures.
- No Spotify or Apple catalog data beyond IDs inside test fixtures.
- Database dumps from a running instance are not to be published.
