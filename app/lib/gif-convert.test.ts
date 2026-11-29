// Unit tests for the side-effect-free gif surface: sampling, encoding,
// data urls, and support detection with injected environments.

import { describe, expect, test } from "vitest";

import {
  applyPaletteLut,
  buildPaletteSample,
  canCopyGif,
  canUseWebCodecsDecode,
  createPaletteLut,
  diffRect,
  downscaleFrame,
  encodeFrames,
  expandRgb555,
  fromTransferableFrames,
  gifTargetSize,
  lutNearestPaletteIndex,
  markTransparentFrame,
  nearestPaletteIndex,
  resolveTransparentFrame,
  rgb555Key,
  RGB555_BINS,
  sampleFrames,
  shouldThrottleDecodeQueue,
  toTransferableFrames,
  TRANSPARENT_INDEX,
} from "./gif-convert";
import type { GifFrame } from "./gif-convert";

const frame = (seed: number): GifFrame => ({
  data: new Uint8ClampedArray([seed, seed + 1, seed + 2, 255]),
  delayMs: 100,
  height: 1,
  width: 1,
});

// deterministic PRNG so the randomized LUT tests never flake: a plain LCG
// keeps every digit exact below 2^53 with no bit mixing
const lcg = (seed: number): (() => number) => {
  let state = seed;

  return () => {
    state = (1_664_525 * state + 1_013_904_223) % 4_294_967_296;

    return state / 4_294_967_296;
  };
};

// independent reference for the LUT tests: exact squared-euclidean search
// with first-entry-wins ties, written without sharing code with the module
const naiveNearest = (
  r: number,
  g: number,
  b: number,
  palette: number[][]
): number => {
  let best = -1;
  let bestDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < palette.length; i += 1) {
    const p = palette[i];
    const d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2;

    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }

  return best;
};

const solidFrame = (
  r: number,
  g: number,
  b: number,
  width: number,
  height: number
): GifFrame => {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }

  return { data, delayMs: 100, height, width };
};

describe("gif-convert", () => {
  test("sampling keeps a short list whole", () => {
    expect(sampleFrames([frame(1), frame(2)])).toHaveLength(2);
  });

  test("sampling spreads across a long list", () => {
    const frames = Array.from({ length: 60 }, (_, i) => frame(i));

    expect(sampleFrames(frames, 12)).toHaveLength(12);
  });

  test("sampling a single slot keeps the first frame", () => {
    expect(sampleFrames([frame(9), frame(10)], 1)).toEqual([frame(9)]);
  });

  test("encoding a frame produces gif bytes", async () => {
    const bytes = await encodeFrames([frame(200)]);

    expect(bytes.length).toBeGreaterThan(0);
    expect(new TextDecoder().decode(bytes.subarray(0, 6))).toBe("GIF89a");
  });

  test("copying needs both a ClipboardItem and a write", () => {
    expect(
      canCopyGif({
        ClipboardItem: { supports: () => true },
        clipboardWrite: () => {},
      })
    ).toBe(true);
    expect(canCopyGif({})).toBe(false);
    expect(canCopyGif({ ClipboardItem: { supports: () => true } })).toBe(false);
  });
});

describe("palette LUT", () => {
  test("keys span the 32768-entry space and round-trip", () => {
    expect(RGB555_BINS).toBe(32_768);
    expect(rgb555Key(255, 255, 255)).toBe(32_767);
    expect(rgb555Key(0, 0, 0)).toBe(0);

    const [r, g, b] = expandRgb555(rgb555Key(200, 100, 50));
    expect(rgb555Key(r, g, b)).toBe(rgb555Key(200, 100, 50));
  });

  test("LUT matches the naive search on bin representatives", () => {
    const rand = lcg(42);

    for (let round = 0; round < 8; round += 1) {
      const size = 2 + Math.floor(rand() * 254);

      const palette = Array.from({ length: size }, () => [
        Math.floor(rand() * 256),
        Math.floor(rand() * 256),
        Math.floor(rand() * 256),
      ]);

      const lut = createPaletteLut();

      for (let i = 0; i < 200; i += 1) {
        const r = Math.floor(rand() * 256);
        const g = Math.floor(rand() * 256);
        const b = Math.floor(rand() * 256);
        const [er, eg, eb] = expandRgb555(rgb555Key(r, g, b));

        expect(lutNearestPaletteIndex(lut, palette, r, g, b)).toBe(
          naiveNearest(er, eg, eb, palette)
        );
      }
    }
  });

  test("LUT breaks distance ties by first palette entry", () => {
    // representative (8,0,0) is equidistant to all three entries
    const palette = [
      [0, 0, 0],
      [16, 0, 0],
      [8, 8, 0],
    ];

    const lut = createPaletteLut();

    expect(nearestPaletteIndex(8, 0, 0, palette)).toBe(0);
    expect(lutNearestPaletteIndex(lut, palette, 9, 3, 5)).toBe(0);
    expect(lutNearestPaletteIndex(lut, palette, 12, 1, 7)).toBe(0);
  });

  test("LUT contents do not depend on pixel arrival order", () => {
    const rand = lcg(7);

    const palette = Array.from({ length: 64 }, () => [
      Math.floor(rand() * 256),
      Math.floor(rand() * 256),
      Math.floor(rand() * 256),
    ]);

    const pixels = Array.from({ length: 500 }, (): [number, number, number] => [
      Math.floor(rand() * 256),
      Math.floor(rand() * 256),
      Math.floor(rand() * 256),
    ]);

    const forward = createPaletteLut();
    const backward = createPaletteLut();

    for (const [r, g, b] of pixels) {
      lutNearestPaletteIndex(forward, palette, r, g, b);
    }

    for (let i = pixels.length - 1; i >= 0; i -= 1) {
      const [r, g, b] = pixels[i];
      lutNearestPaletteIndex(backward, palette, r, g, b);
    }

    expect(forward).toEqual(backward);
  });

  test("applyPaletteLut maps every pixel through the LUT", () => {
    const palette = [
      [0, 0, 0],
      [255, 255, 255],
    ];

    const rgba = new Uint8ClampedArray([10, 10, 10, 255, 250, 250, 250, 255]);
    const index = applyPaletteLut(rgba, palette, createPaletteLut());

    expect([...index]).toEqual([0, 1]);
  });
});

describe("palette sampling", () => {
  test("2x2 stride keeps the top-left of each block", () => {
    const data = new Uint8ClampedArray(4 * 4 * 4);

    for (let i = 0; i < 16; i += 1) {
      data[i * 4] = i;
      data[i * 4 + 3] = 255;
    }

    const sample = buildPaletteSample([
      { data, delayMs: 100, height: 4, width: 4 },
    ]);

    // blocks (0,0),(2,0),(0,2),(2,2) -> pixel indices 0,2,8,10
    expect(sample).toHaveLength(16);
    expect([sample[0], sample[4], sample[8], sample[12]]).toEqual([
      0, 2, 8, 10,
    ]);
  });

  test("stride rounds odd dimensions up", () => {
    const sample = buildPaletteSample([solidFrame(1, 2, 3, 5, 3)]);

    expect(sample).toHaveLength(3 * 2 * 4);
  });
});

describe("zero-copy worker handoff", () => {
  test("transfer round-trip preserves pixels and moves buffers", () => {
    const frames = [solidFrame(10, 20, 30, 4, 2), solidFrame(40, 50, 60, 4, 2)];
    const { frames: wire, transfer } = toTransferableFrames(frames);

    expect(transfer).toHaveLength(2);
    expect(wire[0]?.buffer).toBe(frames[0]?.data.buffer);

    const rebuilt = fromTransferableFrames(wire);

    expect(rebuilt[0]?.data).toEqual(frames[0]?.data);
    expect(rebuilt[1]?.data).toEqual(frames[1]?.data);
  });

  test("partial views are sliced to an exact buffer", () => {
    const big = new Uint8ClampedArray(32);
    big.fill(9);
    const view = big.subarray(4, 12);

    const { frames: wire, transfer } = toTransferableFrames([
      { data: view, delayMs: 100, height: 1, width: 2 },
    ]);

    expect(wire[0]?.buffer.byteLength).toBe(8);
    expect(transfer).toHaveLength(1);
    expect(
      new Uint8ClampedArray(wire[0]?.buffer ?? new ArrayBuffer(0))
    ).toEqual(new Uint8ClampedArray([9, 9, 9, 9, 9, 9, 9, 9]));
  });

  test("duplicate buffers transfer once", () => {
    const shared = new Uint8ClampedArray([1, 2, 3, 255]);

    const frames: GifFrame[] = [
      { data: shared, delayMs: 100, height: 1, width: 1 },
      { data: shared, delayMs: 100, height: 1, width: 1 },
    ];

    expect(toTransferableFrames(frames).transfer).toHaveLength(1);
  });

  test("downscale keeps small frames as owned copies", () => {
    const original = solidFrame(5, 6, 7, 8, 4);
    const small = downscaleFrame(original);

    expect(small.width).toBe(8);
    expect(small.height).toBe(4);
    expect(small.data).toEqual(original.data);
    expect(small.data).not.toBe(original.data);
  });

  test("downscale shrinks wide frames with nearest-neighbor", () => {
    const wide = solidFrame(100, 150, 200, 240, 120);
    const small = downscaleFrame(wide);

    expect(small.width).toBe(120);
    expect(small.height).toBe(60);
    expect(small.data[0]).toBe(100);
    expect(small.data[1]).toBe(150);
  });
});

describe("webcodecs capability gate", () => {
  test("node has no webcodecs decode, so tests take the fallback", () => {
    expect(canUseWebCodecsDecode()).toBe(false);
  });

  test("target size caps width and keeps aspect", () => {
    expect(gifTargetSize(960, 540)).toEqual({ height: 270, width: 480 });
    expect(gifTargetSize(100, 80)).toEqual({ height: 80, width: 100 });
  });

  test("decode queue throttles at the limit", () => {
    expect(shouldThrottleDecodeQueue(3)).toBe(false);
    expect(shouldThrottleDecodeQueue(4)).toBe(true);
    expect(shouldThrottleDecodeQueue(9, 10)).toBe(false);
  });
});

describe("inter-frame diff", () => {
  test("identical frames have no rect", () => {
    const a = new Uint8Array([1, 2, 3, 4]);

    expect(diffRect(a, new Uint8Array([1, 2, 3, 4]), 2, 2)).toBeNull();
  });

  test("single-pixel change gives a 1x1 rect at the pixel", () => {
    const rect = diffRect(
      new Uint8Array([1, 1, 1, 1]),
      new Uint8Array([1, 1, 9, 1]),
      2,
      2
    );

    expect(rect).toEqual({ height: 1, width: 1, x: 0, y: 1 });
  });

  test("length mismatch is a full-frame change", () => {
    expect(diffRect(new Uint8Array([1]), new Uint8Array([1, 2]), 2, 1)).toEqual(
      { height: 1, width: 2, x: 0, y: 0 }
    );
  });

  test("transparent marking round-trips a gradient exactly", () => {
    const prev = new Uint8Array(256);
    const curr = new Uint8Array(256);

    for (let i = 0; i < 256; i += 1) {
      // smooth gradient with a shifted band: neighbors differ slightly,
      // a few pixels change a lot
      prev[i] = i;
      curr[i] = i < 64 ? (i + 3) % 256 : i;
    }

    const coded = markTransparentFrame(prev, curr);

    // unchanged pixels collapse to the reserved slot, nothing else moves
    expect(coded[100]).toBe(TRANSPARENT_INDEX);
    expect(coded[10]).toBe(curr[10]);
    expect(resolveTransparentFrame(prev, coded)).toEqual(curr);
  });

  test("static scene encodes much smaller than motion", async () => {
    const still = Array.from({ length: 10 }, () => solidFrame(9, 9, 9, 32, 32));

    const motion = Array.from({ length: 10 }, (_, i) =>
      solidFrame(i * 25, 9, 9, 32, 32)
    );

    const [staticBytes, motionBytes] = await Promise.all([
      encodeFrames(still),
      encodeFrames(motion),
    ]);

    expect(new TextDecoder().decode(staticBytes.subarray(0, 6))).toBe("GIF89a");
    expect(staticBytes.length).toBeLessThan(motionBytes.length / 2);
  });

  test("gradient pair encodes a valid gif", async () => {
    const a = solidFrame(0, 0, 0, 16, 16);
    const b = solidFrame(0, 0, 0, 16, 16);

    for (let x = 0; x < 16; x += 1) {
      for (let y = 0; y < 16; y += 1) {
        const o = (y * 16 + x) * 4;
        b.data[o] = Math.round((x / 15) * 255);
        b.data[o + 1] = Math.round((y / 15) * 255);
      }
    }

    const bytes = await encodeFrames([a, b]);

    expect(new TextDecoder().decode(bytes.subarray(0, 6))).toBe("GIF89a");
    expect(bytes.length).toBeGreaterThan(0);
  });
});
