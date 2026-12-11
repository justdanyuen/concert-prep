## What this changes

<!-- One or two sentences. Use a Conventional Commits PR title, e.g. "feat(processing): add festival down-weighting". -->

Closes #

## Type

- [ ] feat
- [ ] fix
- [ ] docs
- [ ] test
- [ ] refactor / perf
- [ ] build / ci / chore

## How it was tested

<!-- Commands run, new tests added, manual steps. -->

## Checklist

- [ ] `npm run typecheck` and `npm test` pass locally
- [ ] Processing changes have unit tests (`src/lib/processing/*.test.ts`)
- [ ] Tests use fixtures only; no live API calls
- [ ] No keys, tokens, `.env` files or bulk setlist.fm data committed
- [ ] New env vars added to `.env.example` and `src/lib/config/env.ts`
- [ ] Docs updated if behavior changed (`docs/PROCESSING.md`, `docs/ARCHITECTURE.md`, `docs/DATA_SOURCES.md`)
- [ ] New data source or provider: terms, rate limits and attribution documented in `docs/DATA_SOURCES.md`
- [ ] DB changes are a new numbered migration in `db/migrations/` (no edits to released migrations)

## Screenshots (UI changes)
