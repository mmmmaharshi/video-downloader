// Module: EffectHomeCommands — the home view's side effects as Effect UI
// Command.Services. ConvertGif runs the browser gif encoder and reports the
// data url it made, or the message the browser refused with.

import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";

import { blobToDataUrl, videoToGif } from "../lib/gif-encode";
import { HomeMessage } from "./home-schema";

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
        cause instanceof Error ? cause.message : "Conversion failed.",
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
