// Module: GifEncode — turn a video into a GIF in the browser.
// Capture the clip once by playing it fast, then encode presets across all
// cores with one shared palette. Frame blocks are self-contained, so each
// worker encodes a slice and the main thread joins the slices in order.

import { GIFEncoder, quantize } from "gifenc";
import type { GifPalette } from "gifenc";

import { CAPTURE_FPS, CAPTURE_SIZE } from "./gif-encode.protocol";
import type {
  EncodeMessage,
  EncodedMessage,
  FramesMessage,
  WorkerResponse,
} from "./gif-encode.protocol";
import { createPaletteMatcher } from "./gif-palette";

// WhatsApp animated stickers cap at 10 seconds and 500 KB.
const MAX_SECONDS = 10;
const MAX_KILOBYTES = 500;
const MAX_BYTES = MAX_KILOBYTES * 1000;
const COLORS = 256;
const MAX_WORKERS = 16;
const MAX_PLAYBACK_RATE = 4;
const REFRESH_TIMEOUT_MS = 250;
const MAX_DUPLICATE_SHARE = 0.35;
const TIMEOUT_MS = 10_000;
const ENCODE_TIMEOUT_MS = 120_000;
const TRAILER = 0x3b;
const GUESS_TARGET_FRAMES = 40;

// Higher resolution first. The whole clip is encoded at each preset until one
// fits the budget; frames are never dropped. The last preset is the fallback.
const PRESETS = [
  { fps: 15, size: 512 },
  { fps: 12, size: 384 },
  { fps: 12, size: 320 },
  { fps: 10, size: 240 },
  { fps: 8, size: 160 },
  { fps: 6, size: 128 },
  { fps: 4, size: 96 },
  { fps: 3, size: 80 },
  { fps: 2, size: 64 },
] as const;

type Preset = (typeof PRESETS)[number];

interface PlaybackCapture {
  readonly duplicates: number;
  readonly frames: ImageData[];
}

const timeout = (message: string, ms: number): Promise<never> =>
  // eslint-disable-next-line promise/avoid-new -- setTimeout has no awaitable form; the promise only bridges it
  new Promise((_resolve, reject) => {
    setTimeout(() => reject(new Error(message)), ms);
  });

const withTimeout = <T>(
  promise: Promise<T>,
  message: string,
  ms: number = TIMEOUT_MS
): Promise<T> => Promise.race([promise, timeout(message, ms)]);

const frameCountFor = (duration: number, preset: Preset): number =>
  Math.max(1, Math.round(duration * preset.fps));

const guessPresetIndex = (duration: number): number => {
  let guess = 0;
  let closest = Number.POSITIVE_INFINITY;

  for (const [index, preset] of PRESETS.entries()) {
    const distance = Math.abs(
      frameCountFor(duration, preset) - GUESS_TARGET_FRAMES
    );

    if (distance < closest) {
      closest = distance;
      guess = index;
    }
  }

  return guess;
};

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
    throw new Error("This browser cannot prepare the GIF.");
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

const measureRefreshHz = (): Promise<number> =>
  // eslint-disable-next-line promise/avoid-new -- animation frames have no awaitable form; the promise only bridges them
  new Promise((resolve) => {
    const times: number[] = [];

    const tick = (now: number): void => {
      times.push(now);

      if (times.length >= 4) {
        const first = times[0] ?? now;
        const last = times.at(-1) ?? now;
        const span = last - first;

        resolve(span > 0 ? ((times.length - 1) * 1000) / span : 60);

        return;
      }

      requestAnimationFrame(tick);
    };

    requestAnimationFrame(tick);
  });

const playbackRateFor = (refreshHz: number): number => {
  const safe = Math.min(
    MAX_PLAYBACK_RATE,
    Math.floor((refreshHz + 5) / CAPTURE_FPS)
  );

  return Math.max(1, safe);
};

// Play the clip at up to 4x and take the presented frames at the capture rate.
// This decodes in order, so the browser never pays a keyframe seek per frame.
const capturePlayback = async (
  video: HTMLVideoElement,
  count: number,
  rate: number
): Promise<PlaybackCapture> => {
  const context = contextOf(new OffscreenCanvas(CAPTURE_SIZE, CAPTURE_SIZE));
  const frames: ImageData[] = [];

  const targets = Array.from(
    { length: count },
    (_, index) => index / CAPTURE_FPS
  );

  let duplicates = 0;

  video.playbackRate = rate;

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

      const before = next;

      while (next < targets.length) {
        const target = targets[next];

        if (target === undefined || metadata.mediaTime < target - 0.001) {
          break;
        }

        drawSquare(context, video, CAPTURE_SIZE);
        frames.push(context.getImageData(0, 0, CAPTURE_SIZE, CAPTURE_SIZE));
        next += 1;
      }

      if (next - before > 1) {
        duplicates += next - before - 1;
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

  return { duplicates, frames };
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

const padFrames = (frames: ImageData[], count: number): ImageData[] => {
  const last = frames.at(-1);

  if (last === undefined) {
    return frames;
  }

  while (frames.length < count) {
    frames.push(
      new ImageData(
        new Uint8ClampedArray(last.data),
        CAPTURE_SIZE,
        CAPTURE_SIZE
      )
    );
  }

  return frames;
};

const capturePlaybackAttempt = (
  video: HTMLVideoElement,
  count: number,
  rate: number
): Promise<PlaybackCapture | null> =>
  withTimeout(
    capturePlayback(video, count, rate),
    "The video stopped responding.",
    Math.max(TIMEOUT_MS, (count / CAPTURE_FPS) * 1000 + 2000)
  ).catch(() => null);

const captureFrames = async (
  video: HTMLVideoElement,
  count: number
): Promise<ImageData[]> => {
  const minimum = Math.ceil(count * 0.8);

  const accepted = (
    capture: PlaybackCapture | null
  ): capture is PlaybackCapture =>
    capture !== null && capture.frames.length >= minimum;

  const refreshHz = await withTimeout(
    measureRefreshHz(),
    "The video stopped responding.",
    REFRESH_TIMEOUT_MS
  ).catch(() => 60);

  const rate = playbackRateFor(refreshHz);
  let capture = await capturePlaybackAttempt(video, count, rate);

  if (
    accepted(capture) &&
    capture.duplicates > count * MAX_DUPLICATE_SHARE &&
    rate > 1
  ) {
    video.pause();
    video.playbackRate = 1;
    await seek(video, 0).catch(() => null);

    const slower = await capturePlaybackAttempt(
      video,
      count,
      Math.max(1, Math.floor(rate / 2))
    );

    if (accepted(slower) && slower.duplicates < capture.duplicates) {
      capture = slower;
    }
  }

  if (accepted(capture)) {
    return padFrames(capture.frames, count);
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
// palette makes matching each frame the only per-frame colour cost.
const sharedPalette = (frames: ImageData[], size: number): GifPalette => {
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

const paletteFromSamples = (samples: ImageData[]): GifPalette => {
  const side = 96;
  const strip = new OffscreenCanvas(side, side * samples.length);
  const stripContext = contextOf(strip);
  const source = new OffscreenCanvas(CAPTURE_SIZE, CAPTURE_SIZE);
  const sourceContext = contextOf(source);

  for (const [index, frame] of samples.entries()) {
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
    stripContext.getImageData(0, 0, side, side * samples.length).data,
    COLORS
  );
};

// Sequential fallback for browsers without Worker.
const encodePreset = (
  captured: ImageData[],
  preset: Preset,
  frameCount: number
): Uint8Array<ArrayBuffer> => {
  const step = CAPTURE_FPS / preset.fps;

  const picked = Array.from(
    { length: frameCount },
    (_, index) =>
      captured[Math.min(captured.length - 1, Math.round(index * step))]
  );

  const frames = scaleFrames(picked, preset.size);
  const palette = sharedPalette(frames, preset.size);
  const matcher = createPaletteMatcher(palette);
  const gif = GIFEncoder();

  for (const frame of frames) {
    const index = matcher.apply(frame.data);

    gif.writeFrame(index, preset.size, preset.size, {
      delay: 1000 / preset.fps,
      palette,
    });
  }

  gif.finish();

  return gif.bytes();
};

const encodeSequential = (captured: ImageData[], duration: number): Blob => {
  for (const preset of PRESETS) {
    const bytes = encodePreset(
      captured,
      preset,
      frameCountFor(duration, preset)
    );

    if (bytes.length <= MAX_BYTES) {
      return new Blob([bytes], { type: "image/gif" });
    }
  }

  throw new Error(`Could not fit a GIF under ${MAX_KILOBYTES} KB.`);
};

interface WorkerClient {
  error: Error | null;
  fail: ((error: Error) => void) | null;
  next: ((message: EncodedMessage) => void) | null;
  readonly worker: Worker;
}

const createClient = (
  buffers: readonly ArrayBuffer[],
  startIndex: number,
  total: number
): WorkerClient => {
  const worker = new Worker(new URL("gif-encode.worker.ts", import.meta.url), {
    type: "module",
  });

  const client: WorkerClient = { error: null, fail: null, next: null, worker };

  worker.addEventListener(
    "message",
    (event: MessageEvent<WorkerResponse>): void => {
      const { next } = client;

      client.next = null;
      client.fail = null;
      next?.(event.data);
    }
  );

  worker.addEventListener("error", (event: ErrorEvent): void => {
    const { fail } = client;

    client.error = new Error(
      event.message || "The browser stopped the GIF encoder."
    );
    client.next = null;
    client.fail = null;
    fail?.(client.error);
  });

  const message: FramesMessage = { buffers, startIndex, total, type: "frames" };

  // eslint-disable-next-line unicorn/require-post-message-target-origin -- this is Worker.postMessage, which has no targetOrigin
  worker.postMessage(message, [...buffers]);

  return client;
};

const encodeRound = (
  clients: readonly WorkerClient[],
  preset: Preset,
  frameCount: number,
  palette: GifPalette
): Promise<EncodedMessage[]> =>
  Promise.all(
    clients.map(
      (client) =>
        // eslint-disable-next-line promise/avoid-new -- worker replies have no awaitable form; the promise only bridges the reply
        new Promise<EncodedMessage>((resolve, reject) => {
          if (client.error !== null) {
            reject(client.error);

            return;
          }

          client.next = resolve;
          client.fail = reject;

          const message: EncodeMessage = {
            fps: preset.fps,
            frameCount,
            palette,
            size: preset.size,
            type: "encode",
          };

          // eslint-disable-next-line unicorn/require-post-message-target-origin -- this is Worker.postMessage, which has no targetOrigin
          client.worker.postMessage(message);
        })
    )
  );

const joinParts = (
  parts: readonly EncodedMessage[]
): Uint8Array<ArrayBuffer> => {
  const total = parts.reduce((sum, part) => sum + part.bytes.byteLength, 0);
  const out = new Uint8Array(total + 1);
  let offset = 0;

  for (const part of parts) {
    out.set(new Uint8Array(part.bytes), offset);
    offset += part.bytes.byteLength;
  }

  out[total] = TRAILER;

  return out;
};

const uniqueBuffers = (slice: readonly ImageData[]): ArrayBuffer[] => {
  const seen = new Set<ArrayBuffer>();

  return slice.map((frame) => {
    const { buffer } = frame.data;

    if (seen.has(buffer)) {
      const copy = new Uint8Array(frame.data);
      const duplicated = copy.buffer;

      seen.add(duplicated);

      return duplicated;
    }

    seen.add(buffer);

    return buffer;
  });
};

interface EncodeContext {
  readonly clients: readonly WorkerClient[];
  readonly duration: number;
  readonly palette: GifPalette;
}

const createClients = (
  captured: ImageData[],
  workerCount: number
): WorkerClient[] => {
  const count = captured.length;
  const perWorker = Math.ceil(count / workerCount);
  const clients: WorkerClient[] = [];

  for (let index = 0; index < workerCount; index += 1) {
    const start = index * perWorker;
    const slice = captured.slice(start, Math.min(count, start + perWorker));

    if (slice.length > 0) {
      clients.push(createClient(uniqueBuffers(slice), start, count));
    }
  }

  return clients;
};

const encodeCandidate = async (
  { clients, duration, palette }: EncodeContext,
  index: number
): Promise<Uint8Array<ArrayBuffer> | null> => {
  const preset = PRESETS[index];

  if (preset === undefined) {
    return null;
  }

  const parts = await withTimeout(
    encodeRound(clients, preset, frameCountFor(duration, preset), palette),
    "The GIF encoder stopped responding.",
    ENCODE_TIMEOUT_MS
  );

  const totalBytes = parts.reduce(
    (sum, part) => sum + part.bytes.byteLength,
    0
  );

  return totalBytes + 1 <= MAX_BYTES ? joinParts(parts) : null;
};

const searchLower = async (
  context: EncodeContext,
  start: number
): Promise<Uint8Array<ArrayBuffer> | null> => {
  let index = start;

  while (index < PRESETS.length) {
    // eslint-disable-next-line no-await-in-loop -- presets must be tried from better to worse
    const result = await encodeCandidate(context, index);

    if (result !== null) {
      return result;
    }

    index += 1;
  }

  return null;
};

const searchHigher = async (
  context: EncodeContext,
  highStart: number,
  bestStart: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> => {
  let best = bestStart;
  let low = 0;
  let high = highStart;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    // eslint-disable-next-line no-await-in-loop -- binary probes run in order so a failure narrows the lower bound
    const result = await encodeCandidate(context, mid);

    if (result === null) {
      low = mid + 1;
    } else {
      best = result;
      high = mid - 1;
    }
  }

  return best;
};

const searchBest = async (
  context: EncodeContext
): Promise<Uint8Array<ArrayBuffer> | null> => {
  const guess = guessPresetIndex(context.duration);
  const first = await encodeCandidate(context, guess);

  if (first === null) {
    return searchLower(context, guess + 1);
  }

  if (guess === 0) {
    return first;
  }

  const higher = await encodeCandidate(context, guess - 1);

  if (higher === null) {
    return first;
  }

  return searchHigher(context, guess - 2, higher);
};

const encodeParallel = async (
  captured: ImageData[],
  duration: number
): Promise<Blob> => {
  const count = captured.length;

  const cores = Math.max(
    1,
    Math.min(navigator.hardwareConcurrency || 2, MAX_WORKERS)
  );

  const workerCount = Math.max(1, Math.min(cores, count));
  const sampleStep = Math.max(1, Math.floor(count / 8));

  const samples = captured
    .filter((_, index) => index % sampleStep === 0)
    .slice(0, 8);

  const palette = paletteFromSamples(samples);
  const clients = createClients(captured, workerCount);

  try {
    const best = await searchBest({ clients, duration, palette });

    if (best !== null) {
      return new Blob([best], { type: "image/gif" });
    }

    throw new Error(`Could not fit a GIF under ${MAX_KILOBYTES} KB.`);
  } finally {
    for (const client of clients) {
      client.worker.terminate();
    }
  }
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

  if (typeof Worker === "undefined") {
    return encodeSequential(captured, duration);
  }

  return encodeParallel(captured, duration);
};
