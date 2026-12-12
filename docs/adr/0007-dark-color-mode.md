# ADR-0007: Dark color mode with the stock Bootstrap palette

Status: superseded by ADR-0008 (Scandinavian tokens).

## Context

ADR-0006 moved the home to stock Bootstrap defaults with the light theme. The request is dark mode without bringing back the custom palette or typeface.

## Decision

- Set `data-bs-theme="dark"` on `<html>`.
- Keep the stock Bootstrap dark palette and system font.
- Keep `app/app.css` to the Bootstrap import alone.

## Consequences

- The page uses Bootstrap's own dark body, cards, forms, and buttons. No custom variables.
- Switching back to light is removing the attribute.
- A custom dark palette or brand typeface still needs a new decision.
