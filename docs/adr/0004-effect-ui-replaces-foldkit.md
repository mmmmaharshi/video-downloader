# ADR-0004: Effect UI replaces Foldkit

Status: accepted

## Context

ADR-0003 chose Foldkit 0.170.0 for the UI. Foldkit has since joined Effect (see https://foldkit.dev/blog/foldkit-joins-effect): Foldkit 0.x gets critical fixes only until Effect UI ships with an upgrade guide, and the migration is an upgrade, not a rewrite. Effect UI is in public preview, shipped as `pkg.pr.new` snapshots (not on npm), and requires `exactOptionalPropertyTypes` in `tsconfig.json`.

## Decision

Replace the Foldkit home (`app/foldkit-home/`, `Runtime.run`) with an Effect UI home (`app/effect-home/`, `BrowserHost.mount`):

- `Html.component` with the same Model/Messages/update/view shape.
- Six `Command.Service` definitions mirroring the Foldkit Commands.
- Fetch lifecycle (`Idle`/`Loading`/`Ready`/`Failed`) in `fetch-machine.ts` via `@typeonce/effect-machine` (Effect 4 peer).
- Story/Scene/Play tests replace the `foldkit/story` suite 1:1.
- Pin `@effect/ui` to snapshot `dec1ca9` until it lands on npm.
- Keep the Scandinavian system, dark theme, Geist Pixel typeface, and Tailwind-only layout unchanged.

## Known limits

- `FetchMachine` shares the `HomeMessage` verbs and a conformance test pins the mirror tag-for-tag, but `Home` holds the fetch state itself instead of running the machine: the table is enforced by test, not the runtime (neither library documents an Effect UI + machine binding).
- Resolve runs through `SearchResolve` (`Query.Service`, `staleTime: FRESH_MS`); the hand-rolled `recent` + `ReadClock` cache is gone. Stale-expiry timing itself is owned by the Query runtime and is covered indirectly, not by a TestClock test.
- Suite has Story + Scene + machine + conformance tests; the whole-app Play test lands separately.
- `HomeFetch` duplicates `FetchStates` because the component Model must be a plain Schema while the machine descriptor is not one.
- The six Commands live in `commands.ts` (one file-level disable with reason) instead of the component file: moving them into `home.ts` would only move the `max-classes-per-file` disable to a bigger file.

## Consequences

- `exactOptionalPropertyTypes` is on; wire-contract optionals carry `| undefined` (hence the `sonarjs/no-redundant-optional` exception).
- Snapshot churn risk until Effect UI is versioned; upgrade the pin deliberately, one snapshot at a time with a green `bun run verify`.
- ADR-0003's Foldkit choice is superseded for the UI only; the rest of ADR-0003 (Cloudflare Workers, Effect 4, Scandinavian UI) stands.
