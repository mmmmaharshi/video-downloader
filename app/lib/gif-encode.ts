// Module: GifEncode — turn a video into a GIF in the browser.
// A <video> seeks to each frame time, each square frame is drawn to a canvas,
// and gifenc quantizes it. No worker: the caller shows progress while it runs.

import { GIFEncoder, applyPalette, quantize } from "gifenc";

const SIZE = 512;
const FPS = 15;
const MAX_SECONDS = 4;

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
  video: HTMLVideoElement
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
    SIZE,
    SIZE
  );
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

  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const context = canvas.getContext("2d", { willReadFrequently: true });

  if (context === null) {
    throw new Error("The canvas is unavailable.");
  }

  const frames = Math.max(1, Math.round(duration * FPS));
  const gif = GIFEncoder();

  for (let frame = 0; frame < frames; frame += 1) {
    // eslint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- frames must come out in time order
    await seek(video, frame / FPS);
    drawSquare(context, video);

    const { data } = context.getImageData(0, 0, SIZE, SIZE);
    const palette = quantize(data, 256, { format: "rgb565" });
    const index = applyPalette(data, palette, "rgb565");

    gif.writeFrame(index, SIZE, SIZE, {
      delay: 1000 / FPS,
      palette,
    });
  }

  gif.finish();

  return new Blob([gif.bytes()], { type: "image/gif" });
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
