# ADR-0008: Scandinavian tokens on stock Bootstrap

Status: accepted; amended by ADR-0009 (typeface) and ADR-0012 (component variables and actions).

## Context

ADR-0006 and ADR-0007 moved the home to stock Bootstrap defaults. The request is to keep the stock components but apply the Scandinavian design system.

## Decision

- Keep Bootstrap's components, grid, buttons, cards, and dark color mode.
- Override only the neutral tokens in `app/app.css`: `#0a0a0a` canvas, `#111` card surface, white ink at 100/56/36%, 10% borders.
- Keep the system font stack. Hierarchy comes from size and whitespace, not extra weights.
- One accent: `btn-primary` fills the page's main action (`Fetch`). Result actions are outline buttons.
- Remove the card around the form: one control does not need a container.

## Consequences

- The page reads as a calm neutral surface; Bootstrap blue survives only as the single accent.
- Custom CSS is a token block, not component CSS.
- A brand typeface, tinted neutral, or second accent needs a new decision.
