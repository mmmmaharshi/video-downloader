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

const canned = {
  downloadHref: "/api/download?url=x",
  label: "720p",
  platform: "youtube" as const,
  shortcode: "dQw4w9WgXcQ",
  sourceUrl: "https://youtu.be/dQw4w9WgXcQ",
  thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  videoUrl: "https://x/720.mp4",
};

// One canned resolve answer keyed by request URL.
const resolveAnswer = (url: string): { assets: [typeof canned] } | undefined =>
  url.endsWith(API_RESOLVE) ? { assets: [canned] } : undefined;

afterEach(() => {
  vi.unstubAllGlobals();
});

test("home fetches, renders, and links the download", () =>
  Effect.gen(function* playFlow() {
    vi.stubGlobal("fetch", (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      const answer = resolveAnswer(url);

      if (answer === undefined) {
        throw new Error(`unexpected fetch: ${url}`);
      }

      return Promise.resolve(Response.json(answer));
    });

    const play = yield* HtmlPlay.make(Home, {});

    yield* play.type(
      HtmlLocator.label("Video link"),
      "https://youtu.be/dQw4w9WgXcQ"
    );
    yield* play.click(HtmlLocator.role("button", { name: "Fetch" }));

    // The row renders from the real resolve answer, with a plain link.
    yield* play.expect(Locator.text("dQw4w9WgXcQ")).toExist();
    yield* play
      .expect(HtmlLocator.role("link", { name: "Download 720p" }))
      .toExist();

    expect(play.root.pending()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));
