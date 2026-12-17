// Module: GifPalette — map RGBA pixels to nearest palette indexes with one
// persistent RGB555 cache, so a shared palette only searches on a new colour.

import type { GifPalette } from "gifenc";

export interface PaletteMatcher {
  readonly apply: (rgba: Uint8ClampedArray) => Uint8Array;
}

const MISS = 65_535;
const KEY_SPACE = 65_536;

export const createPaletteMatcher = (palette: GifPalette): PaletteMatcher => {
  const count = palette.length;
  const reds = new Uint8Array(count);
  const greens = new Uint8Array(count);
  const blues = new Uint8Array(count);

  for (let index = 0; index < count; index += 1) {
    const color = palette[index];

    if (color !== undefined) {
      reds[index] = color[0] ?? 0;
      greens[index] = color[1] ?? 0;
      blues[index] = color[2] ?? 0;
    }
  }

  const cache = new Uint16Array(KEY_SPACE).fill(MISS);

  const nearest = (r: number, g: number, b: number): number => {
    let best = 0;
    let bestDistance = 1e100;

    for (let index = 0; index < count; index += 1) {
      const dr = (reds[index] ?? 0) - r;
      const dg = (greens[index] ?? 0) - g;
      const db = (blues[index] ?? 0) - b;
      const distance = dr * dr + dg * dg + db * db;

      if (distance <= bestDistance) {
        bestDistance = distance;
        best = index;
      }
    }

    return best;
  };

  return {
    apply: (rgba) => {
      const data = new Uint32Array(
        rgba.buffer,
        rgba.byteOffset,
        // eslint-disable-next-line no-bitwise -- RGBA data is always 4 bytes per pixel
        rgba.byteLength >> 2
      );

      const { length } = data;
      const indexes = new Uint8Array(length);

      for (let index = 0; index < length; index += 1) {
        const color = data[index] ?? 0;
        // eslint-disable-next-line no-bitwise -- RGBA channels unpack from one integer
        const r = color & 0xff;
        // eslint-disable-next-line no-bitwise -- RGBA channels unpack from one integer
        const g = (color >>> 8) & 0xff;
        // eslint-disable-next-line no-bitwise -- RGBA channels unpack from one integer
        const b = (color >>> 16) & 0xff;
        // eslint-disable-next-line no-bitwise -- RGB555 keys pack three channels into one integer
        const key = ((r << 8) & 0xf8_00) | ((g << 2) & 0x03_e0) | (b >> 3);
        let best = cache[key] ?? MISS;

        if (best === MISS) {
          // Use the centre of the RGB555 bucket so every worker maps a key the
          // same way, whichever pixel of its slice appears first.
          // eslint-disable-next-line no-bitwise -- unpack the three RGB555 channels
          const qr = (((key >> 11) & 31) << 3) | 4;
          // eslint-disable-next-line no-bitwise -- unpack the three RGB555 channels
          const qg = (((key >> 5) & 31) << 3) | 4;
          // eslint-disable-next-line no-bitwise -- unpack the three RGB555 channels
          const qb = ((key & 31) << 3) | 4;

          best = nearest(qr, qg, qb);
          cache[key] = best;
        }

        indexes[index] = best;
      }

      return indexes;
    },
  };
};
