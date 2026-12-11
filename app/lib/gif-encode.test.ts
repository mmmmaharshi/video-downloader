// The cut is the only part of the encoder that runs headlessly: it takes the
// frame ends the encoder recorded and closes the largest prefix under the cap.
import { describe, expect, test } from "vitest";

import { cutToBudget } from "./gif-encode";

const stream = (length: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from({ length }, (_, index) => index % 251);

describe("cutToBudget", () => {
  test("closes the largest frame prefix that fits", () => {
    const bytes = stream(100);
    const cut = cutToBudget(bytes, [20, 50, 80, 100], 60);

    expect(cut?.frames).toBe(2);
    expect(cut?.bytes.length).toBe(51);
    expect(cut?.bytes.at(-1)).toBe(0x3b);
    expect([...(cut?.bytes.subarray(0, 50) ?? [])]).toEqual([
      ...bytes.subarray(0, 50),
    ]);
  });

  test("drops the frame that crosses the budget", () => {
    const cut = cutToBudget(stream(100), [20, 50, 80, 100], 50);

    expect(cut?.frames).toBe(1);
    expect(cut?.bytes.length).toBe(21);
  });

  test("returns null when even the first frame is over", () => {
    expect(cutToBudget(stream(100), [80, 100], 40)).toBeNull();
  });
});
