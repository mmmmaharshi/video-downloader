# Agent Instructions

- Always respond to the user with `$simple-english` `$i-have-adhd`.
- Question the premise once, up front, when a simpler or sturdier path exists; then do what is chosen. Silence means the requested path is the best one found.
- Analyze thoroughly, then recommend one option with its evidence. Do not hand back menus, and do not hedge.
- Follow the `$coding-standards` skill for every code change, review, and architectural decision in this repository.
- For any code search that needs syntax or structure, use ast-grep. Use text search only when the user asks for it.
- Use the `cyclomatic-complexity` skill on every code change.
- Use Bun (https://bun.sh/llms.txt) as the runtime and package manager for this project.
- The stack is mid-migration to AFE on Cloudflare (see `docs/adr/0003-afe-on-cloudflare-with-scandinavian-ui.md`). Do not reintroduce the pieces ADR-0003 retires.

## Styling

- HeroUI is retired from routes: no HeroUI import remains (styles import removed with the old home). Do not reintroduce it.
- Home UI is Effect UI on the Vercel brand foundation (`https://vercel.com/design.md`): the vendored `app/vercel-brand.css`, its `vbg-*` primitives, Geist, a monochrome document canvas, one 12/6/4 grid, the viewer's light or dark theme, and restraint. No Bootstrap, Tailwind, or Goeist. It lives in `app/effect-home/` (Model, Messages, update, view, Commands as `Command.Service`, fetch lifecycle in `fetch-machine.ts` via `@typeonce/effect-machine`); `app/client/entry.ts` mounts it with `BrowserHost.mount`.
- Keep the foundation's used primitives and tokens unchanged. The unused document-mark classes (wordmark, logo, masthead, identity, document meta) are removed, so no Vercel mark asset is referenced. Page-owned CSS lives in `app/page.css` and uses only `vbg-custom-*` selectors and public `--vbg-*` tokens; never restyle a `vbg-*` primitive.
- Keep the accessible document shell: the `vbg-skip-link` and a quiet `vbg-footer` with the product name. This is not a Vercel product, so do not use the Vercel wordmark or triangle anywhere.

## Effect

- New server logic is an Effect 4 program with dependencies as a Layer and failures as a plain tagged union. Follow the `rumble-effect.ts` pattern: `FetchDeps` service, `Effect.provide` at the seam, `rumbleErrorMessage`-style mapper back to the legacy contract.
- Never change a seam's user-facing contract in the porting commit: `resolve()` still throws `Error`, `Transfer.proxy` still throws `Response` (ADR-0001). Error-currency changes are their own ADR.
- Test Effect code with `Effect.runPromise` / `Effect.flip` and injected Layers under `vitest`. Assert behaviour once, at the `resolve()` / `Transfer.proxy` seam; a per-platform `*-effect.test.ts` keeps only what the seam cannot see, such as the copy each failure tag produces.

## Workflow

- Don't run the dev server. Verify with `bun run verify`.
- Make each change fully verifiable: prefer the real service and a real browser click-through over mocks and fixtures. If no check can fail, say so instead of faking verification.
- Run long-running processes in the foreground so they end with the session. Detach one only when the user asks for a process that outlives the session.
- Production is the Cloudflare Worker `video-downloader`, declared in `cloudflare.config.ts` and shipped with `bun run deploy` (which calls `npx cf deploy`). Do not add Alchemy or Vercel infrastructure.
- A push to `master` also deploys, through Cloudflare Workers Builds: build `bun run verify`, deploy `npx cf deploy` with `DOWNLOAD_SECRET` from the build variable of the same name. Keep `.dev.vars` equal to that value, or a local deploy and a CI deploy will sign with different keys.
- The Cloudflare deploy runs through the `cf` CLI (`npx cf deploy --secrets-file .dev.vars`), configured by `cloudflare.config.ts`. `cf` needs Node, never Bun. The `cf-cli`, `wrangler`, `frameworks-on-cloudflare`, `workers-best-practices`, and `workers-development` skills are installed — consult them before touching deploy config.
- Don't push without the user's permission. Commit locally; the user pushes.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues for `mmmmaharshi/video-downloader`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: the domain doc is `CONTEXT.md` at the root — glossary and seams — plus `docs/adr/`. There is no `GLOSSARY.md` (ADR 0002). See `docs/agents/domain.md`.

# Ultracite (oxlint + oxfmt)

- `bun run check` verifies lint + format; `bun run fix` repairs.
- Don't disable rules to make check pass. When a rule conflicts with real semantics, the exception is an inline disable with a stated reason: `// eslint-disable-next-line <rule> -- why`, or a config entry carrying the same reason.
- Every opt-in preset is on: `js-plugins` (github, sonarjs, react-doctor, TSDoc and JSDoc), `anti-slop`, `shadcn`, `gdp`, and `landmines`.
- Five config-level exceptions, each because the rule contradicts a documented repo rule:
  - `landmines-style/no-comments` — this repo comments the why the code cannot show.
  - `landmines-types/no-explicit-return-types` — Effect programs state their failure union at the call site.
  - `sonarjs/shorthand-property-grouping` — `sort-keys` orders keys alphabetically, so grouping the shorthand ones cannot also pass.
  - `sonarjs/no-undefined-assignment` — the wire contract marks absent fields `undefined` via `Schema.optional`; `null` is not in the type.
  - `sonarjs/no-redundant-optional` — Effect UI requires `exactOptionalPropertyTypes`, under which `?` and `| undefined` differ, so `Schema.optional` wire fields need both.
- Test files turn off `sonarjs/no-hardcoded-ip`, `landmines-testing/no-test-doubles`, and `landmines-testing/no-flake-masking`: fixtures address hosts by literal IP, and tests inject `FetchDeps` layers by design.
- `app/effect-home/*.ts` turns off `sonarjs/function-name`: Effect UI message tags are PascalCase.
- Keep oxlint's `--type-aware` off; doctor expects the stock setup otherwise.

## Editing these rules

- Before adding a rule here or in `$coding-standards`, check it does not already exist; merge into or modify the existing one instead.
- Use canonical engineering terms over explanatory jargon, and keep sentences short.
- Only add a rule that changes behavior on real work. Structure wording per https://raw.githubusercontent.com/mattpocock/skills/refs/heads/main/skills/productivity/writing-for-agents/SKILL.md.
