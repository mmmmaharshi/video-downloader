// Port of app/foldkit-home/main.test.ts: the same behaviors as Story tests
// against the Effect UI Home component. fetch replaces the status string:
// Idle, Loading and Ready hold only the url, Failed only the message.
// Resolve answers arrive through the resolution query: submit enables it,
// and its onChange sends LoadedResolution.
import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";

import { EMPTY_LINK } from "../lib/messages";
import { ConvertGif } from "./commands";
import { Home } from "./home";
import { GifConversion, HomeFetch, HomeMessage } from "./home-schema";
import type { HomeModel } from "./home-schema";

const asset: HomeModel["assets"][number] = {
  downloadHref: "/api/download?url=x",
  label: "720p",
  platform: "youtube",
  shortcode: "dQw4w9WgXcQ",
  sourceUrl: "https://youtu.be/dQw4w9WgXcQ",
  thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  videoUrl: "https://x/720.mp4",
};

const videoGif: HomeModel["assets"][number] = {
  downloadHref: "/api/download?url=gif-video",
  gif: "video",
  platform: "twitter",
  shortcode: "456",
  sourceUrl: "https://x.com/u/status/456",
  videoUrl: "https://video.twimg.com/tweet_video/abc.mp4",
};

const base: HomeModel = {
  assets: [],
  conversions: {},
  error: "",
  fetch: HomeFetch.Idle(),
  notice: "",
  url: "",
};

const story = (f: (s: Story.Steps<typeof Home>) => void): Promise<void> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* storyFlow() {
        const s = yield* Story.make(Home, {});

        f(s);
      })
    )
  );

describe("effect-home", () => {
  test("starts idle with a blank form", () => {
    expect(Story.start(Home, {}).model.fetch._tag).toBe("Idle");
    expect(Story.start(Home, {}).model.url).toBe("");
    expect(Story.start(Home, {}).model.assets).toEqual([]);
    expect(Story.start(Home, {}).model.error).toBe("");
  });

  test("typing stores the url without fetching", () =>
    story((s) => {
      s.given(base)
        .send(HomeMessage.ChangedUrl({ value: "https://youtu.be/x" }))
        .expectNone();

      expect(s.model.url).toBe("https://youtu.be/x");
      expect(s.model.fetch._tag).toBe("Idle");
    }));

  test("blank submit fails inline instead of fetching", () =>
    story((s) => {
      s.given(base).send(HomeMessage.SubmittedForm()).expectNone();

      expect(s.model.fetch).toEqual(HomeFetch.Failed({ message: EMPTY_LINK }));
      expect(s.model.error).toBe(EMPTY_LINK);
    }));

  test("submit enables the resolve query for the trimmed url", () =>
    story((s) => {
      s.given({ ...base, url: "  https://youtu.be/x  " })
        .send(HomeMessage.SubmittedForm())
        .expectNone();

      expect(s.model.fetch).toEqual(
        HomeFetch.Loading({ url: "https://youtu.be/x" })
      );
      expect(s.queryInfo).toContainEqual({
        args: { url: "https://youtu.be/x" },
        name: "resolution",
        query: "home/SearchResolve",
      });

      s.loaded("resolution", { assets: [], url: "https://youtu.be/x" });

      expect(s.model.fetch).toEqual(
        HomeFetch.Ready({ url: "https://youtu.be/x" })
      );
    }));

  test("a resolved answer replaces the list", () =>
    story((s) => {
      s.given({
        ...base,
        fetch: HomeFetch.Loading({ url: "https://youtu.be/x" }),
        url: "https://youtu.be/x",
      })
        .loaded("resolution", { assets: [asset], url: "https://youtu.be/x" })
        .expectNone();

      expect(s.model.fetch).toEqual(
        HomeFetch.Ready({ url: "https://youtu.be/x" })
      );
      expect(s.model.assets.map((entry) => entry.label)).toEqual(["720p"]);
    }));

  test("a resolved video gif converts without a click", () =>
    story((s) => {
      s.given({
        ...base,
        fetch: HomeFetch.Loading({ url: videoGif.sourceUrl }),
        url: videoGif.sourceUrl,
      })
        .loaded("resolution", {
          assets: [videoGif],
          url: videoGif.sourceUrl,
        })
        .expectExact(
          ConvertGif.make({
            downloadHref: videoGif.downloadHref,
            videoUrl: videoGif.videoUrl,
          })
        );

      expect(s.model.conversions[videoGif.videoUrl]).toEqual(
        GifConversion.Converting()
      );

      s.resolve(
        ConvertGif,
        HomeMessage.SucceededConvertGif({
          gifUrl: "blob:auto",
          videoUrl: videoGif.videoUrl,
        })
      );

      expect(s.model.conversions[videoGif.videoUrl]).toEqual(
        GifConversion.Ready({ url: "blob:auto" })
      );
    }));

  test("an answer for an older link is ignored", () =>
    story((s) => {
      s.given({
        ...base,
        fetch: HomeFetch.Loading({ url: "https://youtu.be/new" }),
        url: "https://youtu.be/new",
      })
        .loaded("resolution", {
          assets: [asset],
          url: "https://youtu.be/old",
        })
        .expectNone();

      expect(s.model.assets).toEqual([]);
      expect(s.model.fetch).toEqual(
        HomeFetch.Loading({ url: "https://youtu.be/new" })
      );
    }));

  test("a server error surfaces its message", () =>
    story((s) => {
      s.given({
        ...base,
        fetch: HomeFetch.Loading({ url: "https://youtu.be/x" }),
        url: "https://youtu.be/x",
      })
        .loadFailed("resolution", "Post not found.")
        .expectNone();

      expect(s.model.fetch).toEqual(
        HomeFetch.Failed({ message: "Post not found." })
      );
      expect(s.model.error).toBe("Post not found.");
      expect(s.model.assets).toEqual([]);
    }));

  test("a cached success applies without fetching", () =>
    story((s) => {
      s.given(
        {
          ...base,
          fetch: HomeFetch.Loading({ url: "https://youtu.be/x" }),
          url: "https://youtu.be/x",
        },
        { resolution: { assets: [asset], url: "https://youtu.be/x" } }
      )
        .send(HomeMessage.LoadedResolution())
        .expectNone();

      expect(s.model.fetch).toEqual(
        HomeFetch.Ready({ url: "https://youtu.be/x" })
      );
      expect(s.model.assets.map((entry) => entry.label)).toEqual(["720p"]);
    }));

  test("a video gif converts on click and stores the gif url", () =>
    story((s) => {
      s.given({
        ...base,
        assets: [videoGif],
        fetch: HomeFetch.Ready({ url: videoGif.sourceUrl }),
      })
        .send(HomeMessage.ClickedConvertGif({ videoUrl: videoGif.videoUrl }))
        .expectExact(
          ConvertGif.make({
            downloadHref: videoGif.downloadHref,
            videoUrl: videoGif.videoUrl,
          })
        );

      expect(s.model.conversions[videoGif.videoUrl]).toEqual(
        GifConversion.Converting()
      );

      s.resolve(
        ConvertGif,
        HomeMessage.SucceededConvertGif({
          gifUrl: "blob:gif",
          videoUrl: videoGif.videoUrl,
        })
      );

      expect(s.model.conversions[videoGif.videoUrl]).toEqual(
        GifConversion.Ready({ url: "blob:gif" })
      );
    }));

  test("a conversion failure reports why", () =>
    story((s) => {
      const message = "This browser cannot play the video.";

      s.given({
        ...base,
        assets: [videoGif],
        conversions: {
          [videoGif.videoUrl]: GifConversion.Converting(),
        },
        fetch: HomeFetch.Ready({ url: videoGif.sourceUrl }),
      })
        .send(
          HomeMessage.FailedConvertGif({
            message,
            videoUrl: videoGif.videoUrl,
          })
        )
        .expectNone();

      expect(s.model.conversions[videoGif.videoUrl]).toEqual(
        GifConversion.Failure()
      );
      expect(s.model.notice).toBe(`Could not make a GIF: ${message}`);
    }));

  test("a different link fetches at new args", () =>
    story((s) => {
      s.given({
        ...base,
        assets: [asset],
        fetch: HomeFetch.Ready({ url: "https://youtu.be/x" }),
        url: "https://youtu.be/other",
      })
        .send(HomeMessage.SubmittedForm())
        .expectNone();

      expect(s.model.fetch).toEqual(
        HomeFetch.Loading({ url: "https://youtu.be/other" })
      );
      expect(s.queryInfo).toContainEqual({
        args: { url: "https://youtu.be/other" },
        name: "resolution",
        query: "home/SearchResolve",
      });

      s.loaded("resolution", {
        assets: [],
        url: "https://youtu.be/other",
      });

      expect(s.model.fetch).toEqual(
        HomeFetch.Ready({ url: "https://youtu.be/other" })
      );
      expect(s.model.assets).toEqual([]);
    }));
});
