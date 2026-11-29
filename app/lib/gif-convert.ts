// Module: GifConvert — turn an mp4 download into a real GIF file, in the
// browser. Pure functions plus browser fns: extractFrames reads pixels off a
// video element, encodeFrames quantizes one shared palette, convertMp4ToGif
// runs the encode off the main thread with an inline fallback.
// The src is the signed same-origin href, so the canvas stays clean: a
// cross-origin file would taint it and block pixel reads.

export interface GifFrame {
  data: Uint8ClampedArray;
  delayMs: number;
  height: number;
  width: number;
}

// one copy, every app picks the rep it understands
export type ClipboardReps = Record<string, string | Blob>;

// the pieces of browser support the gif copy path needs, injected in tests
// and read from the real environment by callers
export interface GifCopySupport {
  ClipboardItem?:
    | { supports?: ((type: string) => boolean) | undefined }
    | undefined;
  clipboardWrite?: unknown;
}

// globals are probed by reference inside try: referencing a missing one
// throws, which is the only honest existence check outside typeof
const probe = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

const browserGifSupport = (): GifCopySupport => ({
  ClipboardItem: probe(() => ClipboardItem),
  clipboardWrite: probe(() => navigator.clipboard?.write),
});

export const canCopyGif = (
  support: GifCopySupport = browserGifSupport()
): boolean =>
  support.ClipboardItem !== undefined && support.clipboardWrite !== undefined;

// probing the global by reference throws where it does not exist;
// prefetching a conversion is only safe when it can run off the main thread,
// while the encode path itself also falls back inline when the worker fails
export const hasWorker = (): boolean => {
  try {
    return Worker !== undefined;
  } catch {
    return false;
  }
};

// gif holds 256 colors at most: 255 live entries plus one reserved slot,
// which the diff pass uses as the transparent index without ever colliding
// with a real palette color
const MAX_GIF_COLORS = 256;
export const TRANSPARENT_INDEX = MAX_GIF_COLORS - 1;

// one palette for the whole gif: quantize over spread samples instead of
// per frame — faster and stops colors flickering between frames
const MAX_SAMPLE_FRAMES = 12;

export const sampleFrames = (
  frames: GifFrame[],
  max: number = MAX_SAMPLE_FRAMES
): GifFrame[] => {
  if (frames.length <= max) {
    return frames;
  }

  if (max < 2) {
    return frames.slice(0, 1);
  }

  const sampled: GifFrame[] = [];

  for (let i = 0; i < max; i += 1) {
    const frame = frames[Math.round((i * (frames.length - 1)) / (max - 1))];

    if (frame !== undefined) {
      sampled.push(frame);
    }
  }

  return sampled;
};

// RGB555 LUT for the nearest-palette search: 32768 bins (5 bits per
// channel) memoize the exact squared-euclidean search, so every frame after
// the first pays O(1) per pixel instead of O(palette). The cached value is
// computed on the bin representative, not the arriving pixel, which keeps
// results independent of pixel arrival order and bit-identical to the
// uncached search on that representative — ties included, first entry wins.
export const RGB555_BINS = 32 * 32 * 32;

// eslint-disable-next-line eslint/no-bitwise -- RGB555 binning is shift/mask math
export const rgb555Key = (r: number, g: number, b: number): number =>
  // eslint-disable-next-line eslint/no-bitwise -- RGB555 binning is shift/mask math
  ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

// eslint-disable-next-line eslint/no-bitwise -- RGB555 binning is shift/mask math
export const expandRgb555 = (key: number): [number, number, number] => {
  // eslint-disable-next-line eslint/no-bitwise -- RGB555 binning is shift/mask math
  const r5 = (key >> 10) & 31;
  // eslint-disable-next-line eslint/no-bitwise -- RGB555 binning is shift/mask math
  const g5 = (key >> 5) & 31;
  // eslint-disable-next-line eslint/no-bitwise -- RGB555 binning is shift/mask math
  const b5 = key & 31;

  // replicate the top bits into the low ones: monotonic, and shifting the
  // result back down by 3 always recovers the same bin
  // eslint-disable-next-line eslint/no-bitwise -- RGB555 binning is shift/mask math
  return [(r5 << 3) | (r5 >> 2), (g5 << 3) | (g5 >> 2), (b5 << 3) | (b5 >> 2)];
};

// the naive search both the LUT and the tests measure against: exact
// squared euclidean distance, strictly-less comparison so the first palette
// entry wins every tie
export const nearestPaletteIndex = (
  r: number,
  g: number,
  b: number,
  palette: number[][]
): number => {
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < palette.length; i += 1) {
    const entry = palette[i];
    const dr = entry[0] - r;
    const dg = entry[1] - g;
    const db = entry[2] - b;
    const dist = dr * dr + dg * dg + db * db;

    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }

  return best;
};

export const createPaletteLut = (): Int16Array =>
  new Int16Array(RGB555_BINS).fill(-1);

export const lutNearestPaletteIndex = (
  lut: Int16Array,
  palette: number[][],
  r: number,
  g: number,
  b: number
): number => {
  const key = rgb555Key(r, g, b);
  const hit = lut[key];

  if (hit >= 0) {
    return hit;
  }

  const [er, eg, eb] = expandRgb555(key);
  const index = nearestPaletteIndex(er, eg, eb, palette);
  lut[key] = index;

  return index;
};

export const applyPaletteLut = (
  rgba: Uint8ClampedArray,
  palette: number[][],
  lut: Int16Array
): Uint8Array => {
  const count = Math.floor(rgba.length / 4);
  const index = new Uint8Array(count);

  for (let i = 0; i < count; i += 1) {
    const o = i * 4;
    index[i] = lutNearestPaletteIndex(
      lut,
      palette,
      rgba[o],
      rgba[o + 1],
      rgba[o + 2]
    );
  }

  return index;
};

// 2x2 spatial stride for palette sampling: the top-left pixel of each 2x2
// block. Quantization only needs the color distribution, so a quarter of
// the pixels keeps the same palette while cutting quantize input 4x. The
// temporal stride (12 of 60 frames via sampleFrames) is unchanged.
export const PALETTE_STRIDE = 2;

export const buildPaletteSample = (frames: GifFrame[]): Uint8Array => {
  let total = 0;

  for (const frame of frames) {
    total +=
      Math.ceil(frame.width / PALETTE_STRIDE) *
      Math.ceil(frame.height / PALETTE_STRIDE) *
      4;
  }

  const out = new Uint8Array(total);
  let offset = 0;

  for (const frame of frames) {
    const { data, height, width } = frame;

    for (let y = 0; y < height; y += PALETTE_STRIDE) {
      for (let x = 0; x < width; x += PALETTE_STRIDE) {
        const s = (y * width + x) * 4;
        out[offset] = data[s];
        out[offset + 1] = data[s + 1];
        out[offset + 2] = data[s + 2];
        out[offset + 3] = data[s + 3];
        offset += 4;
      }
    }
  }

  return out;
};

// bounding box of changed indices between two frames, or null when they
// match. A length mismatch is a full-frame change, never identical.
export interface DiffRect {
  height: number;
  width: number;
  x: number;
  y: number;
}

interface ScanBounds {
  maxX: number;
  maxY: number;
  minX: number;
  minY: number;
}

const emptyScanBounds = (width: number, height: number): ScanBounds => ({
  maxX: -1,
  maxY: -1,
  minX: width,
  minY: height,
});

const includePixel = (
  bounds: ScanBounds,
  x: number,
  y: number
): ScanBounds => ({
  maxX: Math.max(bounds.maxX, x),
  maxY: Math.max(bounds.maxY, y),
  minX: Math.min(bounds.minX, x),
  minY: Math.min(bounds.minY, y),
});

export const diffRect = (
  prev: Uint8Array,
  curr: Uint8Array,
  width: number,
  height: number
): DiffRect | null => {
  if (prev.length !== curr.length) {
    return { height, width, x: 0, y: 0 };
  }

  let bounds = emptyScanBounds(width, height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (prev[y * width + x] !== curr[y * width + x]) {
        bounds = includePixel(bounds, x, y);
      }
    }
  }

  if (bounds.maxX < 0) {
    return null;
  }

  return {
    height: bounds.maxY - bounds.minY + 1,
    width: bounds.maxX - bounds.minX + 1,
    x: bounds.minX,
    y: bounds.minY,
  };
};

// mark pixels the viewer already holds as transparent: the decoder
// composites them over the previous frame, LZW crushes the runs, and the
// resolve helper below proves the mapping loses nothing
export const markTransparentFrame = (
  prev: Uint8Array,
  curr: Uint8Array,
  transparentIndex: number = TRANSPARENT_INDEX
): Uint8Array => {
  const coded = Uint8Array.from(curr);

  if (prev.length !== curr.length) {
    return coded;
  }

  for (let i = 0; i < coded.length; i += 1) {
    if (coded[i] === prev[i]) {
      coded[i] = transparentIndex;
    }
  }

  return coded;
};

// test seam for the diff pass: compositing the transparent runs over the
// previous indices must rebuild the current frame exactly — the encoder
// adds no error beyond quantization
export const resolveTransparentFrame = (
  prev: Uint8Array,
  coded: Uint8Array,
  transparentIndex: number = TRANSPARENT_INDEX
): Uint8Array => {
  const out = new Uint8Array(coded.length);

  for (let i = 0; i < coded.length; i += 1) {
    out[i] = coded[i] === transparentIndex ? prev[i] : coded[i];
  }

  return out;
};

export const encodeFrames = async (
  frames: GifFrame[]
): Promise<Uint8Array<ArrayBuffer>> => {
  // dynamic so the encoder loads on first conversion instead of weighing
  // down the initial bundle: gifenc ships CJS without named ESM exports
  const { GIFEncoder, quantize } = await import("gifenc");
  const gif = GIFEncoder();
  const sampled = sampleFrames(frames);

  // one slot short of 256: the last table slot stays reserved for
  // transparency, so the LUT below can never emit it
  const palette = quantize(
    buildPaletteSample(sampled),
    MAX_GIF_COLORS - 1
  ).slice(0, MAX_GIF_COLORS - 1);

  // gifenc pads the color table to 256 entries, so index 255 is encodable
  // yet owned by nobody until the diff pass claims it
  const table: number[][] = [...palette];

  while (table.length < MAX_GIF_COLORS) {
    table.push([0, 0, 0]);
  }

  const lut = createPaletteLut();

  let pending: {
    delay: number;
    height: number;
    index: Uint8Array;
    width: number;
  } | null = null;

  let clean: Uint8Array | null = null;
  let cleanWidth = 0;
  let cleanHeight = 0;
  let first = true;

  for (const frame of frames) {
    const mapped = applyPaletteLut(frame.data, palette, lut);

    const rect =
      clean === null ||
      cleanWidth !== frame.width ||
      cleanHeight !== frame.height
        ? { height: frame.height, width: frame.width, x: 0, y: 0 }
        : diffRect(clean, mapped, frame.width, frame.height);

    if (rect === null && pending !== null) {
      // identical to the pending frame: fold its time in, write nothing —
      // a static scene collapses to one frame
      pending.delay += frame.delayMs;
      continue;
    }

    if (pending !== null) {
      gif.writeFrame(pending.index, pending.width, pending.height, {
        delay: pending.delay,
        palette: table,
        transparent: !first,
        transparentIndex: TRANSPARENT_INDEX,
      });
      first = false;
    }

    // the first frame has nothing to composite over, so it stays opaque
    const coded =
      clean === null || clean.length !== mapped.length
        ? mapped
        : markTransparentFrame(clean, mapped);

    pending = {
      delay: frame.delayMs,
      height: frame.height,
      index: coded,
      width: frame.width,
    };
    clean = mapped;
    cleanWidth = frame.width;
    cleanHeight = frame.height;
  }

  if (pending !== null) {
    gif.writeFrame(pending.index, pending.width, pending.height, {
      delay: pending.delay,
      palette: table,
      transparent: !first,
      transparentIndex: TRANSPARENT_INDEX,
    });
  }

  gif.finish();

  return gif.bytes();
};

// an X gif loops for a few seconds; bound the work so a long video cannot hang the tab
const MAX_SECONDS = 6;
const FPS = 10;
const MAX_WIDTH = 480;
const LOAD_TIMEOUT_MS = 15_000;
const SEEK_TIMEOUT_MS = 10_000;

const withTimeout = <T>(
  promise: Promise<T>,
  ms: number,
  what: string
): Promise<T> =>
  Promise.race([
    promise,
    // eslint-disable-next-line promise/avoid-new -- a timeout race has no awaitable form; the promise only bridges setTimeout
    new Promise<T>((_resolve, reject) => {
      setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    }),
  ]);

// shared by the <video> seek loop and the WebCodecs canvas so both capsizing
// paths agree on the output size
export const gifTargetSize = (
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number = MAX_WIDTH
): TargetSize => {
  const scale = Math.min(1, maxWidth / naturalWidth);

  return {
    height: Math.max(1, Math.round(naturalHeight * scale)),
    width: Math.max(1, Math.round(naturalWidth * scale)),
  };
};

const loadVideo = (src: string): Promise<HTMLVideoElement> =>
  // eslint-disable-next-line promise/avoid-new -- media events have no awaitable form; the promise only bridges them
  new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.addEventListener(
      "error",
      () => reject(new Error("video failed to load")),
      { once: true }
    );
    video.addEventListener("loadedmetadata", () => resolve(video), {
      once: true,
    });
    video.src = src;
  });

const grabFrame = (
  video: HTMLVideoElement,
  ctx: CanvasRenderingContext2D,
  at: number
): Promise<ImageData> =>
  // eslint-disable-next-line promise/avoid-new -- seek events have no awaitable form; the promise only bridges them
  new Promise((resolve, reject) => {
    video.addEventListener("error", () => reject(new Error("seek failed")), {
      once: true,
    });
    video.addEventListener(
      "seeked",
      () => {
        ctx.drawImage(video, 0, 0, ctx.canvas.width, ctx.canvas.height);
        resolve(ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height));
      },
      { once: true }
    );

    video.currentTime = at;
  });

const extractFrames = async (src: string): Promise<GifFrame[]> => {
  const video = await withTimeout(
    loadVideo(src),
    LOAD_TIMEOUT_MS,
    "video metadata"
  );

  const duration = Math.min(video.duration || 0, MAX_SECONDS);

  if (duration <= 0) {
    throw new Error("video has no playable duration");
  }

  const { height, width } = gifTargetSize(video.videoWidth, video.videoHeight);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  if (!ctx) {
    throw new Error("canvas 2d unavailable");
  }

  const frames: GifFrame[] = [];

  for (let at = 0; at < duration; at += 1 / FPS) {
    // eslint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- frames must come out in time order
    const image = await withTimeout(
      grabFrame(video, ctx, at),
      SEEK_TIMEOUT_MS,
      `seek to ${at.toFixed(1)}s`
    );

    frames.push({
      data: image.data,
      delayMs: Math.round(1000 / FPS),
      height,
      width,
    });
  }

  return frames;
};

// single-pass decode only runs where the platform has it: VideoDecoder plus
// an OffscreenCanvas to read pixels off. Everywhere else — including tests —
// this stays false and the <video> seek loop above remains the decode path.
export const canUseWebCodecsDecode = (): boolean =>
  probe(() => VideoDecoder) !== undefined &&
  probe(() => OffscreenCanvas) !== undefined &&
  probe(() => VideoFrame) !== undefined;

export interface WebCodecsDecodeOptions {
  fps?: number;
  maxSeconds?: number;
  maxWidth?: number;
}

// pause the demux feed while the decoder works through its backlog:
// decode() buffers, so an unbounded feed pins memory on long clips
export const MAX_DECODE_QUEUE = 4;

export const shouldThrottleDecodeQueue = (
  queueSize: number,
  maxQueue: number = MAX_DECODE_QUEUE
): boolean => queueSize >= maxQueue;

interface Mp4BoxSample {
  cts: number;
  data: ArrayBuffer;
  duration: number;
  is_sync: boolean;
  timescale?: number;
}

interface Mp4BoxVideoTrack {
  codec: string;
  id: number;
  nb_samples: number;
  timescale: number;
  video: { height: number; width: number };
}

interface Mp4BoxFile {
  appendBuffer: (data: ArrayBuffer) => void;
  flush: () => void;
  moov: unknown;
  // the error value is never inspected: it only rejects the awaiting bridge
  onError: ((reason: never) => void) | null;
  onReady: ((info: { videoTracks: Mp4BoxVideoTrack[] }) => void) | null;
  // our calls always pass undefined as user; mp4box echoes it back
  onSamples:
    | ((id: number, user: undefined, samples: Mp4BoxSample[]) => void)
    | null;
  setExtractionOptions: (
    id: number,
    user?: undefined,
    options?: { nbSamples?: number }
  ) => void;
  start: () => void;
}

// the demuxer is an optional peer, loaded only inside the worker decode
// path: the specifier stays a variable so bundlers and tsc never try to
// resolve it, and a failed import rejects back to the seek-loop fallback
const MP4_DEMUXER_SPECIFIER = "mp4box";

const GIF_WORKER_FAILED = "gif worker failed";

export interface TargetSize {
  height: number;
  width: number;
}

const hasCreateFile = (
  value: unknown
): value is { createFile: () => Mp4BoxFile } =>
  value instanceof Object &&
  "createFile" in value &&
  typeof value.createFile === "function";

interface Mp4Demuxer {
  createFile: () => Mp4BoxFile;
}

const loadMp4Demuxer = async (): Promise<Mp4Demuxer> => {
  // eslint-disable-next-line eslint/no-inline-comments -- @vite-ignore must sit inside import() for Vite to honor it
  const mod: unknown = await import(/* @vite-ignore */ MP4_DEMUXER_SPECIFIER);

  if (!hasCreateFile(mod)) {
    throw new Error("mp4 demuxer unavailable");
  }

  return mod;
};

interface SampleEntryBox {
  avcC?: unknown;
  hvcC?: unknown;
  av1C?: unknown;
  vpcC?: unknown;
}

interface SampleEntryBox {
  avcC?: unknown;
  av1C?: unknown;
  hvcC?: unknown;
  vpcC?: unknown;
}

// mp4box ships no types: this names every key the walk below reads.
// Reads still narrow through isObject + instanceof before use.
interface ForeignObject {
  readonly avcC?: unknown;
  readonly av1C?: unknown;
  readonly createFile?: unknown;
  readonly data?: unknown;
  readonly entries?: unknown;
  readonly hvcC?: unknown;
  readonly mdia?: unknown;
  readonly minf?: unknown;
  readonly stbl?: unknown;
  readonly stsd?: unknown;
  readonly traks?: unknown;
  readonly vpcC?: unknown;
}

const isObject = <T>(value: T): value is T & ForeignObject =>
  value instanceof Object;

const moovTraks = (moov: ForeignObject): unknown[] | null => {
  if (!isObject(moov)) {
    return null;
  }

  const { traks } = moov;

  return Array.isArray(traks) ? traks : null;
};

const trackEntries = (trak: ForeignObject): unknown[] | null => {
  if (!isObject(trak)) {
    return null;
  }

  const { mdia } = trak;

  if (!isObject(mdia)) {
    return null;
  }

  const { minf } = mdia;

  if (!isObject(minf)) {
    return null;
  }

  const { stbl } = minf;

  if (!isObject(stbl)) {
    return null;
  }

  const { stsd } = stbl;

  if (!isObject(stsd)) {
    return null;
  }

  const { entries } = stsd;

  return Array.isArray(entries) ? entries : null;
};

const entryBoxes = (entry: ForeignObject): SampleEntryBox | null => {
  if (!isObject(entry)) {
    return null;
  }

  const { avcC, hvcC, av1C, vpcC } = entry;

  if (
    avcC === undefined &&
    hvcC === undefined &&
    av1C === undefined &&
    vpcC === undefined
  ) {
    return null;
  }

  return { avcC, hvcC, av1C, vpcC };
};

const boxData = (box: ForeignObject): Uint8Array | null => {
  if (!isObject(box) || !("data" in box)) {
    return null;
  }

  const { data } = box;

  if (data instanceof Uint8Array) {
    return data;
  }

  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }

  return null;
};

const decoderBoxData = (entry: ForeignObject): Uint8Array | null => {
  const boxes = entryBoxes(entry);

  if (boxes === null) {
    return null;
  }

  for (const box of [boxes.avcC, boxes.hvcC, boxes.av1C, boxes.vpcC]) {
    if (!isObject(box)) {
      continue;
    }

    const data = boxData(box);

    if (data !== null) {
      return data;
    }
  }

  return null;
};

// decoder description (avcC/hvcC/...) from the track's sample entry: several
// box shapes are tried because mp4box versions disagree, and null routes
// the caller back to the seek loop instead of guessing
// eslint-disable-next-line anti-slop/no-unknown-parameters -- mp4box ships no types; this is the I/O boundary and the walk below validates every level structurally
const findDecoderDescription = (moov: unknown): Uint8Array | null => {
  if (!isObject(moov)) {
    return null;
  }

  const traks = moovTraks(moov);

  if (traks === null) {
    return null;
  }

  for (const trak of traks) {
    const entries = isObject(trak) ? trackEntries(trak) : null;

    if (entries === null) {
      continue;
    }

    for (const entry of entries) {
      if (!isObject(entry)) {
        continue;
      }

      const data = decoderBoxData(entry);

      if (data !== null) {
        return data;
      }
    }
  }

  return null;
};

// single-pass mp4 decode for the worker: demux once, feed VideoDecoder with
// queue backpressure, paint each kept frame to an OffscreenCanvas, and close
// every VideoFrame so decoded pixels leave no pressure behind. Never called
// where canUseWebCodecsDecode() is false.
export const decodeMp4WithWebCodecs = async (
  bytes: ArrayBuffer,
  opts: WebCodecsDecodeOptions = {}
): Promise<GifFrame[]> => {
  const fps = opts.fps ?? FPS;
  const maxSeconds = opts.maxSeconds ?? MAX_SECONDS;
  const maxWidth = opts.maxWidth ?? MAX_WIDTH;

  const demuxer = await loadMp4Demuxer();
  const file = demuxer.createFile();

  // eslint-disable-next-line promise/avoid-new -- mp4box signals readiness by callback; the promise only bridges it
  const info = await new Promise<{ videoTracks: Mp4BoxVideoTrack[] }>(
    (resolve, reject) => {
      file.onError = reject;
      file.onReady = resolve;
      file.appendBuffer(bytes);
      file.flush();
    }
  );

  const [track] = info.videoTracks;

  if (!track) {
    throw new Error("no video track");
  }

  const description = findDecoderDescription(file.moov);

  if (!description) {
    throw new Error("unsupported codec entry");
  }

  const size = gifTargetSize(track.video.width, track.video.height, maxWidth);
  const canvas = new OffscreenCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  if (!ctx) {
    throw new Error("canvas 2d unavailable");
  }

  const samples: Mp4BoxSample[] = [];

  await withTimeout(
    // eslint-disable-next-line promise/avoid-new -- mp4box delivers samples by callback; the promise only bridges them
    new Promise<void>((resolve, reject) => {
      file.onError = reject;
      file.onSamples = (_id, _user, batch) => {
        samples.push(...batch);

        if (samples.length >= track.nb_samples) {
          resolve();
        }
      };

      file.setExtractionOptions(track.id, undefined, {
        nbSamples: track.nb_samples,
      });
      file.start();
    }),
    SEEK_TIMEOUT_MS,
    "mp4 demux"
  );

  const frames: GifFrame[] = [];
  const intervalUs = 1_000_000 / fps;
  let lastKept = Number.NEGATIVE_INFINITY;
  let decodeError: Error | DOMException | null = null;

  const decoder = new VideoDecoder({
    error: (error) => {
      decodeError = error;
    },
    output: (videoFrame) => {
      try {
        // keep the 10fps cadence the seek loop produces, single pass
        if (
          videoFrame.timestamp <= maxSeconds * 1_000_000 &&
          videoFrame.timestamp - lastKept >= intervalUs - 1
        ) {
          lastKept = videoFrame.timestamp;
          ctx.drawImage(videoFrame, 0, 0, size.width, size.height);
          const image = ctx.getImageData(0, 0, size.width, size.height);
          frames.push({
            data: image.data,
            delayMs: Math.round(1000 / fps),
            height: size.height,
            width: size.width,
          });
        }
      } finally {
        videoFrame.close();
      }
    },
  });

  try {
    decoder.configure({
      codec: track.codec,
      codedHeight: track.video.height,
      codedWidth: track.video.width,
      description,
    });

    for (const sample of samples) {
      while (shouldThrottleDecodeQueue(decoder.decodeQueueSize)) {
        // eslint-disable-next-line no-await-in-loop, promise/avoid-new -- backpressure is the point: never feed faster than the decoder drains, and yielding to the event loop has no non-Promise equivalent
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      }

      decoder.decode(
        new EncodedVideoChunk({
          data: sample.data,
          duration: sample.duration,
          timestamp: sample.cts,
          type: sample.is_sync ? "key" : "delta",
        })
      );
    }

    await decoder.flush();
  } finally {
    decoder.close();
  }

  if (decodeError) {
    throw decodeError;
  }

  if (frames.length === 0) {
    throw new Error("webcodecs decoded no frames");
  }

  return frames;
};

// the wire form of a frame: views themselves are not transferable, so the
// backing store moves and the worker rebuilds the view on receipt
export interface TransferableFrame {
  buffer: ArrayBuffer;
  delayMs: number;
  height: number;
  width: number;
}

export interface TransferableFrames {
  readonly frames: TransferableFrame[];
  readonly transfer: ArrayBuffer[];
}

const pushUniqueBuffer = (
  transfer: ArrayBuffer[],
  seen: Set<ArrayBuffer>,
  buffer: ArrayBuffer
): void => {
  if (!seen.has(buffer)) {
    seen.add(buffer);
    transfer.push(buffer);
  }
};

export const toTransferableFrames = (
  frames: GifFrame[]
): TransferableFrames => {
  const transfer: ArrayBuffer[] = [];
  const seen = new Set<ArrayBuffer>();

  const wire = frames.map((frame) => {
    const backing = frame.data.buffer;

    // a full view moves as-is; anything else is copied exact first, and
    // duplicates share one buffer entry, which postMessage requires
    if (
      backing instanceof ArrayBuffer &&
      frame.data.byteOffset === 0 &&
      frame.data.byteLength === backing.byteLength
    ) {
      pushUniqueBuffer(transfer, seen, backing);

      return {
        buffer: backing,
        delayMs: frame.delayMs,
        height: frame.height,
        width: frame.width,
      };
    }

    const copy = new Uint8Array(frame.data);

    pushUniqueBuffer(transfer, seen, copy.buffer);

    return {
      buffer: copy.buffer,
      delayMs: frame.delayMs,
      height: frame.height,
      width: frame.width,
    };
  });

  return { frames: wire, transfer };
};

export const fromTransferableFrames = (
  frames: TransferableFrame[]
): GifFrame[] =>
  frames.map((frame) => ({
    data: new Uint8ClampedArray(frame.buffer),
    delayMs: frame.delayMs,
    height: frame.height,
    width: frame.width,
  }));

// cheap copy the sender retains for the inline fallback: a thumbnail keeps
// the fallback encode fast even when the full buffers are already gone
const FALLBACK_MAX_WIDTH = 120;

export const downscaleFrame = (
  frame: GifFrame,
  maxWidth: number = FALLBACK_MAX_WIDTH
): GifFrame => {
  if (frame.width <= maxWidth) {
    // copy: the transfer below detaches the original buffer, so the
    // fallback must own its bytes even when no scaling is needed
    return { ...frame, data: Uint8ClampedArray.from(frame.data) };
  }

  const scale = maxWidth / frame.width;
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));
  const out = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(frame.height - 1, Math.floor(y / scale));

    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(frame.width - 1, Math.floor(x / scale));
      const s = (sy * frame.width + sx) * 4;
      const d = (y * width + x) * 4;
      out[d] = frame.data[s];
      out[d + 1] = frame.data[s + 1];
      out[d + 2] = frame.data[s + 2];
      out[d + 3] = frame.data[s + 3];
    }
  }

  return { data: out, delayMs: frame.delayMs, height, width };
};

export const downscaleFrames = (
  frames: GifFrame[],
  maxWidth: number = FALLBACK_MAX_WIDTH
): GifFrame[] => frames.map((frame) => downscaleFrame(frame, maxWidth));

// zero-copy post: buffers move to the worker instead of cloning all 60
// frames, so the main thread never holds two full copies at once
const encodeInWorker = (frames: GifFrame[]): Promise<Uint8Array<ArrayBuffer>> =>
  // eslint-disable-next-line promise/avoid-new -- worker messages have no awaitable form; the promise only bridges them
  new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("gif-encode.worker.ts", import.meta.url),
      {
        type: "module",
      }
    );

    const done = () => worker.terminate();

    worker.addEventListener(
      "message",
      (event) => {
        const data: unknown =
          event instanceof MessageEvent ? event.data : undefined;

        done();

        if (
          data instanceof Object &&
          "bytes" in data &&
          data.bytes instanceof Uint8Array
        ) {
          resolve(Uint8Array.from(data.bytes));
        } else {
          reject(new Error(GIF_WORKER_FAILED));
        }
      },
      { once: true }
    );

    worker.addEventListener(
      "error",
      () => {
        done();
        reject(new Error(GIF_WORKER_FAILED));
      },
      { once: true }
    );

    const { frames: wire, transfer } = toTransferableFrames(frames);

    // eslint-disable-next-line unicorn/require-post-message-target-origin -- this is Worker.postMessage, which has no targetOrigin
    worker.postMessage({ transferFrames: wire }, { transfer });
  });

// single-pass path: the worker fetches, demuxes, decodes, and encodes
// without ever touching the main thread. Unavailable platforms reject
// immediately so the caller falls through to the seek loop.
const encodeViaWebCodecsWorker = (
  src: string
): Promise<Uint8Array<ArrayBuffer>> => {
  if (!canUseWebCodecsDecode()) {
    return Promise.reject(new Error("webcodecs decode unavailable"));
  }

  // eslint-disable-next-line promise/avoid-new -- worker messages have no awaitable form; the promise only bridges them
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("gif-encode.worker.ts", import.meta.url),
      {
        type: "module",
      }
    );

    const done = () => worker.terminate();

    worker.addEventListener(
      "message",
      (event) => {
        const data: unknown =
          event instanceof MessageEvent ? event.data : undefined;

        done();

        if (
          data instanceof Object &&
          "bytes" in data &&
          data.bytes instanceof Uint8Array
        ) {
          resolve(Uint8Array.from(data.bytes));
        } else {
          reject(new Error(GIF_WORKER_FAILED));
        }
      },
      { once: true }
    );

    worker.addEventListener(
      "error",
      () => {
        done();
        reject(new Error(GIF_WORKER_FAILED));
      },
      { once: true }
    );

    // eslint-disable-next-line unicorn/require-post-message-target-origin -- this is Worker.postMessage, which has no targetOrigin
    worker.postMessage({ src });
  });
};

export const convertMp4ToGif = async (src: string): Promise<Blob> => {
  if (hasWorker()) {
    try {
      return new Blob([await encodeViaWebCodecsWorker(src)], {
        type: "image/gif",
      });
    } catch {
      // single-pass decode unavailable or failed: fall through to the seek loop
    }
  }

  const frames = await extractFrames(src);

  if (hasWorker()) {
    // the transfer inside encodeInWorker detaches the frame buffers, so the
    // inline fallback encodes the retained downscaled copies instead
    const fallback = downscaleFrames(frames);

    try {
      return new Blob([await encodeInWorker(frames)], { type: "image/gif" });
    } catch {
      return new Blob([await encodeFrames(fallback)], { type: "image/gif" });
    }
  }

  return new Blob([await encodeFrames(frames)], { type: "image/gif" });
};

// base64 by hand: FileReader works in the browser but not in node tests,
// while arrayBuffer + btoa runs in both
export const blobToDataUrl = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";

  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCodePoint(...bytes.subarray(i, i + 8192));
  }

  return `data:${blob.type};base64,${btoa(binary)}`;
};

// an X gif has no gif file to point an <img> at, so its reps are built from
// the converted bytes: an inline image for rich-text apps, the link for chats
export const convertedReps = async (
  blob: Blob,
  videoUrl: string
): Promise<ClipboardReps> => {
  const dataUrl = await blobToDataUrl(blob);

  return {
    "text/html": `<img src="${dataUrl}" alt="GIF">`,
    "text/plain": videoUrl,
  };
};

// a gif file already exists at the href: bytes where the clipboard takes
// them, an html image for rich-text apps, the link for chats (which unfurl it)
export const gifFileReps = async (
  videoUrl: string,
  downloadHref: string,
  support: GifCopySupport = browserGifSupport()
): Promise<ClipboardReps> => {
  // the url comes from a remote page: keep it inside the attribute
  const html = `<img src="${videoUrl.replaceAll('"', "%22")}" alt="GIF">`;

  if (support.ClipboardItem?.supports?.("image/gif")) {
    const res = await fetch(downloadHref);

    if (!res.ok) {
      throw new Error(`downloadHref returned ${res.status}`);
    }

    return {
      "image/gif": await res.blob(),
      "text/html": html,
      "text/plain": videoUrl,
    };
  }

  return { "text/html": html, "text/plain": videoUrl };
};
