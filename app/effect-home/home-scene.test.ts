// Scene tests through the rendered view: clicks drive update, assertions
// read the view. Two flows the stories cannot see: the download button while
// converting, and the copy button while converting.
import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";

import { ConvertGif, CopyGif, SaveGif } from "./commands";
import { Home } from "./home";
import { HomeFetch, HomeMessage } from "./home-schema";
import type { HomeModel } from "./home-schema";

const gifAsset: HomeModel["assets"][number] = {
  downloadHref: "/api/download?url=xgif",
  gif: "video",
  platform: "twitter",
  shortcode: "1",
  sourceUrl: "https://x.com/u/status/1",
  videoUrl: "https://x/1.mp4",
};

const base: HomeModel = {
  assets: [gifAsset],
  capabilities: { clipboard: true, worker: true },
  conversions: {},
  copying: [],
  error: "",
  fetch: HomeFetch.Ready({ url: "https://x.com/u/status/1" }),
  notice: "",
  pendingCopies: [],
  pendingDownloads: [],
  url: "https://x.com/u/status/1",
};

const scene = (f: (s: HtmlScene.Steps<typeof Home>) => void): Promise<void> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* sceneFlow() {
        const s = yield* HtmlScene.make(Home, {});

        f(s);
      })
    )
  );

describe("effect-home scene", () => {
  test("download converts then saves, showing progress while it works", () =>
    scene((s) => {
      const blob = new Blob(["gif"], { type: "image/gif" });

      s.given(base)
        .click(HtmlLocator.role("button", { name: "Download GIF" }))
        .expectExact(
          ConvertGif.make({
            downloadHref: "/api/download?url=xgif",
            videoUrl: "https://x/1.mp4",
          })
        )
        .expect(HtmlLocator.role("button", { name: "Making GIF…" }))
        .toBeDisabled()
        .resolve(
          ConvertGif,
          HomeMessage.SucceededConvertGif({ blob, videoUrl: "https://x/1.mp4" })
        )
        .expectExact(
          SaveGif.make({
            blob,
            filename: "twitter-1.gif",
            videoUrl: "https://x/1.mp4",
          })
        )
        // SaveGif is silent, so it resolves with Component.noop.
        .resolve(SaveGif, Component.noop)
        .expect(HtmlLocator.role("button", { name: "Download GIF" }))
        .toBeDisabled(false);

      expect(s.pending).toEqual([]);
    }));

  test("copy button stays disabled while converting, then reports the copy", () =>
    scene((s) => {
      const blob = new Blob(["gif"], { type: "image/gif" });

      s.given(base)
        .click(HtmlLocator.role("button", { name: "Copy GIF" }))
        .expectExact(
          ConvertGif.make({
            downloadHref: "/api/download?url=xgif",
            videoUrl: "https://x/1.mp4",
          })
        )
        .expect(HtmlLocator.role("button", { name: "Copying…" }))
        .toBeDisabled()
        .resolve(
          ConvertGif,
          HomeMessage.SucceededConvertGif({ blob, videoUrl: "https://x/1.mp4" })
        )
        .expectExact(
          CopyGif.make({
            blob,
            downloadHref: "/api/download?url=xgif",
            kind: "video",
            videoUrl: "https://x/1.mp4",
          })
        )
        .resolve(
          CopyGif,
          HomeMessage.SucceededCopyGif({
            mode: "gif",
            videoUrl: "https://x/1.mp4",
          })
        )
        .expect(HtmlLocator.role("status"))
        .toHaveText("Copied — paste it anywhere to share the GIF.");
    }));
});
