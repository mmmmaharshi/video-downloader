// Scene tests through the rendered view: a given model in, asserted DOM out.
// Conversion states are plain model data here; the encoder runs behind a
// Command and its transitions are covered by the story test.
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, test } from "vitest";

import { Home } from "./home";
import { GifConversion, HomeFetch } from "./home-schema";
import type { HomeModel } from "./home-schema";

const videoGif: HomeModel["assets"][number] = {
  downloadHref: "/api/download?url=gif-video",
  gif: "video",
  platform: "twitter",
  shortcode: "456",
  sourceUrl: "https://x.com/u/status/456",
  videoUrl: "https://video.twimg.com/tweet_video/abc.mp4",
};

const base: HomeModel = {
  assets: [videoGif],
  conversions: {},
  error: "",
  fetch: HomeFetch.Ready({ url: videoGif.sourceUrl }),
  notice: "",
  url: videoGif.sourceUrl,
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
  test("a converted video gif renders as an image with the copy steps", () =>
    scene((s) => {
      s.given({
        ...base,
        conversions: {
          [videoGif.videoUrl]: GifConversion.Ready({ url: "blob:gif" }),
        },
      })
        .expect(HtmlLocator.role("img", { name: "GIF preview" }))
        .toHaveAttribute("src", "blob:gif");
      s.expect(
        HtmlLocator.role("link", { name: "Download GIF" })
      ).toHaveAttribute("href", "blob:gif");
      s.expect(
        Locator.attr(
          "class",
          "small text-body-secondary mt-2 mb-0 ps-3 invisible"
        )
      ).toBeAbsent();
    }));

  test("a converting video gif shows the working button", () =>
    scene((s) => {
      s.given({
        ...base,
        conversions: {
          [videoGif.videoUrl]: GifConversion.Converting(),
        },
      })
        .expect(HtmlLocator.role("button", { name: "Making GIF…" }))
        .toBeDisabled();
      s.expect(
        Locator.attr("class", "ratio ratio-1x1 bg-body-secondary rounded")
      ).toExist();
      s.expect(
        Locator.attr(
          "class",
          "small text-body-secondary mt-2 mb-0 ps-3 invisible"
        )
      ).toExist();
    }));

  test("a failed conversion keeps the make button and shows the notice", () =>
    scene((s) => {
      const message = "This browser cannot play the video.";

      s.given({
        ...base,
        conversions: {
          [videoGif.videoUrl]: GifConversion.Failure(),
        },
        notice: `Could not make a GIF: ${message}`,
      })
        .expect(HtmlLocator.role("button", { name: "Make GIF" }))
        .toExist();
      s.expect(HtmlLocator.role("alert")).toHaveText(
        `Could not make a GIF: ${message}`
      );
    }));
});
