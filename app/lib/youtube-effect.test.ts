import { Effect, Layer, Random } from "effect";
import { describe, expect, test } from "vitest";

import { stubFetch } from "./fake-fetch";
import { FetchDeps } from "./fetch-deps";
import type { TubeInfo } from "./youtube";
import {
  getYouTubeFormatsProgram,
  youtubeErrorMessage,
  YouTubeInfo,
} from "./youtube-effect";

const info = (
  formats: TubeInfo["formats"],
  playability = "OK",
  reason?: string
): TubeInfo => ({
  formats,
  playability,
  reason,
});

const mp4 = (
  url: string,
  height: number,
  muxed = false,
  contentLength?: string
) => ({
  ...(contentLength === undefined ? null : { contentLength }),
  height,
  mime_type: "video/mp4",
  muxed,
  url,
  width: 0,
});

const headOkFetch = stubFetch(() => new Response(null, { status: 200 }));

const publicHost = () => ["93.184.216.34"];

const layers = (
  getInfo: (id: string, client: "IOS" | "ANDROID") => TubeInfo,
  doFetch: typeof headOkFetch = headOkFetch,
  lookup: () => string[] = publicHost
) =>
  Layer.merge(
    Layer.succeed(FetchDeps)({ doFetch, lookup }),
    Layer.succeed(YouTubeInfo)({ getInfo })
  );

const runFormats = (id: string, layer: Layer.Layer<FetchDeps | YouTubeInfo>) =>
  Effect.runPromise(
    Effect.provide(getYouTubeFormatsProgram(id), layer).pipe(
      Random.withSeed("youtube-tests")
    )
  );

const runFormatsError = (
  id: string,
  layer: Layer.Layer<FetchDeps | YouTubeInfo>
) =>
  Effect.runPromise(
    Effect.flip(Effect.provide(getYouTubeFormatsProgram(id), layer))
  );

describe("youtube-effect", () => {
  test("keeps mp4 renditions best-first through layers", async () => {
    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(() =>
        info([
          mp4("https://x/360.mp4", 360),
          mp4("https://x/1080.mp4", 1080),
          mp4("https://x/720.mp4", 720),
        ])
      )
    );

    expect(formats.map((f) => f.videoUrl)).toEqual([
      "https://x/1080.mp4",
      "https://x/720.mp4",
      "https://x/360.mp4",
    ]);
  });

  test("falls back to ANDROID when the IOS urls refuse playback", async () => {
    const gated = "https://x/ios-gated.mp4";
    const open = "https://x/android-open.mp4";

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        (_id, client) =>
          client === "IOS" ? info([mp4(gated, 1080)]) : info([mp4(open, 360)]),
        stubFetch((_url, init) => {
          const host = new Headers(init?.headers).get("host");

          return new Response(null, {
            status: host === "x" && _url.includes("ios-gated") ? 403 : 200,
          });
        })
      )
    );

    expect(formats.map((f) => f.videoUrl)).toEqual([open]);
  });

  test("probes past a gated best rung instead of abandoning the client", async () => {
    const gated = "https://x/gated-1080.mp4";
    const open = "https://x/open-360.mp4";

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        () => info([mp4(gated, 1080), mp4(open, 360)]),
        stubFetch((_url) => {
          const gatedHead = _url.includes("gated");

          return new Response(null, { status: gatedHead ? 403 : 200 });
        })
      )
    );

    // neither client offered a muxed rung, so the video-only rungs come back
    expect(formats.map((f) => f.videoUrl)).toEqual([gated, open]);
  });

  test("keeps best-first order when probes run in parallel", async () => {
    const heights = [360, 1080, 720, 480, 2160, 144];

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(() => info(heights.map((h) => mp4(`https://x/${h}.mp4`, h))))
    );

    expect(formats.map((f) => f.videoUrl)).toEqual([
      "https://x/2160.mp4",
      "https://x/1080.mp4",
      "https://x/720.mp4",
      "https://x/480.mp4",
      "https://x/360.mp4",
      "https://x/144.mp4",
    ]);
  });

  test("retries only the failed rungs once, without a second sweep", async () => {
    const slow = "https://x/slow-1080.mp4";
    const slower = "https://x/slower-720.mp4";
    const calls = new Map<string, number>();
    let infoCalls = 0;

    // the pinned dial rewrites the host, so count by path, not by url
    const keyOf = (url: string) => (url.includes("slow-1080") ? slow : slower);

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        (_id, client) => {
          infoCalls += 1;

          // ANDROID answers nothing so the sweep still visits both clients once
          return client === "IOS"
            ? info([mp4(slow, 1080), mp4(slower, 720)])
            : info([]);
        },
        stubFetch((url) => {
          const key = keyOf(url);

          calls.set(key, (calls.get(key) ?? 0) + 1);

          // the first pass lands in throttling, the retry gets through
          return new Response(null, {
            status: (calls.get(key) ?? 0) <= 1 ? 403 : 200,
          });
        })
      )
    );

    expect(formats.map((f) => f.videoUrl)).toEqual([slow, slower]);
    expect(calls.get(slow)).toBe(2);
    expect(calls.get(slower)).toBe(2);
    expect(infoCalls).toBe(2);
  });

  test("caps parallel probes at four in flight", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let started = 0;
    let release: (() => void) | undefined;

    // eslint-disable-next-line promise/avoid-new -- the gate opens on the fourth starter, not on a timer, so the overlap is causal, not statistical
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const urls = Array.from({ length: 8 }, (_, i) => `https://x/${i}.mp4`);

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        () => info(urls.map((u, i) => mp4(u, 100 + i))),
        stubFetch(() => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          started += 1;

          // the fourth starter opens the gate: all four slots are provably
          // full before any probe can finish, so the count is exact
          if (started === 4) {
            release?.();
          }

          return gate.then(() => {
            inFlight -= 1;

            return new Response(null, { status: 200 });
          });
        })
      )
    );

    expect(formats).toHaveLength(8);
    expect(maxInFlight).toBe(4);
  });

  test("probes only the unstamped rungs", async () => {
    const stamped = "https://x/stamped-1080.mp4";
    const fresh = "https://x/fresh-360.mp4";
    const fetched: string[] = [];

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        () =>
          info([mp4(stamped, 1080, true, "1184053"), mp4(fresh, 360, true)]),
        stubFetch((url) => {
          fetched.push(url);

          return new Response(null, { status: 200 });
        })
      )
    );

    expect(formats.map((f) => f.videoUrl)).toEqual([stamped, fresh]);
    expect(fetched).toHaveLength(1);
    expect(fetched[0]).toContain("fresh-360");
  });

  test("treats 206 as playable and 416 as dead", async () => {
    const partial = "https://x/partial-360.mp4";

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        (_id, client) =>
          client === "IOS"
            ? info([mp4("https://x/dead-1080.mp4", 1080)])
            : info([mp4(partial, 360)]),
        stubFetch((url) =>
          url.includes("dead")
            ? new Response(null, { status: 416 })
            : new Response(null, {
                headers: { "Content-Range": "bytes 0-0/1184053" },
                status: 206,
              })
        )
      )
    );

    expect(formats.map((f) => f.videoUrl)).toEqual([partial]);
  });

  test("falls back to HEAD only when a host fails the Range request", async () => {
    const url = "https://x/range-hater-720.mp4";
    const methods: (string | undefined)[] = [];

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        () => info([mp4(url, 720)]),
        stubFetch((_url, init) => {
          methods.push(init?.method);

          if (init?.method === "HEAD") {
            return new Response(null, { status: 200 });
          }

          throw new TypeError("range reset");
        })
      )
    );

    expect(formats.map((f) => f.videoUrl)).toEqual([url]);
    expect(methods).toContain("HEAD");
  });

  test("skips probes when the player response proves playability", async () => {
    let calls = 0;

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        () => info([mp4("https://x/720.mp4", 720, true, "1184053")]),
        stubFetch(() => {
          calls += 1;

          return new Response(null, { status: 200 });
        })
      )
    );

    expect(formats.map((f) => f.videoUrl)).toEqual(["https://x/720.mp4"]);
    expect(calls).toBe(0);
  });

  test("prefers a muxed stream so the download has sound", async () => {
    // the real payload for a video like this: IOS lists only adaptive (video
    // only) rungs, ANDROID lists a progressive one
    const silent = "https://x/adaptive-1080.mp4";
    const sound = "https://x/progressive-360.mp4";

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers((_id, client) =>
        client === "IOS"
          ? info([mp4(silent, 1080, false)])
          : info([
              mp4(sound, 360, true),
              mp4("https://x/adaptive-720.mp4", 720, false),
            ])
      )
    );

    expect(formats.map((f) => f.videoUrl)).toEqual([sound]);
  });

  test("reports an unplayable video with its reason", async () => {
    const error = await runFormatsError(
      "dQw4w9WgXcQ",
      layers(() => info([], "LOGIN_REQUIRED", "Sign in to confirm your age"))
    );

    expect(error._tag).toBe("YouTubeUnavailable");
    expect(youtubeErrorMessage(error)).toContain("Sign in to confirm your age");
  });

  test("reports unreachable YouTube instead of crashing", async () => {
    const error = await runFormatsError(
      "dQw4w9WgXcQ",
      layers(() => {
        throw new TypeError("fetch failed");
      })
    );

    expect(error._tag).toBe("YouTubeUnreachable");
    expect(youtubeErrorMessage(error)).toBe(
      "YouTube is unreachable right now. Try again later."
    );
  });

  test("refuses to send a HEAD request to a private format host", async () => {
    const fetched: string[] = [];

    const record = stubFetch((url) => {
      fetched.push(url);

      return new Response(null, { status: 200 });
    });

    const formats = await runFormats(
      "dQw4w9WgXcQ",
      layers(
        () => info([mp4("http://169.254.169.254/latest/meta-data/", 1080)]),
        record,
        () => ["169.254.169.254"]
      )
    );

    expect(formats).toEqual([]);
    expect(fetched).toEqual([]);
  });

  test("every tag maps to its legacy message", async () => {
    const unavailable = await runFormatsError(
      "dQw4w9WgXcQ",
      layers(() => info([], "LOGIN_REQUIRED", "Sign in to confirm your age"))
    );

    expect(youtubeErrorMessage(unavailable)).toBe(
      "This video is unavailable: Sign in to confirm your age. Private or age-restricted videos need a login, which is not supported."
    );
  });
});
