# ADR-0005: Bootstrap 5.3 replaces Tailwind for the home UI

Status: superseded by ADR-0008 (tokens) and ADR-0009 (typeface).

## Context

ADR-0003 and ADR-0004 built the home UI with Tailwind utilities and the Scandinavian design system. Tailwind was never a product requirement: the home is one form, one list, and a set of buttons. The request is to port the entire UI to the latest Bootstrap and remove the old CSS.

## Decision

- Depend on Bootstrap 5.3.9 (the latest stable line; 6 is alpha) and import its stylesheet from `app/app.css`.
- Use Bootstrap components and utilities in `app/effect-home/home.ts`: container, grid, form control, buttons, list utilities.
- Keep the dark theme with `data-bs-theme="dark"` on `<html>` and override the palette variables in `app/app.css`: near-black body, neutral alpha ink, neutral links.
- Keep the Geist Pixel Variable typeface through `--bs-body-font-family`.
- Remove `tailwindcss` and `@tailwindcss/vite` from the build.

## Consequences

- The CSS bundle grows from about 11 KB to about 230 KB before gzip.
- The page now follows Bootstrap's layout and component shapes, not the Scandinavian system; the palette overrides keep the dark, restrained look.
- Custom CSS is limited to the Bootstrap import, the font variable, and the dark palette variables. New styling is a Bootstrap class first.
- The Scandinavian and Tailwind wording in ADR-0003 and ADR-0004 is superseded for styling only. The rest of those decisions stand.
