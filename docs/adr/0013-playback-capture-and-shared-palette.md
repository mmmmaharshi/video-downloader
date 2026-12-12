# ADR-0013: Playback capture and a shared palette for GIF encoding

Status: accepted

## Context

The encoder sought the video once per frame and quantized every frame with a 256-colour palette. Per-frame seeking decodes from the nearest keyframe; per-frame quantization reruns the PNN quantizer 60 times.

Measured in Chromium on Linux on 2026-12-12, MDN flower clip (554,058-byte WebM, 4 s used, 512×512, 15 fps, 60 frames):

| Mode                         |  Capture |    Encode |     Total |
| ---------------------------- | -------: | --------: | --------: |
| seek + per-frame palette     | 9,428 ms | 13,852 ms | 23,325 ms |
| seek + shared palette        | 8,149 ms |  1,117 ms |  9,324 ms |
| playback + per-frame palette | 2,043 ms | 15,201 ms | 17,298 ms |
| playback + shared palette    | 2,030 ms |  1,171 ms |  3,253 ms |

Capped app path (preset ladder, 500 KB): 18,352 ms before; 3,381 / 3,344 / 3,358 ms after (median 3,358 ms), output 487 KB, 160×160, 32 frames.

## Decision

- Capture the clip once: play at 2× and read presented frames through `requestVideoFrameCallback`. Fall back to seeking when playback is blocked or the capture times out.
- Quantize one 256-colour palette per preset from eight spread sample frames; `applyPalette` runs per frame.
- Keep the presets, the 500 KB cut, and the size × frames score.

## Consequences

- 5.5× faster on the capped path, 7.2× on the uncapped 512 path.
- Playback takes clip length / 2. A background tab may throttle it and fall back to the slower seek path.
- A shared palette can shift colours versus per-frame palettes. The 512 test output was smaller: 4.41 MB versus 5.13 MB.

## Sources

- MDN, `HTMLVideoElement.requestVideoFrameCallback`, accessed 2026-12-12: https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback
- gifenc README, "quantize once, applyPalette per frame", accessed 2026-12-12: https://github.com/mattdesl/gifenc
