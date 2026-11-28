// Port of app/foldkit-home/main.test.ts: the same behaviors as Story tests
// against the Effect UI Home component. fetch replaces the status string:
// Idle, Loading and Ready hold only the url, Failed only the message.
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";

import { FRESH_MS } from "../lib/freshness";
import { EMPTY_LINK } from "../lib/messages";
import {
  ConvertGif,
  CopyGif,
  GoDownload,
  ReadClock,
  ResolveUrl,
  SaveGif,
} from "./commands";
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

const asset: HomeModel["assets"][number] = {
  downloadHref: "/api/download?url=x",
  label: "720p",
  platform: "youtube",
  shortcode: "dQw4w9WgXcQ",
  sourceUrl: "https://youtu.be/dQw4w9WgXcQ",
  thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  videoUrl: "https://x/720.mp4",
};

const base: HomeModel = {
  assets: [],
  capabilities: { clipboard: false, worker: false },
  conversions: {},
  copying: [],
  error: "",
  fetch: HomeFetch.Idle(),
  notice: "",
  pendingCopies: [],
  pendingDownloads: [],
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
    expect(Story.start(Home, {}).model.notice).toBe("");
    expect(Story.start(Home, {}).model.pendingCopies).toEqual([]);
    expect(Story.start(Home, {}).model.pendingDownloads).toEqual([]);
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

  test("submit dispatches one resolve for the trimmed url", () =>
    story((s) => {
      s.given({ ...base, url: "  https://youtu.be/x  " })
        .send(HomeMessage.SubmittedForm())
        .expectExact(ResolveUrl.make({ url: "https://youtu.be/x" }))
        .resolve(
          ResolveUrl,
          HomeMessage.SucceededResolve({
            assets: [],
            resolvedAt: 1000,
            url: "https://youtu.be/x",
          })
        );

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
        .send(
          HomeMessage.SucceededResolve({
            assets: [asset],
            resolvedAt: 1000,
            url: "https://youtu.be/x",
          })
        )
        .expectNone();

      expect(s.model.fetch).toEqual(
        HomeFetch.Ready({ url: "https://youtu.be/x" })
      );
      expect(s.model.assets.map((entry) => entry.label)).toEqual(["720p"]);
    }));

  test("a server error surfaces its message", () =>
    story((s) => {
      s.given({
        ...base,
        fetch: HomeFetch.Loading({ url: "https://youtu.be/x" }),
        url: "https://youtu.be/x",
      })
        .send(HomeMessage.FailedResolve({ error: "Post not found." }))
        .expectNone();

      expect(s.model.fetch).toEqual(
        HomeFetch.Failed({ message: "Post not found." })
      );
      expect(s.model.error).toBe("Post not found.");
      expect(s.model.assets).toEqual([]);
    }));

  test("resolve prefetches the conversion for an X gif", () =>
    story((s) => {
      const blob = new Blob(["gif"], { type: "image/gif" });

      s.given({
        ...base,
        capabilities: { clipboard: false, worker: true },
        fetch: HomeFetch.Loading({ url: "https://x.com/u/status/1" }),
      })
        .send(
          HomeMessage.SucceededResolve({
            assets: [gifAsset],
            resolvedAt: 1000,
            url: "https://x.com/u/status/1",
          })
        )
        .expectExact(
          ConvertGif.make({
            downloadHref: "/api/download?url=xgif",
            videoUrl: "https://x/1.mp4",
          })
        )
        .resolve(
          ConvertGif,
          HomeMessage.SucceededConvertGif({ blob, videoUrl: "https://x/1.mp4" })
        );

      expect(s.model.conversions["https://x/1.mp4"]?._tag).toBe("Success");
    }));

  test("resolve skips prefetch without a worker", () =>
    story((s) => {
      s.given({
        ...base,
        fetch: HomeFetch.Loading({ url: "https://x.com/u/status/1" }),
      })
        .send(
          HomeMessage.SucceededResolve({
            assets: [gifAsset],
            resolvedAt: 1000,
            url: "https://x.com/u/status/1",
          })
        )
        .expectNone();

      expect(s.model.conversions).toEqual({});
    }));

  test("download click converts, then saves the gif on success", () =>
    story((s) => {
      const blob = new Blob(["gif"], { type: "image/gif" });

      s.given({
        ...base,
        assets: [gifAsset],
        capabilities: { clipboard: false, worker: true },
        fetch: HomeFetch.Ready({ url: "https://x.com/u/status/1" }),
      })
        .send(HomeMessage.ClickedDownloadGif({ videoUrl: "https://x/1.mp4" }))
        .expectExact(
          ConvertGif.make({
            downloadHref: "/api/download?url=xgif",
            videoUrl: "https://x/1.mp4",
          })
        )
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
        .resolve(SaveGif, Component.noop);

      expect(s.model.conversions["https://x/1.mp4"]?._tag).toBe("Success");
      expect(s.model.pendingDownloads).toEqual([]);
    }));

  test("a failed conversion downloads the original instead", () =>
    story((s) => {
      s.given({
        ...base,
        assets: [gifAsset],
        capabilities: { clipboard: false, worker: true },
        fetch: HomeFetch.Ready({ url: "https://x.com/u/status/1" }),
      })
        .send(HomeMessage.ClickedDownloadGif({ videoUrl: "https://x/1.mp4" }))
        .expectExact(
          ConvertGif.make({
            downloadHref: "/api/download?url=xgif",
            videoUrl: "https://x/1.mp4",
          })
        )
        .resolve(
          ConvertGif,
          HomeMessage.FailedConvertGif({ videoUrl: "https://x/1.mp4" })
        )
        .expectExact(
          GoDownload.make({
            href: "/api/download?url=xgif",
            videoUrl: "https://x/1.mp4",
          })
        )
        // GoDownload is silent, so it resolves with Component.noop.
        .resolve(GoDownload, Component.noop);

      expect(s.model.notice).toBe(
        "Conversion failed, getting the original instead."
      );
    }));

  test("copy click converts first, then copies the gif", () =>
    story((s) => {
      const blob = new Blob(["gif"], { type: "image/gif" });

      s.given({
        ...base,
        assets: [gifAsset],
        capabilities: { clipboard: true, worker: true },
        fetch: HomeFetch.Ready({ url: "https://x.com/u/status/1" }),
      })
        .send(HomeMessage.ClickedCopyGif({ videoUrl: "https://x/1.mp4" }))
        .expectExact(
          ConvertGif.make({
            downloadHref: "/api/download?url=xgif",
            videoUrl: "https://x/1.mp4",
          })
        )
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
        );

      expect(s.model.pendingCopies).toEqual([]);
      expect(s.model.notice).toBe(
        "Copied — paste it anywhere to share the GIF."
      );
    }));

  test("a failed conversion releases the copy button", () =>
    story((s) => {
      s.given({
        ...base,
        assets: [gifAsset],
        capabilities: { clipboard: true, worker: true },
        copying: ["https://x/1.mp4"],
        fetch: HomeFetch.Ready({ url: "https://x.com/u/status/1" }),
        pendingCopies: ["https://x/1.mp4"],
      })
        .send(HomeMessage.FailedConvertGif({ videoUrl: "https://x/1.mp4" }))
        .expectNone();

      expect(s.model.copying).toEqual([]);
      expect(s.model.pendingCopies).toEqual([]);
      expect(s.model.conversions["https://x/1.mp4"]?._tag).toBe("Failure");
    }));

  test("a finished copy reports what the clipboard took", () =>
    story((s) => {
      s.given({ ...base, copying: ["https://x/1.mp4"] })
        .send(
          HomeMessage.SucceededCopyGif({
            mode: "gif",
            videoUrl: "https://x/1.mp4",
          })
        )
        .expectNone();

      expect(s.model.copying).toEqual([]);
      expect(s.model.notice).toBe(
        "Copied — paste it anywhere to share the GIF."
      );
    }));

  test("a conversion for a dropped list is ignored", () =>
    story((s) => {
      s.given(base)
        .send(
          HomeMessage.SucceededConvertGif({
            blob: new Blob(["gif"], { type: "image/gif" }),
            videoUrl: "https://x/gone.mp4",
          })
        )
        .expectNone();

      expect(s.model.conversions).toEqual({});
    }));

  test("a fresh repeat skips the network", () =>
    story((s) => {
      s.given({
        ...base,
        recent: { assets: [asset], at: 1000, url: "https://youtu.be/x" },
        url: "https://youtu.be/x",
      })
        .send(HomeMessage.SubmittedForm())
        .expectExact(ReadClock.make({ url: "https://youtu.be/x" }))
        .resolve(
          ReadClock,
          HomeMessage.SucceededClock({
            now: 1000 + FRESH_MS - 1,
            url: "https://youtu.be/x",
          })
        );

      expect(s.model.fetch).toEqual(
        HomeFetch.Ready({ url: "https://youtu.be/x" })
      );
      expect(s.model.assets.map((entry) => entry.label)).toEqual(["720p"]);
    }));

  test("a stale repeat fetches again", () =>
    story((s) => {
      s.given({
        ...base,
        fetch: HomeFetch.Ready({ url: "https://youtu.be/x" }),
        recent: { assets: [asset], at: 1000, url: "https://youtu.be/x" },
        url: "https://youtu.be/x",
      })
        .send(HomeMessage.SubmittedForm())
        .expectExact(ReadClock.make({ url: "https://youtu.be/x" }))
        .resolve(
          ReadClock,
          HomeMessage.SucceededClock({
            now: 1000 + FRESH_MS,
            url: "https://youtu.be/x",
          })
        )
        .expectExact(ResolveUrl.make({ url: "https://youtu.be/x" }))
        .resolve(
          ResolveUrl,
          HomeMessage.SucceededResolve({
            assets: [asset],
            resolvedAt: 1000 + FRESH_MS,
            url: "https://youtu.be/x",
          })
        );

      expect(s.model.fetch).toEqual(
        HomeFetch.Ready({ url: "https://youtu.be/x" })
      );
      expect(s.model.recent?.at).toBe(1000 + FRESH_MS);
    }));

  test("a different link never consults the cache", () =>
    story((s) => {
      s.given({
        ...base,
        recent: { assets: [asset], at: 1000, url: "https://youtu.be/x" },
        url: "https://youtu.be/other",
      })
        .send(HomeMessage.SubmittedForm())
        .expectExact(ResolveUrl.make({ url: "https://youtu.be/other" }))
        .resolve(
          ResolveUrl,
          HomeMessage.SucceededResolve({
            assets: [],
            resolvedAt: 2000,
            url: "https://youtu.be/other",
          })
        );

      expect(s.model.fetch).toEqual(
        HomeFetch.Ready({ url: "https://youtu.be/other" })
      );
      expect(s.model.recent?.url).toBe("https://youtu.be/other");
    }));
});
