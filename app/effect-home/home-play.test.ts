// Whole-app Play for the Effect UI home: one test driving the real Home with
// its real layers end to end. An outer toLayer stub cannot override the layers
// Home provides (nested provides let the inner one win), so only the
// environment seams are stubbed: fetch answers /api/resolve with one canned
// youtube asset, and a window stub swallows the fallback navigation. No
// network, clipboard, or DOM download runs. Headless has no video element, so
// convertMp4ToGif fails by design and the app takes its fallback path
// (FailedConvertGif -> GoDownload with a notice).
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { afterEach, expect, test, vi } from "vitest";

import { API_RESOLVE } from "../lib/routes";
import { Home } from "./home";

const canned = {
  downloadHref: "/api/download?url=xgif",
  gif: "video" as const,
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

test("home fetches, renders, and dispatches the gif download", () =>
  Effect.gen(function* playFlow() {
    // The fallback download only sets location.href: record it, never navigate.
    vi.stubGlobal("window", { location: { href: "" } });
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

    // The row renders from the real resolve answer.
    yield* play.expect(Locator.text("dQw4w9WgXcQ")).toExist();

    // The download dispatches the real ConvertGif command.
    yield* play.click(HtmlLocator.role("button", { name: "Download GIF" }));

    // Headless cannot encode, so the app falls back to the original file.
    yield* play
      .expect(HtmlLocator.role("status"))
      .toHaveText("Conversion failed, getting the original instead.");

    const started = play.root
      .log()
      .filter((entry) => entry._tag === "CommandStarted")
      .map((entry) => entry.name);

    expect(started).toContain("home/ConvertGif");
    expect(started).toContain("home/GoDownload");
    expect(play.root.model()?.pendingDownloads).toEqual([]);
    expect(play.root.pending()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));
