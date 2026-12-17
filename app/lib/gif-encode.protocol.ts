// Module: GifEncodeProtocol — the messages shared by the encoder and its
// frame workers, plus the capture dimensions both sides must agree on.

import type { GifPalette } from "gifenc";

export const CAPTURE_SIZE = 512;
export const CAPTURE_FPS = 15;

export interface FramesMessage {
  readonly buffers: readonly ArrayBuffer[];
  readonly startIndex: number;
  readonly total: number;
  readonly type: "frames";
}

export interface EncodeMessage {
  readonly fps: number;
  readonly frameCount: number;
  readonly palette: GifPalette;
  readonly size: number;
  readonly type: "encode";
}

export type WorkerRequest = FramesMessage | EncodeMessage;

export interface EncodedMessage {
  readonly bytes: ArrayBuffer;
  readonly type: "encoded";
}

export type WorkerResponse = EncodedMessage;
