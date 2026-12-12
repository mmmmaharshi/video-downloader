# ADR-0006: Stock Bootstrap defaults replace the themed palette

Status: superseded by ADR-0007 (dark color mode).

## Context

ADR-0005 ported the home to Bootstrap but kept the near-black canvas and the Geist Pixel typeface. The result still looked like the old Scandinavian UI. The request is a complete, pure Bootstrap design system.

## Decision

- Use the default light theme: no `data-bs-theme`, no palette variables.
- Use the system font stack: remove the Geist package and its import.
- Use Bootstrap components as documented: `card`, `form-control`, `btn btn-primary`, `btn btn-outline-*`, `alert`.
- Keep `app/app.css` to the Bootstrap import alone.

## Consequences

- The page looks like stock Bootstrap. The brand typeface and the near-black canvas are gone.
- The font assets leave the build; the CSS is the Bootstrap bundle alone.
- Dark mode can return with `data-bs-theme="dark"` and Bootstrap's own dark palette. A custom palette or typeface needs a new decision.
