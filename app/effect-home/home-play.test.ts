// Whole-app Play for the Effect UI home: one test driving the real Home with
// its real layers end to end. The environment seam is stubbed: fetch answers
// /api/resolve with one canned youtube asset. Downloads are plain links, so
// no navigation, clipboard, or DOM download runs.
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { afterEach, expect, test, vi } from "vitest";

import { API_RESOLVE } from "../lib/routes";
import { Home } from "./home";
import type { HomeModel } from "./home-schema";

const canned = {
  downloadHref: "/api/download?url=x",
  label: "720p",
  platform: "youtube" as const,
  shortcode: "dQw4w9WgXcQ",
  sourceUrl: "https://youtu.be/dQw4w9WgXcQ",
  thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  videoUrl: "https://x/720.mp4",
};

const gifFile: HomeModel["assets"][number] = {
  downloadHref: "/api/download?url=gif",
  gif: "file",
  platform: "twitter",
  shortcode: "123",
  sourceUrl: "https://x.com/u/status/123",
  videoUrl: "https://pbs.twimg.com/tweet_video/abc.gif",
};

const stubResolve = (assets: readonly HomeModel["assets"][number][]): void => {
  vi.stubGlobal("fetch", (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);

    if (!url.endsWith(API_RESOLVE)) {
      throw new Error(`unexpected fetch: ${url}`);
    }

    return Promise.resolve(Response.json({ assets }));
  });
};

const openHome = () =>
  Effect.gen(function* openFlow() {
    const play = yield* HtmlPlay.make(Home, {});

    yield* play.type(
      HtmlLocator.label("Video link"),
      "https://example.com/post"
    );
    yield* play.click(HtmlLocator.role("button", { name: "Fetch" }));

    return play;
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

test("home fetches, renders, and links the download", () =>
  Effect.gen(function* playFlow() {
    stubResolve([canned]);

    const play = yield* openHome();

    // The row renders from the real resolve answer, with a plain link.
    yield* play.expect(Locator.text("dQw4w9WgXcQ")).toExist();
    yield* play
      .expect(HtmlLocator.role("link", { name: "Download 720p" }))
      .toExist();
    yield* play.expect(Locator.text("Press and hold the GIF")).toBeAbsent();

    expect(play.root.pending()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("a GIF file shows the native copy steps", () =>
  Effect.gen(function* gifFlow() {
    stubResolve([gifFile]);

    const play = yield* openHome();

    yield* play
      .expect(HtmlLocator.role("img", { name: "GIF preview" }))
      .toExist();
    yield* play.expect(Locator.text("Press and hold the GIF")).toExist();
    yield* play.expect(Locator.text("save it as a sticker")).toExist();
    yield* play
      .expect(HtmlLocator.role("link", { name: "Download" }))
      .toExist();

    expect(play.root.pending()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));
