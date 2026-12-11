// Module: GifEncode — turn a video into a GIF in the browser.
// A <video> seeks to each frame time, each square frame is drawn to a canvas,
// and gifenc quantizes it. No worker: the button stays busy while it runs.

import { GIFEncoder, applyPalette, quantize } from "gifenc";

const MAX_SECONDS = 4;
const MAX_BYTES = 500_000;
const COLORS = 256;
const TRAILER = 0x3b;

// Higher resolution first. A clip that fits whole wins; otherwise the cut
// attempt with the most pixels times frames wins, so quality falls before the
// animation gets short.
const PRESETS = [
  { fps: 15, size: 512 },
  { fps: 12, size: 384 },
  { fps: 12, size: 320 },
  { fps: 10, size: 240 },
  { fps: 8, size: 160 },
] as const;

const loadVideo = (src: string): Promise<HTMLVideoElement> => {
  const video = document.createElement("video");

  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";

  // eslint-disable-next-line promise/avoid-new -- media events have no awaitable form; the promise only bridges them
  const loaded = new Promise<HTMLVideoElement>((resolve, reject) => {
    video.addEventListener("loadeddata", () => resolve(video), { once: true });
    video.addEventListener(
      "error",
      () => reject(new Error("This browser cannot play the video.")),
      { once: true }
    );
  });

  video.src = src;

  return loaded;
};

const seek = (video: HTMLVideoElement, time: number): Promise<void> =>
  // eslint-disable-next-line promise/avoid-new -- seek events have no awaitable form; the promise only bridges them
  new Promise((resolve, reject) => {
    // A seek to the current time fires no seeked event.
    if (Math.abs(video.currentTime - time) < 0.001 && video.readyState >= 2) {
      resolve();

      return;
    }

    const cleanup = (): void => {
      video.removeEventListener("seeked", done);
      video.removeEventListener("error", fail);
    };

    const done = (): void => {
      cleanup();
      resolve();
    };

    const fail = (): void => {
      cleanup();
      reject(new Error("Could not read a frame from the video."));
    };

    video.addEventListener("seeked", done);
    video.addEventListener("error", fail);
    video.currentTime = time;
  });

const drawSquare = (
  context: OffscreenCanvasRenderingContext2D,
  video: HTMLVideoElement,
  size: number
): void => {
  const side = Math.min(video.videoWidth, video.videoHeight);

  context.drawImage(
    video,
    (video.videoWidth - side) / 2,
    (video.videoHeight - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size
  );
};

// Encode frames until the next one would pass the budget, then cut the stream
// at the last whole frame and close it with the trailer. A GIF frame block is
// self-contained, so the prefix is a valid shorter GIF and the limit is exact.
const encodeUnderBudget = async (
  video: HTMLVideoElement,
  preset: (typeof PRESETS)[number],
  frameCount: number,
  budget: number
): Promise<{ bytes: Uint8Array<ArrayBuffer>; frames: number } | null> => {
  const { fps, size } = preset;
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext("2d", { willReadFrequently: true });

  if (context === null) {
    throw new Error("The canvas is unavailable.");
  }

  const gif = GIFEncoder();
  const ends: number[] = [];

  for (let frame = 0; frame < frameCount; frame += 1) {
    // eslint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- frames must come out in time order
    await seek(video, frame / fps);
    drawSquare(context, video, size);

    const { data } = context.getImageData(0, 0, size, size);
    const palette = quantize(data, COLORS, { format: "rgb565" });
    const index = applyPalette(data, palette, "rgb565");

    gif.writeFrame(index, size, size, { delay: 1000 / fps, palette });

    const end = gif.bytes().length;

    if (end + 1 > budget) {
      break;
    }

    ends.push(end);
  }

  gif.finish();

  const last = ends.at(-1);

  if (last === undefined) {
    return null;
  }

  const bytes = gif.bytes();
  const cut = new Uint8Array(last + 1);

  cut.set(bytes.subarray(0, last));
  cut[last] = TRAILER;

  return { bytes: cut, frames: ends.length };
};

export const videoToGif = async (src: string): Promise<Blob> => {
  const video = await loadVideo(src);
  const duration = Math.min(video.duration, MAX_SECONDS);

  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("The video has no readable length.");
  }

  if (video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error("The video has no readable size.");
  }

  let best: { bytes: Uint8Array<ArrayBuffer>; score: number } | null = null;

  for (const preset of PRESETS) {
    const frameCount = Math.max(1, Math.round(duration * preset.fps));
    const ceiling = preset.size * frameCount;

    // A smaller preset cannot beat a better score even with every frame.
    if (best !== null && ceiling <= best.score) {
      break;
    }

    // eslint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- each attempt must finish before the next reads the same video
    const candidate = await encodeUnderBudget(
      video,
      preset,
      frameCount,
      MAX_BYTES
    );

    if (candidate !== null) {
      const score = preset.size * candidate.frames;

      if (best === null || score > best.score) {
        best = { bytes: candidate.bytes, score };
      }
    }
  }

  if (best === null) {
    throw new Error("Could not fit a GIF under 500 KB.");
  }

  return new Blob([best.bytes], { type: "image/gif" });
};

// base64 by hand: FileReader is absent in node tests, while arrayBuffer + btoa
// runs in both.
export const blobToDataUrl = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";

  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCodePoint(...bytes.subarray(i, i + 8192));
  }

  return `data:${blob.type};base64,${btoa(binary)}`;
};
