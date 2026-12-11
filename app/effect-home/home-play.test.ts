// Whole-app Play for the Effect UI home: the real Home with its real layers,
// end to end. The environment seam is stubbed: fetch answers /api/resolve with
// one canned asset. Downloads are plain links, so no navigation or DOM
// download runs.
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { afterEach, expect, test, vi } from "vitest";

import { API_RESOLVE } from "../lib/routes";
import { Home } from "./home";
import type { HomeModel } from "./home-schema";

type Asset = HomeModel["assets"][number];

const canned: Asset = {
  downloadHref: "/api/download?url=x",
  label: "720p",
  platform: "youtube",
  shortcode: "dQw4w9WgXcQ",
  sourceUrl: "https://youtu.be/dQw4w9WgXcQ",
  thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  title: "Rick Astley - Never Gonna Give You Up",
  videoUrl: "https://x/720.mp4",
};

const gifFile: Asset = {
  downloadHref: "/api/download?url=gif",
  gif: "file",
  platform: "twitter",
  shortcode: "123",
  sourceUrl: "https://x.com/u/status/123",
  videoUrl: "https://pbs.twimg.com/tweet_video/abc.gif",
};

const gifVideo: Asset = {
  downloadHref: "/api/download?url=gif-video",
  gif: "video",
  platform: "twitter",
  shortcode: "456",
  sourceUrl: "https://x.com/u/status/456",
  videoUrl: "https://video.twimg.com/tweet_video/abc.mp4",
};

const COPY_STEPS = [
  "Press and hold the GIF, then tap Copy. On a computer, right-click it and choose Copy image.",
  "Paste it into a chat.",
  "Send it, then tap it in the chat to save it as a sticker.",
] as const;

const stubResolve = (assets: readonly Asset[]): void => {
  vi.stubGlobal("fetch", (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);

    if (!url.endsWith(API_RESOLVE)) {
      throw new Error(`unexpected fetch: ${url}`);
    }

    return Promise.resolve(Response.json({ assets }));
  });
};

const openHome = (url: string) =>
  Effect.gen(function* openFlow() {
    const play = yield* HtmlPlay.make(Home, {});

    yield* play.type(HtmlLocator.label("Video link"), url);
    yield* play.click(HtmlLocator.role("button", { name: "Fetch" }));

    return play;
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

test("home fetches, renders, and links the download", () =>
  Effect.gen(function* playFlow() {
    stubResolve([canned]);

    const play = yield* openHome(canned.sourceUrl);

    yield* play
      .expect(Locator.text("Rick Astley - Never Gonna Give You Up"))
      .toExist();
    yield* play
      .expect(HtmlLocator.role("link", { name: "Download 720p" }))
      .toHaveAttribute("href", canned.downloadHref);

    expect(play.root.pending()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("a GIF file shows the three native copy steps", () =>
  Effect.gen(function* gifFlow() {
    stubResolve([gifFile]);

    const play = yield* openHome(gifFile.sourceUrl);

    yield* play
      .expect(HtmlLocator.role("img", { name: "GIF preview" }))
      .toHaveAttribute("src", gifFile.videoUrl);
    yield* play
      .expect(HtmlLocator.role("link", { name: "Download" }))
      .toHaveAttribute("href", gifFile.downloadHref);

    yield* play.expect(Locator.text(COPY_STEPS[0], { exact: true })).toExist();
    yield* play.expect(Locator.text(COPY_STEPS[1], { exact: true })).toExist();
    yield* play.expect(Locator.text(COPY_STEPS[2], { exact: true })).toExist();

    expect(play.root.pending()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("an animated-gif video holds the GIF slot", () =>
  Effect.gen(function* gifVideoFlow() {
    stubResolve([gifVideo]);

    const play = yield* openHome(gifVideo.sourceUrl);

    yield* play
      .expect(HtmlLocator.role("link", { name: "Download" }))
      .toHaveAttribute("href", gifVideo.downloadHref);
    yield* play
      .expect(
        Locator.attr("class", "ratio ratio-1x1 bg-body-secondary rounded")
      )
      .toExist();
    yield* play
      .expect(
        Locator.attr(
          "class",
          "small text-body-secondary mt-2 mb-0 ps-3 invisible"
        )
      )
      .toExist();

    expect(play.root.pending()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));
