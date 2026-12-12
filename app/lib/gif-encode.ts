// Module: GifEncode — turn a video into a GIF in the browser.
// Capture the clip once by playing it at 2x, then encode every preset from the
// captured frames with one shared palette. No per-frame seeking, no per-frame
// quantization: the two costs that dominated the old path.

import { GIFEncoder, applyPalette, quantize } from "gifenc";

const CAPTURE_SIZE = 512;
const CAPTURE_FPS = 15;
const MAX_SECONDS = 4;
const MAX_KILOBYTES = 500;
const MAX_BYTES = MAX_KILOBYTES * 1000;
const COLORS = 256;
const TRAILER = 0x3b;
const TIMEOUT_MS = 10_000;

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

const timeout = (message: string): Promise<never> =>
  // eslint-disable-next-line promise/avoid-new -- setTimeout has no awaitable form; the promise only bridges it
  new Promise((_resolve, reject) => {
    setTimeout(() => reject(new Error(message)), TIMEOUT_MS);
  });

const withTimeout = <T>(promise: Promise<T>, message: string): Promise<T> =>
  Promise.race([promise, timeout(message)]);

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

const contextOf = (
  canvas: OffscreenCanvas
): OffscreenCanvasRenderingContext2D => {
  const context = canvas.getContext("2d", { willReadFrequently: true });

  if (context === null) {
    throw new Error("The canvas is unavailable.");
  }

  return context;
};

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

// Play the clip at 2x and take the presented frames at the capture rate. This
// decodes in order, so the browser never pays a keyframe seek per frame.
const capturePlayback = async (
  video: HTMLVideoElement,
  count: number
): Promise<ImageData[]> => {
  const context = contextOf(new OffscreenCanvas(CAPTURE_SIZE, CAPTURE_SIZE));
  const frames: ImageData[] = [];
  const targets = Array.from({ length: count }, (_, i) => i / CAPTURE_FPS);

  video.playbackRate = 2;

  // eslint-disable-next-line promise/avoid-new -- playback has no awaitable form; the promise only bridges the frame callbacks
  await new Promise<void>((resolve) => {
    let next = 0;
    let settled = false;

    const finish = (): void => {
      if (settled) {
        return;
      }

      settled = true;
      video.pause();
      resolve();
    };

    const onFrame = (_now: number, metadata: { mediaTime: number }): void => {
      if (settled) {
        return;
      }

      while (
        next < targets.length &&
        metadata.mediaTime >= targets[next] - 0.001
      ) {
        drawSquare(context, video, CAPTURE_SIZE);
        frames.push(context.getImageData(0, 0, CAPTURE_SIZE, CAPTURE_SIZE));
        next += 1;
      }

      if (next >= targets.length) {
        finish();

        return;
      }

      video.requestVideoFrameCallback(onFrame);
    };

    video.addEventListener("ended", finish, { once: true });
    video.requestVideoFrameCallback(onFrame);
    video.play().catch(finish);
  });

  return frames;
};

const captureSeek = async (
  video: HTMLVideoElement,
  count: number
): Promise<ImageData[]> => {
  const context = contextOf(new OffscreenCanvas(CAPTURE_SIZE, CAPTURE_SIZE));
  const frames: ImageData[] = [];

  for (let index = 0; index < count; index += 1) {
    // eslint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- frames must come out in time order
    await seek(video, index / CAPTURE_FPS);
    drawSquare(context, video, CAPTURE_SIZE);
    frames.push(context.getImageData(0, 0, CAPTURE_SIZE, CAPTURE_SIZE));
  }

  return frames;
};

const captureFrames = async (
  video: HTMLVideoElement,
  count: number
): Promise<ImageData[]> => {
  const frames: ImageData[] = await withTimeout(
    capturePlayback(video, count),
    "The video stopped responding."
  ).catch(() => []);

  if (frames.length >= Math.ceil(count * 0.8)) {
    const last = frames.at(-1);

    if (last !== undefined) {
      while (frames.length < count) {
        frames.push(last);
      }
    }

    return frames;
  }

  video.pause();
  video.playbackRate = 1;

  return captureSeek(video, count);
};

const scaleFrames = (frames: ImageData[], size: number): ImageData[] => {
  if (size === CAPTURE_SIZE) {
    return frames;
  }

  const source = new OffscreenCanvas(CAPTURE_SIZE, CAPTURE_SIZE);
  const sourceContext = contextOf(source);
  const target = new OffscreenCanvas(size, size);
  const targetContext = contextOf(target);

  return frames.map((frame) => {
    sourceContext.putImageData(frame, 0, 0);
    targetContext.drawImage(source, 0, 0, size, size);

    return targetContext.getImageData(0, 0, size, size);
  });
};

// One palette for the whole clip: sample spread frames, quantize once. A fixed
// palette makes applyPalette the only per-frame cost.
const sharedPalette = (frames: ImageData[], size: number) => {
  const step = Math.max(1, Math.floor(frames.length / 8));
  const sample = frames.filter((_, index) => index % step === 0).slice(0, 8);
  const side = 96;
  const strip = new OffscreenCanvas(side, side * sample.length);
  const stripContext = contextOf(strip);
  const source = new OffscreenCanvas(size, size);
  const sourceContext = contextOf(source);

  for (const [index, frame] of sample.entries()) {
    sourceContext.putImageData(frame, 0, 0);
    stripContext.drawImage(
      source,
      0,
      0,
      side,
      side,
      0,
      index * side,
      side,
      side
    );
  }

  return quantize(
    stripContext.getImageData(0, 0, side, side * sample.length).data,
    COLORS
  );
};

// A GIF frame block is self-contained, so the prefix up to a whole frame plus
// the trailer is a valid shorter GIF. Pick the largest prefix under the cap.
export const cutToBudget = (
  bytes: Uint8Array<ArrayBuffer>,
  ends: readonly number[],
  budget: number
): { bytes: Uint8Array<ArrayBuffer>; frames: number } | null => {
  let fit: number | undefined;
  let frames = 0;

  for (const end of ends) {
    if (end + 1 <= budget) {
      fit = end;
      frames += 1;
    }
  }

  if (fit === undefined) {
    return null;
  }

  const cut = new Uint8Array(fit + 1);

  cut.set(bytes.subarray(0, fit));
  cut[fit] = TRAILER;

  return { bytes: cut, frames };
};

const encodePreset = (
  captured: ImageData[],
  preset: (typeof PRESETS)[number],
  frameCount: number
): { bytes: Uint8Array<ArrayBuffer>; frames: number } | null => {
  const step = CAPTURE_FPS / preset.fps;

  const picked = Array.from(
    { length: frameCount },
    (_, index) =>
      captured[Math.min(captured.length - 1, Math.round(index * step))]
  );

  const frames = scaleFrames(picked, preset.size);
  const palette = sharedPalette(frames, preset.size);
  const gif = GIFEncoder();
  const ends: number[] = [];

  for (const frame of frames) {
    const index = applyPalette(frame.data, palette);

    gif.writeFrame(index, preset.size, preset.size, {
      delay: 1000 / preset.fps,
      palette,
    });

    const end = gif.bytes().length;

    ends.push(end);

    if (end + 1 > MAX_BYTES) {
      break;
    }
  }

  gif.finish();

  return cutToBudget(gif.bytes(), ends, MAX_BYTES);
};

export const videoToGif = async (src: string): Promise<Blob> => {
  const video = await withTimeout(
    loadVideo(src),
    "The video took too long to load."
  );

  const duration = Math.min(video.duration, MAX_SECONDS);

  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("The video has no readable length.");
  }

  if (video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error("The video has no readable size.");
  }

  const captured = await captureFrames(
    video,
    Math.max(1, Math.round(duration * CAPTURE_FPS))
  );

  let best: { bytes: Uint8Array<ArrayBuffer>; score: number } | null = null;

  for (const preset of PRESETS) {
    const frameCount = Math.max(1, Math.round(duration * preset.fps));
    const ceiling = preset.size * frameCount;

    // A smaller preset cannot beat a better score even with every frame.
    if (best !== null && ceiling <= best.score) {
      break;
    }

    const candidate = encodePreset(captured, preset, frameCount);

    if (candidate !== null) {
      const score = preset.size * candidate.frames;

      if (best === null || score > best.score) {
        best = { bytes: candidate.bytes, score };
      }
    }
  }

  if (best === null) {
    throw new Error(`Could not fit a GIF under ${MAX_KILOBYTES} KB.`);
  }

  return new Blob([best.bytes], { type: "image/gif" });
};
