// Worker: encode one contiguous slice of the captured frames for a preset.
// Frame blocks are self-contained, so the main thread concatenates the slices
// in order, puts the header on slice 0, and appends the trailer once.

import { GIFEncoder } from "gifenc";

import { CAPTURE_FPS, CAPTURE_SIZE } from "./gif-encode.protocol";
import type {
  EncodeMessage,
  FramesMessage,
  WorkerRequest,
  WorkerResponse,
} from "./gif-encode.protocol";
import { createPaletteMatcher } from "./gif-palette";
import type { PaletteMatcher } from "./gif-palette";

declare const self: {
  readonly addEventListener: (
    type: "message",
    listener: (event: MessageEvent<WorkerRequest>) => void
  ) => void;
  readonly postMessage: (
    message: WorkerResponse,
    transfer?: Transferable[]
  ) => void;
};

let frames: ImageData[] = [];
let startIndex = 0;
let total = 0;
let matcher: PaletteMatcher | null = null;

const contextOf = (
  canvas: OffscreenCanvas
): OffscreenCanvasRenderingContext2D => {
  const context = canvas.getContext("2d", { willReadFrequently: true });

  if (context === null) {
    throw new Error("This browser cannot prepare the GIF.");
  }

  return context;
};

const takeFrames = ({
  buffers,
  startIndex: start,
  total: count,
}: FramesMessage): void => {
  startIndex = start;
  total = count;
  frames = buffers.map(
    (buffer) =>
      new ImageData(new Uint8ClampedArray(buffer), CAPTURE_SIZE, CAPTURE_SIZE)
  );
};

const encodeSlice = ({
  fps,
  frameCount,
  palette,
  size,
}: EncodeMessage): WorkerResponse => {
  const step = CAPTURE_FPS / fps;
  const picked: ImageData[] = [];

  for (let index = 0; index < frameCount; index += 1) {
    const captured = Math.min(total - 1, Math.round(index * step));
    const local = captured - startIndex;

    if (local >= 0 && local < frames.length) {
      const frame = frames[local];

      if (frame !== undefined) {
        picked.push(frame);
      }
    }
  }

  if (picked.length === 0) {
    return { bytes: new ArrayBuffer(0), type: "encoded" };
  }

  const needsScale = size !== CAPTURE_SIZE;

  const source = needsScale
    ? new OffscreenCanvas(CAPTURE_SIZE, CAPTURE_SIZE)
    : null;

  const sourceContext = source === null ? null : contextOf(source);
  const target = needsScale ? new OffscreenCanvas(size, size) : null;
  const targetContext = target === null ? null : contextOf(target);
  const gif = GIFEncoder({ auto: false });
  const ownsHeader = startIndex === 0;

  if (ownsHeader) {
    gif.writeHeader();
  }

  matcher ??= createPaletteMatcher(palette);

  for (const [index, frame] of picked.entries()) {
    let scaled = frame;

    if (
      sourceContext !== null &&
      targetContext !== null &&
      target !== null &&
      source !== null
    ) {
      sourceContext.putImageData(frame, 0, 0);
      targetContext.drawImage(source, 0, 0, size, size);
      scaled = targetContext.getImageData(0, 0, size, size);
    }

    const indexed = matcher.apply(scaled.data);
    const first = ownsHeader && index === 0;

    gif.writeFrame(
      indexed,
      size,
      size,
      first
        ? { delay: 1000 / fps, first: true, palette }
        : { delay: 1000 / fps }
    );
  }

  const bytes = gif.bytes();
  const out = new Uint8Array(bytes.byteLength);

  out.set(bytes);

  return { bytes: out.buffer, type: "encoded" };
};

self.addEventListener("message", (event): void => {
  const message = event.data;

  if (message.type === "frames") {
    takeFrames(message);

    return;
  }

  const response = encodeSlice(message);

  self.postMessage(response, [response.bytes]);
});
