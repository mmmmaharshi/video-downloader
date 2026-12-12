# ADR-0009: Goeist Sans is the interface typeface

Status: superseded by ADR-0014.

## Context

ADR-0008 kept the Bootstrap system font stack for a neutral, stock surface. The interface now needs its own voice, chosen from shadcn-labs' Goeist family, a rounded take on Geist.

## Decision

- Depend on the `goeist` package and import its variable Sans stylesheet (`goeist/sans.css`).
- Set `--bs-body-font-family: "Goeist", ui-sans-serif, system-ui, sans-serif`.
- Keep the rest of the Bootstrap and Scandinavian tokens unchanged.

## Consequences

- The build emits Goeist's variable Sans and Sans Italic woff2 files with `font-display: swap`.
- The family ships 100-900 on a variable axis, so the existing 500/600 heading and control weights are honoured.
- Goeist is licensed under the SIL Open Font License 1.1.
