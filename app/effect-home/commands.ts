/* eslint-disable eslint/max-classes-per-file -- the six home Commands are one view's side-effect surface; splitting them would scatter a single update's commands. */
// Module: EffectHomeCommands — the home view's side effects as Effect UI
// Command.Services. Bodies are the Foldkit bodies, with typed failures
// mapped to Succeeded/Failed messages via Effect.match. SaveGif and
// GoDownload report nothing, so they omit success and stay silent.

import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";

import {
  convertedReps,
  convertMp4ToGif,
  gifFileReps,
} from "../lib/gif-convert";
import type { ClipboardReps } from "../lib/gif-convert";
import { resolveResultSchema } from "../lib/resolve-query";
import { API_RESOLVE } from "../lib/routes";
import { HomeMessage } from "./home-schema";

const NETWORK_ERROR = "Network error. Check your connection and try again.";

export class ResolveUrl extends Command.Service<ResolveUrl>()(
  "home/ResolveUrl",
  {
    args: { url: Schema.String },
    success: HomeMessage,
  }
) {
  static readonly layer = this.toLayer(({ url }) =>
    Effect.gen(function* resolve() {
      const form = new FormData();

      form.set("url", url);

      const response = yield* Effect.tryPromise({
        catch: () => NETWORK_ERROR,
        try: () => fetch(API_RESOLVE, { body: form, method: "POST" }),
      });

      const json: unknown = yield* Effect.tryPromise({
        catch: () => NETWORK_ERROR,
        try: () => response.json(),
      });

      const decoded = yield* Schema.decodeUnknownEffect(resolveResultSchema)(
        json
      ).pipe(Effect.mapError(() => "Bad response. Try again."));

      if ("error" in decoded) {
        return yield* Effect.fail(decoded.error);
      }

      return { assets: decoded.assets, resolvedAt: Date.now(), url };
    }).pipe(
      Effect.match({
        onFailure: (error) => HomeMessage.FailedResolve({ error }),
        onSuccess: ({ assets, resolvedAt }) =>
          HomeMessage.SucceededResolve({ assets, resolvedAt, url }),
      })
    )
  );
}

export class ReadClock extends Command.Service<ReadClock>()("home/ReadClock", {
  args: { url: Schema.String },
  success: HomeMessage,
}) {
  static readonly layer = this.toLayer(({ url }) =>
    Effect.sync(() => Date.now()).pipe(
      Effect.map((now) => HomeMessage.SucceededClock({ now, url }))
    )
  );
}

export class ConvertGif extends Command.Service<ConvertGif>()(
  "home/ConvertGif",
  {
    args: { downloadHref: Schema.String, videoUrl: Schema.String },
    success: HomeMessage,
  }
) {
  static readonly layer = this.toLayer(({ downloadHref, videoUrl }) =>
    Effect.tryPromise({
      catch: () => new Error("convert failed"),
      try: () => convertMp4ToGif(downloadHref),
    }).pipe(
      Effect.match({
        onFailure: () => HomeMessage.FailedConvertGif({ videoUrl }),
        onSuccess: (blob) =>
          HomeMessage.SucceededConvertGif({ blob, videoUrl }),
      })
    )
  );
}

// An anchor download needs a click on an attached node; some browsers ignore
// clicks on detached nodes, so the node is attached, clicked, and removed.
const saveBlob = (blob: Blob, filename: string): void => {
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = href;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
};

export class SaveGif extends Command.Service<SaveGif>()("home/SaveGif", {
  args: {
    blob: Schema.instanceOf(Blob),
    filename: Schema.String,
    videoUrl: Schema.String,
  },
}) {
  static readonly layer = this.toLayer(({ blob, filename }) =>
    Effect.sync(() => saveBlob(blob, filename))
  );
}

export class GoDownload extends Command.Service<GoDownload>()(
  "home/GoDownload",
  {
    args: { href: Schema.String, videoUrl: Schema.String },
  }
) {
  static readonly layer = this.toLayer(({ href }) =>
    Effect.sync(() => {
      window.location.href = href;
    })
  );
}

const writeClipboard = async (reps: ClipboardReps): Promise<void> => {
  await navigator.clipboard.write([new ClipboardItem(reps)]);
};

export class CopyGif extends Command.Service<CopyGif>()("home/CopyGif", {
  args: {
    blob: Schema.optional(Schema.instanceOf(Blob)),
    downloadHref: Schema.String,
    kind: Schema.Literals(["file", "video"]),
    videoUrl: Schema.String,
  },
  success: HomeMessage,
}) {
  static readonly layer = this.toLayer(
    ({ blob, downloadHref, kind, videoUrl }) =>
      Effect.gen(function* copy() {
        // a video gif needs the converted bytes; without them this is a defect,
        // not a clipboard limitation, so it must not masquerade as a link copy
        if (kind === "video" && blob === undefined) {
          return yield* Effect.fail(new Error("missing converted bytes"));
        }

        const reps = yield* Effect.tryPromise({
          catch: () => new Error("clipboard refused"),
          try: () =>
            kind === "video" && blob !== undefined
              ? convertedReps(blob, videoUrl)
              : gifFileReps(videoUrl, downloadHref),
        });

        const wrote = yield* Effect.tryPromise({
          catch: () => new Error("clipboard refused"),
          try: () => writeClipboard(reps).then(() => true),
        }).pipe(Effect.orElseSucceed(() => false));

        if (wrote) {
          return "gif" as const;
        }

        // the clipboard took neither form: the link still works everywhere
        yield* Effect.promise(() =>
          navigator.clipboard.writeText(videoUrl)
        ).pipe(Effect.ignore);

        return "link" as const;
      }).pipe(
        Effect.match({
          onFailure: () => HomeMessage.FailedCopyGif({ videoUrl }),
          onSuccess: (mode) => HomeMessage.SucceededCopyGif({ mode, videoUrl }),
        })
      )
  );
}
