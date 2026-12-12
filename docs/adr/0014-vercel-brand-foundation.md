# ADR-0014: Vercel brand foundation replaces Bootstrap and Goeist

Status: accepted

## Context

The UI must follow https://vercel.com/design.md. Bootstrap plus the Scandinavian palette and Goeist are a separate visual system. The Vercel guide publishes a foundation stylesheet whose `vbg-*` primitives and `--vbg-*` tokens cover type, color, grid, fields, buttons, and document layout.

## Decision

- Vendor the published foundation as `app/vercel-brand.css` and load it from `app/client/entry.ts`. The unused document-mark classes and their Vercel asset masks are removed; the used primitives, tokens, and themes are unchanged.
- Build the home from the published primitives: `vbg-shell`, `vbg-header`, `vbg-title`, `vbg-lede`, `vbg-field`, `vbg-label`, `vbg-button`, `vbg-actions`, `vbg-meta`, `vbg-error`, `vbg-heading-20`.
- Load Geist from Google Fonts in `index.html`. The foundation sets the font tokens.
- Keep page-owned layout in `app/page.css`, using only `vbg-custom-*` selectors and public `--vbg-*` tokens. Results are records separated by a hairline, not cards.
- Follow the viewer's theme through the foundation. No theme switcher.
- Keep an accessible shell: the `vbg-skip-link` and a quiet `vbg-footer` with the product name. This is a third-party product, so the Vercel wordmark and triangle are not used.
- Remove Bootstrap, its Vite-free CSS import, and Goeist.

## Consequences

- The UI reads as a Vercel document/tool: Geist, monochrome, one grid, restrained controls, evidence-led layout.
- The foundation is 109 KB of CSS, less than the Bootstrap bundle it replaces.
- A page-owned selector can never target a `vbg-*` primitive; new styling stays in the custom namespace.
- The page keeps the guide's layout and accessibility shell without claiming Vercel authorship.

## Sources

- https://vercel.com/design.md, accessed 2026-12-12.
- https://vercel.com/geist/vercel-brand.css, accessed 2026-12-12.
