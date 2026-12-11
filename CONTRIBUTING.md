# Contributing to concert-prep

Thanks for helping. This project is small and early, so the most useful contributions right now are the items in [docs/ROADMAP.md](docs/ROADMAP.md), bug reports with clear steps, and fixes to the processing logic backed by tests.

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Development setup

Requirements:

- Node.js 22 or newer
- Docker with Compose (for local Postgres 17 and Redis)
- Git

```bash
git clone https://github.com/<your-fork>/concert-prep.git
cd concert-prep
cp .env.example .env          # fill in your own keys, see below
docker compose up -d
npm install
npm run db:migrate
npm run dev                   # http://127.0.0.1:3000
```

Load data for one artist:

```bash
npm run worker:ingest -- --artist "<artist name>"
```

Before you push:

```bash
npm run typecheck
npm test
```

CI runs these plus `npm run build` on every pull request.

## Your own API keys

Every contributor uses their own keys. Never share keys, and never commit them.

- Keys go in `.env`, which is git-ignored. `.env.example` lists every variable with placeholder values; if you add a variable, add it there too, with a comment.
- The README lists [where to get each key](README.md#getting-api-keys).
- You do not need any keys to run the unit tests.
- If you accidentally commit a key, rotate it with the provider immediately. Removing it in a later commit is not enough.
- Do not paste keys, tokens or cookies into issues, PRs or logs.

For Spotify, your app will be in development mode: add your own Spotify account under *User Management* in the Spotify dashboard, and use `http://127.0.0.1:3000/api/auth/spotify/callback` as the redirect URI.

## Branches and pull requests

- Fork the repo and branch from `main`. Name branches by type and topic: `feat/spoiler-dial`, `fix/medley-split`, `docs/data-sources`.
- Keep PRs focused. One issue per PR is ideal. Large changes: open an issue first to agree on the approach.
- Fill in the PR template. Link the issue (`Closes #123`).
- PRs need passing CI and one approving review before merge. Maintainers squash-merge, so the PR title becomes the commit message on `main`.
- Update docs in the same PR when you change behavior described in `docs/` (especially `docs/PROCESSING.md`).

## Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```
<type>(<optional scope>): <short summary>
```

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`. Useful scopes: `processing`, `sources`, `providers`, `db`, `worker`, `ui`, `api`.

Examples:

```
feat(processing): hold back encore staples unless reveal is on
fix(sources): honor Retry-After on setlist.fm 429 responses
docs: document Ticketmaster quota
```

Breaking changes: add `!` after the type (`feat(db)!: ...`) and explain in the body.

## Testing expectations

- **Processing logic must have unit tests.** Anything in `src/lib/processing/` comes with `*.test.ts` next to it (vitest). Cover the edge cases listed in [docs/PROCESSING.md](docs/PROCESSING.md#10-testing-expectations).
- **No live API calls in tests.** Tests run in CI without keys and must not touch the network. Use fixtures and inject a fake `fetch` or a fake client.
- **Fixtures are small and hand-made.** A fixture should be the smallest setlist or response that shows the case you are testing. Do not commit real setlist.fm responses in bulk, full artist histories, or database dumps; setlist.fm's terms do not allow redistributing their data. Trimmed single responses with made-up or minimal content are fine. Same for Spotify and Apple responses: IDs and the fields you need, nothing more.
- **Determinism.** Use explicit seeds for anything shuffled and pass timestamps in rather than reading the clock.
- Source clients (`src/lib/sources/`) and providers should have tests for parsing and error handling (429, 503, malformed JSON) using recorded-and-trimmed or hand-written fixtures.

## Adding a new streaming provider

Providers implement the `StreamingProvider` interface in `src/lib/providers/types.ts` and return `ProviderTrack` objects (`src/lib/types.ts`).

1. Add the provider id to `StreamingProviderId` in `src/lib/types.ts`.
2. Create `src/lib/providers/<provider>.ts` implementing the interface: track lookup (ISRC first when the provider supports it, then search), scoring with the shared helpers from `src/lib/processing/`, and playlist creation for an authorized user.
3. Register it in `src/lib/providers/index.ts`.
4. Add its env vars to `src/lib/config/env.ts` (optional, so the app still starts without them) and to `.env.example`.
5. Add auth routes under `src/app/api/auth/<provider>/` if it uses OAuth. Follow the Spotify routes: PKCE where supported, `state` check, tokens only in the encrypted session cookie, minimal scopes.
6. Add a section to [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md): endpoints, auth, rate limits, terms, attribution, caching rules. Mark unknowns "verify before launch".
7. Tests with fixtures for search parsing, scoring and playlist creation request building.
8. Add the provider's attribution to the UI and README.

Check the provider's terms first. Some streaming services forbid combining their content with other services' content or limit caching; write down what you found in the PR.

## Adding a new data source

For example Bandsintown or Songkick as a tour-date source.

1. Create `src/lib/sources/<source>.ts` with a typed client that maps responses to the domain types (`Tour`, `UpcomingShow`, `Show`, ...). Do not leak raw response shapes into processing code.
2. Use the shared rate limiter and retry helper; set the limits from the provider's docs, conservatively.
3. Add env vars to `src/lib/config/env.ts` and `.env.example`.
4. If it needs storage, add a new numbered migration in `db/migrations/` (never edit a migration that has been released).
5. Document it in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md), including what may be cached and for how long, and the attribution it requires.
6. Add attribution to the UI and the README's data attribution section.
7. Parsing tests with small fixtures.

## Reporting bugs and requesting features

Use the issue templates. For bugs, include the artist MBID (not just the name), the spoiler level and seed if relevant, and what you expected. Do not include keys or tokens.

Security problems: please do not open a public issue. Contact the maintainers privately at [maintainer contact].

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
