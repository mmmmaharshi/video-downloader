# ADR-0016: Parallel GIF encoding across CPU cores

Status: accepted

## Context

ADR-0013 made capture and colour matching cheap, but encoding still ran on one thread. Measured on Linux Chromium with 4 logical cores on 2026-12-18:

| Clip | Old total | Capture | Old encode | New total | New capture | New encode |
| --- | --: | --: | --: | --: | --: | --: |
| MDN flower.webm, 5.1 s | 5,922 ms | 2,550 ms | 3,370 ms | 1,600 ms | 1,330 ms | 270 ms |
| Big Buck Bunny 10 s MP4 | 12,083 ms | 5,100 ms | 6,980 ms | 2,777 ms | 2,550 ms | 227 ms |

The old totals are the median of 0574f7a runs; the new totals are production runs. Both clips finish with full duration, decode cleanly, and stay under 500,000 bytes (267 KB and 272 KB in the recorded runs).

## Decision

- Split captured frames into contiguous slices, one Web Worker per core (capped at 16). Each worker scales its slice, applies the shared palette, and runs its own `GIFEncoder({ auto: false })`; only slice 0 writes the GIF header, and the main thread concatenates slices in order and appends the trailer.
- Keep one persistent RGB555 palette cache per worker. The quantized palette is shared by every frame and preset, so a colour only scans the palette once per worker.
- Skip the canvas scale round-trip when the preset equals the 512 px capture size.
- Measure display refresh and play at up to 4× (2× on 30 Hz). Retry at half rate when repeated captures exceed 35% of targets, preserving the seek fallback when playback is blocked or stalls.
- Guess the starting preset by frame count near 40, check the next better preset, and binary-search upward when it also fits. This finds the highest-quality fitting preset without encoding every larger preset first.

## Consequences

- Wall time falls by about 3.6× on the 5 s clip and 4.3× on the 10 s clip. Capture is now the floor: at 4× it is clip length / 4.
- Worker count follows the user's cores. Browsers without `Worker` keep a single-threaded fallback.
- The preset search assumes GIF size does not grow as presets get smaller and slower. If that ever breaks, output still fits 500 KB and keeps its length, but could skip a slightly better preset.
- The persistent cache uses RGB555 bucket centres instead of gifenc's per-frame first-pixel cache, which keeps workers deterministic and slightly shrinks output.
- The 10 s capture holds 150 full frames (about 150 MB) in memory until transfer; each frame moves once to its worker.

## Sources

- `app/lib/gif-encode.ts`, `app/lib/gif-encode.worker.ts`, `app/lib/gif-palette.ts`, `app/lib/gif-encode.protocol.ts`, 2026-12-18.
- MDN `flower.webm` and `test-videos.co.uk` Big Buck Bunny 10 s clip.
- ADR-0013 and ADR-0015.
