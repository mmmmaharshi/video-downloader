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

## Known limits (not yet ported)

- `FetchMachine` is the lifecycle authority under test, but `Home` mirrors its states in a `fetch` Model field instead of running the machine: the transition table is enforced by review, not the runtime.
- Resolve uses `ResolveUrl` (`Command.Service`) with the hand-rolled `recent` + `ReadClock` cache, not a `Query.Service` with `staleTime`.
- Suite has Story + Scene + machine tests; no whole-app Play test yet.
- `HomeFetch` duplicates `FetchStates` because the component Model must be a plain Schema while the machine descriptor is not one.

## Consequences

- `exactOptionalPropertyTypes` is on; wire-contract optionals carry `| undefined` (hence the `sonarjs/no-redundant-optional` exception).
- Snapshot churn risk until Effect UI is versioned; upgrade the pin deliberately, one snapshot at a time with a green `bun run verify`.
- ADR-0003's Foldkit choice is superseded for the UI only; the rest of ADR-0003 (Cloudflare Workers, Effect 4, Scandinavian UI) stands.
