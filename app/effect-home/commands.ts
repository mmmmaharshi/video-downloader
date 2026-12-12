// Module: EffectHomeCommands — the home view's side effects as Effect UI
// Command.Services. ConvertGif runs the browser gif encoder and reports the
// data url it made, or the message the browser refused with.

import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";

import { videoToGif } from "../lib/gif-encode";
import { HomeMessage } from "./home-schema";

// base64 by hand: FileReader is absent in node tests, while arrayBuffer + btoa
// runs in both.
const blobToDataUrl = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";

  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCodePoint(...bytes.subarray(i, i + 8192));
  }

  return `data:${blob.type};base64,${btoa(binary)}`;
};

export class ConvertGif extends Command.Service<ConvertGif>()(
  "home/ConvertGif",
  {
    args: { downloadHref: Schema.String, videoUrl: Schema.String },
    success: HomeMessage,
  }
) {
  static readonly layer = this.toLayer(({ downloadHref, videoUrl }) =>
    Effect.tryPromise({
      catch: (cause) =>
        cause instanceof Error
          ? cause.message
          : "The browser stopped the conversion.",
      try: async () => {
        const blob = await videoToGif(downloadHref);

        return blobToDataUrl(blob);
      },
    }).pipe(
      Effect.match({
        onFailure: (message) =>
          HomeMessage.FailedConvertGif({ message, videoUrl }),
        onSuccess: (gifUrl) =>
          HomeMessage.SucceededConvertGif({ gifUrl, videoUrl }),
      })
    )
  );
}
