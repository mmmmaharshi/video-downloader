# ADR-0014: Vercel brand foundation replaces Bootstrap and Goeist

Status: accepted

## Context

The UI must follow https://vercel.com/design.md. Bootstrap plus the Scandinavian palette and Goeist are a separate visual system. The Vercel guide publishes a foundation stylesheet whose `vbg-*` primitives and `--vbg-*` tokens cover type, color, grid, fields, buttons, and document layout.

## Decision

- Vendor the published foundation byte-identical as `app/vercel-brand.css` and load it from `app/client/entry.ts`.
- Build the home from the published primitives: `vbg-shell`, `vbg-header`, `vbg-title`, `vbg-lede`, `vbg-field`, `vbg-label`, `vbg-button`, `vbg-actions`, `vbg-meta`, `vbg-error`, `vbg-heading-20`.
- Load Geist and Geist Mono from Google Fonts in `index.html`. The foundation sets the font tokens.
- Keep page-owned layout in `app/page.css`, using only `vbg-custom-*` selectors and public `--vbg-*` tokens. Results are records separated by a hairline, not cards.
- Follow the viewer's theme through the foundation. No theme switcher.
- Use the guide's document shell: `vbg-skip-link`, a `vbg-masthead` with the `vbg-wordmark`, and a `vbg-footer` with the `vbg-logo`. The foundation masks load the official wordmark and triangle.
- Remove Bootstrap, its Vite-free CSS import, and Goeist.

## Consequences

- The UI reads as a Vercel document/tool: Geist, monochrome, one grid, restrained controls, evidence-led layout.
- The foundation is 109 KB of CSS, less than the Bootstrap bundle it replaces.
- A page-owned selector can never target a `vbg-*` primitive; new styling stays in the custom namespace.
- The page carries the same authorship shell as the guide's documents: wordmark in the header, triangle in the footer, skip link first.

## Sources

- https://vercel.com/design.md, accessed 2026-12-12.
- https://vercel.com/geist/vercel-brand.css, accessed 2026-12-12.
