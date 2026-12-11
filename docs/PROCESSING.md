# Processing

This document specifies how raw setlists become a playlist. It is the reference for `src/lib/processing/{normalize,aggregate,spoiler,playlist}.ts` and their tests. Type names refer to `src/lib/types.ts`.

The pipeline:

```
setlist.fm setlists ─▶ Show[] / PerformedSong[]
        │
        ▼  normalize.ts
CanonicalSong (key, title, artistName, isCover)
        │
        ▼  matching (sources/musicbrainz.ts, providers/*)
CanonicalSong + albumTitle/releaseMbid/recordingMbid, ProviderTrack ids
        │
        ▼  aggregate.ts
TourProfile { songs: SongStats[], albumWeights, relatedArtists }
        │
        ▼  spoiler.ts + playlist.ts  (PlaylistRequest)
PlaylistDraft { items: PlaylistItem[] }
```

Every function in `processing/` is pure and deterministic given its inputs (including the seed). No network calls, no clock reads except where a timestamp is passed in. That is what makes it testable with fixtures.

All numbers below (thresholds, shares, weights) are starting values. They live as named constants in code so they can be tuned, and changes should come with a test update and a note here.

## 1. Selecting shows

Input: an artist MBID and the setlists fetched from setlist.fm.

1. Drop setlists with no songs, and setlists dated in the future.
2. Drop **incomplete** setlists: fewer than 5 non-tape songs. (Many setlist.fm entries are started by fans and filled in later.) If dropping them would leave fewer than 3 shows, keep them.
3. Choose the **window**: the most recent 20 shows that belong to the current tour. "Current tour" means the same `tourName` as the most recent show when one is set; otherwise all shows in the last 6 months, cut at the first gap longer than 60 days.
4. Assign each show a weight `w_s`:
   - `1.0` for a regular show,
   - `0.5` for a festival set (`Show.isFestival`). A show is flagged as a festival when setlist.fm reports a festival or event name distinct from the venue, or when its song count is below 60% of the window's median song count.

`showsConsidered` in `TourProfile` is the number of shows in the window (a count, not the weighted sum).

## 2. Title normalization

`normalize.ts` turns `PerformedSong.rawTitle` into a `CanonicalSong.key` (used for grouping and matching) and a display `title` (kept close to the original).

### 2.1 Rules, in order

1. **Unicode**: NFKC normalize; convert curly quotes and apostrophes to straight ones; convert Unicode hyphens and dashes (U+2010 to U+2015, U+2212) to `-`.
2. **Bracketed version tags**: remove parenthesized or bracketed suffixes that describe a version rather than a song: `live`, `live at ...`, `remaster`, `remastered`, `<year> remaster`, `demo`, `radio edit`, `single version`, `album version`, `acoustic`, `piano version`, `stripped`, `extended`, `snippet`. `Reprise` is **kept**, because a reprise is a separate track on most albums.
3. **Dash suffixes**: remove ` - ` suffixes with the same vocabulary, for example ` - Remastered 2011`, ` - Live`, ` - 2015 Remaster`, ` - Radio Edit`.
4. **Featured credits**: remove `(feat. X)`, `[feat. X]`, `(ft. X)`, ` feat. X`, ` featuring X`, `(with X)`. The credited artist is recorded on `PerformedSong.withArtist` when setlist.fm provides it; the title text is not parsed for artists.
5. **Key only**: lowercase; replace `&` with `and`; remove all punctuation (keep letters and digits from any script); collapse whitespace; trim.
6. **Display title**: steps 1 to 4 only, whitespace collapsed, original casing kept.

### 2.2 Special entries

| Case | How it looks on setlist.fm | Handling |
|------|----------------------------|----------|
| Medley | `Song A / Song B` | Split on ` / ` (slash with spaces) into separate entries that share the same `position`. Do not split if the whole string matches a known catalog title for the artist, or if the slash has no surrounding spaces (`Love/Hate`). |
| Tape, intro, interlude | `tape: true` | `isTape = true`. Excluded from statistics, positions and the playlist. |
| Cover | `cover: { mbid, name }` | `coverOf` set. `CanonicalSong.artistName` = the original artist, `isCover = true`. The original artist goes into `relatedArtists` with reason `cover`. |
| Guest | `with: { mbid, name }` | `withArtist` set. Guest goes into `relatedArtists` with reason `guest`. Song is still the main artist's. |
| Snippet or partial | info text contains `snippet` or `partial` | Excluded from statistics. |
| Empty or placeholder | empty name, `Unknown`, `?`, `Encore` | Skipped. |
| Same song, different language title | rare | Not merged automatically; can be merged by recording MBID after matching. |

### 2.3 Examples

| Raw title | Display title | Key |
|-----------|---------------|-----|
| `Anti-Hero` | `Anti-Hero` | `antihero` |
| `Anti‑Hero (Live)` | `Anti-Hero` | `antihero` |
| `Wonderwall - Remastered 2014` | `Wonderwall` | `wonderwall` |
| `Don't Stop Me Now` | `Don't Stop Me Now` | `dont stop me now` |
| `Don’t Stop Me Now (2011 Remaster)` | `Don't Stop Me Now` | `dont stop me now` |
| `Run Away With Me (feat. Someone)` | `Run Away With Me` | `run away with me` |
| `Rock & Roll` | `Rock & Roll` | `rock and roll` |
| `Intro / Song A` (with tape flag on Intro) | `Song A` | `song a` (intro dropped) |
| `Song A / Song B` | `Song A`, `Song B` | `song a`, `song b` |
| `Love/Hate` | `Love/Hate` | `lovehate` |
| `Yesterday (Acoustic)` | `Yesterday` | `yesterday` |
| `Reprise of Song A` | `Reprise of Song A` | `reprise of song a` |

Note that removing hyphens in keys means `anti-hero` and `antihero` collapse. That is intended.

Canonical songs are unique per `(artistMbid, key)`, where `artistMbid` is the performing artist (the tour's artist), even for covers.

## 3. Matching

Matching attaches a recording, an album and provider track IDs to each `CanonicalSong`. It runs in the worker, results are cached (see ARCHITECTURE.md section 5), and it is the only part of processing that needs network access, so it lives in `sources/` and `providers/`, with pure scoring helpers in `processing/` for tests.

### 3.1 MusicBrainz first

For each new canonical song:

1. Search recordings by title and artist MBID (`arid:<mbid>`; for covers, the original artist's MBID when known, else name). Restrict to official releases.
2. Score candidates by title similarity (section 3.3) and keep those with score ≥ 0.90.
3. Choose the **canonical release group** among the candidates' releases:
   - primary type `Album` with no secondary types (excludes Live, Compilation, Soundtrack, Remix, Demo),
   - else primary type `EP`, then `Single`,
   - earliest first-release date wins ties.
4. Set `recordingMbid`, `releaseMbid` (release group, or the earliest release in it) and `albumTitle`.
5. If the recording has ISRCs, keep them for the provider lookup.
6. No candidate above threshold: leave album fields empty. The song can still be a setlist song but cannot contribute to album weights.

For every album with weight ≥ 0.05 (section 5), fetch its tracklist (one representative release, standard edition preferred over deluxe) into `release_tracks`. That is the **deep-cut pool**.

### 3.2 Provider search

For each song that will appear in a playlist and has no fresh mapping:

1. **ISRC lookup** when MusicBrainz gave an ISRC (Spotify search query `isrc:<code>`). Accept if the result's artist matches.
2. Else **structured search**: query `track:"<display title>" artist:"<artist name>"`, take up to 10 results (Spotify's search limit since February 2026).
3. Score each result:

   ```
   score = 0.60 * sim(titleKey, normalize(result.title))
         + 0.30 * sim(artistName, result.primaryArtist)
         + 0.10 * sim(albumTitle, result.albumTitle)        (0.10 redistributed to title if albumTitle unknown)
         - 0.25 if result title has a version tag the source lacks
                (live, remix, karaoke, instrumental, cover, acoustic, sped up, slowed)
         - 0.10 if the result is on a compilation and a studio album version exists
   ```

4. Thresholds:
   - `score ≥ 0.85`: accept.
   - `0.70 ≤ score < 0.85`: accept only if the artist similarity is ≥ 0.95 and no version penalty applied.
   - otherwise: record a miss (`track_id = null`), retried after 7 days.
5. Ties: higher score, then studio album over single over compilation, then provider popularity if available, then lowest ID (for determinism).

The result is stored as a `ProviderTrack` mapping keyed by `(artistMbid, songKey, provider)`.

### 3.3 Similarity function

`sim(a, b)` works on normalized keys (section 2.1 step 5) and returns 0..1:

```
sim(a, b) = max( jaroWinkler(a, b), tokenSetRatio(a, b) )
```

`tokenSetRatio` compares the sets of words, so `the scientist` and `scientist the` score 1.0. Exact key equality short-circuits to 1.0.

## 4. Aggregation

`aggregate.ts` turns the windowed shows into `SongStats[]`. Let `S` be the shows in the window, `w_s` each show's weight (section 1), and for song `k`, `P_k` the shows where `k` was played (non-tape, non-snippet). A song played twice in one show counts once for frequency.

| Field | Formula |
|-------|---------|
| `timesPlayed` | `|P_k|` (raw count, unweighted) |
| `frequency` | `Σ_{s∈P_k} w_s / Σ_{s∈S} w_s` (weighted, 0..1) |
| `encoreRate` | `|{s ∈ P_k : played in encore}| / |P_k|` |
| `avgPosition` | mean over `s ∈ P_k` of `(rank_s(k) - 1) / (n_s - 1)`, where `rank_s` is the 1-based position among non-tape songs and `n_s` the number of non-tape songs in show `s`; `0` if `n_s = 1` |
| `tier` | see below |

**Encore detection.** `PerformedSong.isEncore` is true for songs in any set after the first that setlist.fm marks as an encore. If no set is marked as an encore and there is more than one set, the last set is treated as the encore.

### 4.1 Tiers

| Tier | Rule |
|------|------|
| `core` | `frequency ≥ 0.70` |
| `rotating` | `0.20 ≤ frequency < 0.70` |
| `rare` | `frequency < 0.20` |

Extra rule for small windows: when `showsConsidered < 5`, a song needs `timesPlayed ≥ 2` to be `core` (otherwise it is `rotating`).

### 4.2 Derived flags (not stored in the type, computed in `spoiler.ts`)

- **Encore staple**: `tier = core` and `encoreRate ≥ 0.50`.
- **Surprise**: `tier = rotating`. These are the songs a fan hopes to "get" on their night.
- **Usual opener**: `tier = core` and `avgPosition ≤ 0.05`. **Usual closer**: `tier = core` and `avgPosition ≥ 0.95`.

## 5. Album weights

For each album `a` (grouped by `releaseMbid`, falling back to `albumTitle`):

```
plays_a  = Σ over songs k on album a, excluding covers, of Σ_{s∈P_k} w_s
weight_a = plays_a / Σ_b plays_b
```

Then:

1. Drop albums with `weight_a < 0.05` (a single surprise song from an old record should not pull its whole album in). Re-normalize.
2. Keep at most 6 albums. Re-normalize.
3. Store as `TourProfile.albumWeights`, sorted by weight descending.

Songs without an album (unreleased, new singles not yet on an album, unresolved) do not contribute.

## 6. Related artists

`TourProfile.relatedArtists` is built from:

| Reason | Source |
|--------|--------|
| `opener` | Support acts on the upcoming dates or recent shows (Ticketmaster event lineup, or setlist.fm setlists for other artists at the same venue and date). |
| `guest` | `PerformedSong.withArtist` across the window. |
| `cover` | `PerformedSong.coverOf` across the window. |

Each artist appears once, with the first matching reason in the order opener, guest, cover. They are ordered by how many shows they appeared in.

## 7. Spoiler dial composition

`spoiler.ts` decides **how many** items come from each pool; `playlist.ts` decides **which** ones and in what order.

### 7.1 Pools

| Pool | Members | `PlaylistItem.source` |
|------|---------|----------|
| Core | `tier = core`, excluding encore staples unless `revealSurprises` | `setlist` |
| Rotating | `tier = rotating`; only when `revealSurprises` | `setlist` |
| Deep cuts | Tracks from `release_tracks` of weighted albums, plus `rare` songs. At levels ≥ 25 the pool excludes all core and rotating songs, so setlist songs enter only through the core and rotating quotas. At level 0 nothing is excluded except held-back surprises (rotating songs and encore staples when `revealSurprises` is off), so setlist songs can appear only by chance, with no preference. Tracks under 60 seconds (interludes) are excluded. | `deep-cut` |
| Related | Songs by `relatedArtists`. For a covered artist, a different song by them unless level ≥ 50, where the original of a core cover may be used. | `related-artist` |

### 7.2 Quotas

Let `L = targetLength` (bounded to 10..60), `C` = core pool size, `R` = rotating pool size.

| Level | Setlist share `s` | Related share `r` | Name |
|------:|------:|------:|------|
| 0 | 0.00 | 0.15 | Vibe only |
| 25 | 0.20 | 0.15 | Light |
| 50 | 0.40 | 0.15 | Balanced |
| 75 | 0.60 | 0.10 | Prepared |
| 100 | 1.00 | 0.10 | Full prep |

```
coreQuota =
  level = 0   : 0
  level = 100 : C                       (all eligible core songs; if C > L, L is raised to min(C, 60))
  otherwise   : min(C, max(round(s * L), ceil(level/100 * C)))

rotatingQuota  = revealSurprises ? min(R, round(level/100 * R / 2)) : 0
relatedQuota   = includeRelatedArtists ? round(r * L) : 0     (max 2 songs per related artist)
deepCutQuota   = L - coreQuota - rotatingQuota - relatedQuota
```

If any pool runs short, its unused slots go to deep cuts; if deep cuts run short, to related artists; if both are short, the playlist is simply shorter and the response says so. Slots are never back-filled with extra setlist songs beyond the quota, because that would break the dial's promise.

The `max(round(s * L), ceil(level/100 * C))` term makes each level cover at least that fraction of the core set, even for long playlists.

**Encore staples at 100.** The type comment says level 100 includes every core song. Encore staples are core songs, and with `revealSurprises` off they are held back. That is the one exception: "full prep" means every core song except encore staples, unless surprises are revealed. The UI states this next to the dial.

### 7.3 Example

`L = 30`, `C = 14` (2 of them encore staples, so 12 eligible with surprises hidden), `R = 8`, related on.

Values are shown as "reveal off / reveal on".

| Level | Core | Rotating | Related | Deep cuts | Setlist share of playlist |
|------:|-----:|------:|------:|------:|------:|
| 0 | 0 / 0 | 0 / 0 | 5 | 25 / 25 | 0% guaranteed |
| 25 | 6 / 6 | 0 / 1 | 5 | 19 / 18 | 20% / 23% |
| 50 | 12 / 12 | 0 / 2 | 5 | 13 / 11 | 40% / 47% |
| 75 | 12 / 14 | 0 / 3 | 3 | 15 / 10 | 40% / 57% |
| 100 | 12 / 14 | 0 / 4 | 3 | 15 / 9 | 40% / 60% |

With reveal off the eligible core pool is 12, so it is exhausted from level 50 up and levels 50, 75 and 100 differ only in the related share. With reveal on the core pool is 14: core at 25 is `min(14, max(6, 4)) = 6`, at 50 `min(14, max(12, 7)) = 12`, at 75 `min(14, max(18, 11)) = 14`, at 100 `14`. Related uses `Math.round` (half rounds up), so `0.15 × 30 = 4.5` gives 5.

### 7.4 Picking within pools

All picks use the seeded PRNG (section 8).

- **Core**: when `coreQuota < C`, sample without replacement weighted by `frequency`, so the most-played songs are most likely to be included.
- **Rotating**: weighted by `frequency`.
- **Deep cuts**: split `deepCutQuota` across albums in proportion to `albumWeights` (largest-remainder rounding), then sample uniformly within each album. Prefer standard-edition tracks over bonus tracks.
- **Related**: round-robin over `relatedArtists` in order, picking that artist's best-known tracks (provider popularity if available, else MusicBrainz release order).
- Songs with no provider match stay in the draft; the export step reports them.

## 8. Shuffle and anti-ordering

The output must never reveal the show's running order.

1. **PRNG**: a small seeded generator (for example mulberry32) from `PlaylistRequest.seed`. If no seed is given, the route handler picks one and returns it. Same request + same seed + same `TourProfile` = same playlist.
2. **Shuffle**: Fisher-Yates over all picked items.
3. **Repair passes** (bounded to 50 swaps, each swap with a seeded random position):
   - The first item must not be a usual opener, and the last must not be a usual closer.
   - No two adjacent setlist items may appear in the same relative order and adjacent in the typical show (adjacent in at least 50% of shows where both were played).
   - At levels ≤ 50, no more than 2 setlist items in a row.
   - No more than 2 tracks from the same album in a row.
4. Items do not carry positions, frequencies or encore info. `PlaylistItem.source` exists for testing and for the reveal mode; the default UI does not show it.

Repair passes are best effort. If constraints cannot all be met (for example a very short playlist that is mostly core songs), the result of the last pass is used.

## 9. Few-setlist fallbacks

| Shows in window | Confidence | Behavior |
|-----------------|-----------|----------|
| ≥ 10 | high | Normal. |
| 5 to 9 | medium | Normal; UI notes the profile is based on a few shows. |
| 1 to 4 | low | Extend the window to the previous tour or the last 12 months; older shows get weight `0.5 × w_s`. Core needs `timesPlayed ≥ 2`. The UI suggests a lower dial level. |
| 0 | none | No setlist songs. Album weights come from the artist's most recent studio albums on MusicBrainz: latest 0.5, previous 0.3, one before 0.2. The dial is locked at 0. |

Also:

- **Brand-new album on the tour**: if the most recent studio album was released after the first show in the window, give it at least 0.25 weight, since early shows may underplay it.
- **Regional variation**: profiles are global over the window for now. A later version may weight shows by region when the user tells us where their concert is.

## 10. Testing expectations

- `normalize.test.ts`: every row of the table in section 2.3, plus medley and tape handling.
- `aggregate.test.ts`: frequencies with and without festival weights, tier boundaries at exactly 0.20 and 0.70, encore detection without an explicit encore marker, avgPosition with one-song shows.
- `spoiler.test.ts`: quotas for each level, the example in section 7.3, overflow when pools run short, encore staple exception at 100.
- `playlist.test.ts`: same seed gives same output, different seed gives a different order, repair rules hold on fixtures, no duplicates.

Fixtures are small hand-written or trimmed JSON files under the test directories. They must not be bulk copies of setlist.fm data.
