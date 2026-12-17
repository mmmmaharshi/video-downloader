# ADR-0015: Never cut GIF length

Status: accepted

## Context

ADR-0013's encoder cut the GIF frame stream at the 500 KB budget. A detailed clip could lose frames and end up shorter than the captured clip. The request is to keep the GIF's full length.

## Decision

- Encode every frame of the captured clip (up to 10 s, WhatsApp's animated sticker limit) at every preset.
- Try presets from 512 px/15 fps down to 64 px/2 fps and return the first whose whole output is at or under 500 KB.
- If no preset fits, fail the conversion instead of returning an over-sized GIF.
- Keep the 10 s source cap.

## Consequences

- The GIF duration matches the source clip up to 10 s. Quality drops through size and frame rate instead of length.
- The smallest preset, 64 px/2 fps, holds a 10 s clip well under 500 KB, so a successful output is always shareable.
- `cutToBudget` and its tests are deleted.

## Sources

- `app/lib/gif-encode.ts`, 2026-12-12.
