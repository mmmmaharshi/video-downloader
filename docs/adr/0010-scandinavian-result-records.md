# ADR-0010: Scandinavian pass on the result records

Status: superseded by ADR-0011 (cards) and ADR-0012 (actions).

## Context

ADR-0008 applied the Scandinavian tokens but kept the Bootstrap card per result. A full review against the design system found the card carried two boundaries (fill and border), the controls sat at body weight, the loading label repeated in two places, and the fetch error used the low-contrast secondary ink.

## Decision

- Results are records separated by 48 px of space: no card fill, no border. Media, title, metadata, and actions group by proximity.
- Result actions use default-size Bootstrap buttons (38 px, not 31 px) with 500 weight.
- `Fetch` keeps its label while disabled; the `role="status"` line alone announces the loading state.
- Fetch failures use Bootstrap's `text-danger-emphasis`, which is the accessible red on the dark canvas.
- The page keeps 24 px side padding on narrow screens.
- The card tokens and rules leave `app.css`.

## Consequences

- One accent remains: the filled `Fetch` button. `Download` is a white outline, GIF actions are grey outlines.
- The result list is quieter and the media is the only large surface.
- Custom CSS is now the two imports, the dark palette, and the button weight token.
