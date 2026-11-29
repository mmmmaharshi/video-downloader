// Module: GifEncodeWorker — runs gifenc off the main thread.
// Bundled as a separate chunk when gif-convert creates it with
// `new Worker(new URL(...))`. Never imported by tests or the server.

import {
  decodeMp4WithWebCodecs,
  encodeFrames,
  fromTransferableFrames,
} from "./gif-convert";
import type { TransferableFrame } from "./gif-convert";

const isTransferList = (
  data: unknown
): data is { transferFrames: TransferableFrame[] } =>
  data instanceof Object &&
  "transferFrames" in data &&
  Array.isArray(data.transferFrames);

const isSrcRequest = (data: unknown): data is { src: string } =>
  data instanceof Object && "src" in data && typeof data.src === "string";

addEventListener("message", (event) => {
  const run = async (): Promise<void> => {
    try {
      if (!(event instanceof MessageEvent)) {
        throw new TypeError("bad gif worker message");
      }

      const data: unknown = event.data;

      if (isTransferList(data)) {
        // zero-copy handoff: the buffers moved here, views rebuilt for encode
        const bytes = await encodeFrames(
          fromTransferableFrames(data.transferFrames)
        );

        postMessage({ bytes }, { transfer: [bytes.buffer] });
      } else if (isSrcRequest(data)) {
        // single-pass path: fetch, WebCodecs-decode, and encode without
        // ever touching the main thread; any failure rejects the sender
        // back to its <video> seek loop
        const res = await fetch(data.src);

        if (!res.ok) {
          throw new Error(`video fetch returned ${res.status}`);
        }

        const frames = await decodeMp4WithWebCodecs(await res.arrayBuffer());
        const bytes = await encodeFrames(frames);
        postMessage({ bytes }, { transfer: [bytes.buffer] });
      } else {
        throw new Error("bad gif worker message");
      }
    } catch {
      postMessage({ error: "encode failed" });
    }
  };

  run();
});
