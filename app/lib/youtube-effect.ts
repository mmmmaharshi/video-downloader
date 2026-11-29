import { Context, Duration, Effect, Random } from "effect";

import { FetchDeps } from "./fetch-deps";
import { fetchGuarded } from "./guarded-fetch";
import { unhandledError } from "./unhandled-error";
import type {
  ClientName,
  TubeAsset,
  TubeFormat,
  TubeInfo,
} from "./youtube-types";

// Module: YouTubeEffect — the anonymous MP4 extraction as an Effect program.
// The IOS client returns plain playback URLs with no attestation; some videos
// refuse anonymous playback on every IOS url, so a first-byte Range probe
// gates every rung and ANDROID is the fallback. A ladder that answers OK but
// plays nothing is usually throttling, not an unplayable video, so only the
// failed rungs are re-probed once, after a jittered breath, instead of
// re-sweeping every client. Dependencies arrive as Layers
// (FetchDeps for transport, YouTubeInfo for InnerTube); failures are a plain
// tagged union, mapped to the legacy user-facing strings at the bridge in
// youtube.ts, which keeps getYouTubeFormats' thrown-Error contract.

export interface YouTubeGetInfo {
  readonly getInfo: (
    id: string,
    client: ClientName
  ) => Promise<TubeInfo> | TubeInfo;
}

export class YouTubeInfo extends Context.Service<YouTubeInfo, YouTubeGetInfo>()(
  "YouTubeInfo"
) {}

export interface YouTubeUnreachable {
  readonly _tag: "YouTubeUnreachable";
  readonly cause: unknown;
}

export interface YouTubeUnavailable {
  readonly _tag: "YouTubeUnavailable";
  readonly reason: string;
}

export type YouTubeError = YouTubeUnavailable | YouTubeUnreachable;

// Legacy strings, pinned by test: the bridge keeps the promise contract while
// the program reasons in tags.
export const youtubeErrorMessage = (error: YouTubeError): string => {
  switch (error._tag) {
    case "YouTubeUnreachable": {
      return "YouTube is unreachable right now. Try again later.";
    }

    case "YouTubeUnavailable": {
      return `This video is unavailable: ${error.reason}. Private or age-restricted videos need a login, which is not supported.`;
    }

    default: {
      return unhandledError("YouTube", error);
    }
  }
};

// The bridge maps tags to thrown Errors; a named function (not an inline
// callback) so the call site stays a plain Effect pipeline.
export const toThrownError = (error: YouTubeError): Error => {
  if (error._tag === "YouTubeUnreachable") {
    return new Error(youtubeErrorMessage(error), { cause: error.cause });
  }

  return new Error(youtubeErrorMessage(error));
};

const CLIENTS: ClientName[] = ["IOS", "ANDROID"];

interface RungChoice {
  assets: TubeAsset[];
  muxed: boolean;
}

// Only muxed streams carry audio: a video-only rung downloads silent, so it is
// offered only when no client publishes a muxed rung at all.
const bestMp4s = (info: TubeInfo): RungChoice => {
  const mp4s = info.formats.filter(
    (f): f is TubeFormat & { url: string } =>
      f.mime_type.startsWith("video/mp4") && f.url !== undefined
  );

  const withAudio = mp4s.filter((f) => f.muxed === true);
  const chosen = withAudio.length > 0 ? withAudio : mp4s;

  return {
    assets: chosen
      .map((f) => ({ height: f.height ?? 0, videoUrl: f.url }))
      // eslint-disable-next-line unicorn/no-array-sort -- fresh mapped copy, and toSorted needs ES2023 lib
      .sort((a, b) => b.height - a.height),
    muxed: withAudio.length > 0,
  };
};

// A politeness bound, not a tuned optimum: at most four probes share the
// injected fetch client at once, enough to hide per-rung latency behind one
// round trip without hammering the host the probes are measuring. Raise it
// only with round-trip evidence. The client stays shared — one injected
// doFetch for every probe, never a client per rung — so keepalive reuse is the
// transport's default, not something this module configures.
const PROBE_CONCURRENCY = 4;

// An InnerTube format url is upstream-supplied; the guarded loop checks every
// hop so a redirect cannot carry the probe onto a private host. A failed probe
// means the client cannot play this video, not that the whole resolve failed.
const probeRange = (url: string): Effect.Effect<boolean, never, FetchDeps> =>
  Effect.gen(function* probe() {
    const { doFetch, lookup } = yield* FetchDeps;

    return yield* Effect.promise(async () => {
      const http = { doFetch, lookup };

      try {
        const { res } = await fetchGuarded(http, url, {
          headers: { Range: "bytes=0-0" },
          method: "GET",
        });

        // 206 (with Content-Range) proves servable bytes and 200 proves an
        // alive-but-Range-ignorant host; only 416 marks a dead rung outright.
        if (res.status === 416) {
          return false;
        }

        return res.ok;
      } catch {
        // the host failed the Range request itself (reset, refused Range):
        // measure a bare HEAD before condemning the rung, and only then.
        try {
          const { res } = await fetchGuarded(http, url, { method: "HEAD" });

          return res.ok;
        } catch {
          return false;
        }
      }
    });
  });

// liveGetInfo stamps each progressive url with the player response's byte
// length (see youtube.ts); a stamped rung needs no probe.
const isProven = (format: TubeFormat): boolean =>
  format.muxed === true &&
  format.url !== undefined &&
  format.contentLength !== undefined;

// One client's answer, reduced to the four things the sweep acts on.
type ClientOutcome =
  | { readonly cause: unknown; readonly tag: "failed" }
  | { readonly reason: string | undefined; readonly tag: "unplayable" }
  | { readonly tag: "none" }
  | {
      readonly assets: TubeAsset[];
      readonly muxed: boolean;
      readonly tag: "playable";
    };

// the best rung usually decides, but a throttled first rung must not condemn
// the rest of the ladder: probe the rungs in parallel (Effect.all keeps input
// order, so the ladder still reads best-first) and, when none answers, retry
// only the failed rungs once instead of re-sweeping every client. The result
// aligns with the input rungs so the caller can merge it back.
const probeLadder = (
  rungs: TubeAsset[]
): Effect.Effect<boolean[], never, FetchDeps> =>
  Effect.gen(function* probe() {
    const first = yield* Effect.all(
      rungs.map((candidate) => probeRange(candidate.videoUrl)),
      { concurrency: PROBE_CONCURRENCY }
    );

    if (first.every(Boolean)) {
      return first;
    }

    // the ladder answered OK but plays nothing: usually throttling, so breathe
    // with jitter (concurrent resolvers must not march in lockstep) and
    // re-probe only the rungs that failed. Random is injectable, so tests pin
    // it with a seed instead of racing wall-clock time.
    const jitter = yield* Random.next;

    yield* Effect.sleep(Duration.millis(250 + jitter * 500));

    const failedIndexes = first.flatMap((ok, index) => (ok ? [] : [index]));

    const second = yield* Effect.all(
      failedIndexes.map((index) => probeRange(rungs[index].videoUrl)),
      { concurrency: PROBE_CONCURRENCY }
    );

    const merged = [...first];

    for (const [k, rungIndex] of failedIndexes.entries()) {
      merged[rungIndex] = Boolean(second[k]);
    }

    return merged;
  });

const attemptClient = (
  id: string,
  client: ClientName,
  getInfo: (id: string, client: ClientName) => TubeInfo | Promise<TubeInfo>
): Effect.Effect<ClientOutcome, never, FetchDeps> =>
  Effect.gen(function* attempt() {
    // a per-client failure is data (fall through to the next client), not a
    // program failure: the attempt reports ok/cause and never rejects
    const answer = yield* Effect.promise(async () => {
      try {
        return { info: await getInfo(id, client), tag: "info" as const };
        // eslint-disable-next-line anti-slop/no-unknown-parameters -- the injected getInfo double can throw any value; the sentinel carries it opaquely as the unreachable cause without inspecting it
      } catch (error: unknown) {
        return { cause: error, tag: "failed" as const };
      }
    });

    if (answer.tag === "failed") {
      return { cause: answer.cause, tag: "failed" as const };
    }

    const { info } = answer;

    if (info.playability !== "OK") {
      return { reason: info.reason, tag: "unplayable" as const };
    }

    const { assets, muxed } = bestMp4s(info);

    if (assets.length === 0) {
      return { tag: "none" as const };
    }

    // a progressive url stamped with its byte length is proven playable by
    // the player response itself: probe only the unstamped rungs instead of
    // re-learning what InnerTube already said. The ladder keeps its shape:
    // playable means some rung is proven or probed alive.
    const provenUrls = new Set<string>();

    for (const format of info.formats) {
      if (isProven(format) && format.url !== undefined) {
        provenUrls.add(format.url);
      }
    }

    const unproven = assets.filter(
      (candidate) => !provenUrls.has(candidate.videoUrl)
    );

    const probed = unproven.length === 0 ? [] : yield* probeLadder(unproven);

    const playable = unproven.length < assets.length || probed.some(Boolean);

    if (!playable) {
      return { tag: "none" as const };
    }

    return {
      assets: assets.map((m) => ({ ...m, title: info.title })),
      muxed,
      tag: "playable" as const,
    };
  });

// What one sweep over the clients concluded.
type SweepResult =
  | { readonly assets: TubeAsset[]; readonly tag: "muxed" | "silent" }
  | { readonly cause: unknown; readonly tag: "unreachable" }
  | { readonly reason: string; readonly tag: "unavailable" }
  | { readonly tag: "empty" };

const runSweep = (
  id: string,
  getInfo: (id: string, client: ClientName) => TubeInfo | Promise<TubeInfo>
): Effect.Effect<SweepResult, never, FetchDeps> =>
  Effect.gen(function* sweep() {
    let answered = false;
    let failure: unknown;
    let reason: string | undefined;
    let silentFallback: TubeAsset[] | undefined;

    for (const client of CLIENTS) {
      const outcome = yield* attemptClient(id, client, getInfo);

      if (outcome.tag === "failed") {
        failure = outcome.cause;
      } else {
        answered = true;

        if (outcome.tag === "unplayable") {
          reason ??= outcome.reason;
        } else if (outcome.tag === "playable") {
          // a muxed answer wins outright; a video-only one is kept only in
          // case no client offers sound for this video
          if (outcome.muxed) {
            return { assets: outcome.assets, tag: "muxed" as const };
          }

          silentFallback ??= outcome.assets;
        }
      }
    }

    if (!answered) {
      return { cause: failure, tag: "unreachable" as const };
    }

    if (silentFallback !== undefined) {
      return { assets: silentFallback, tag: "silent" as const };
    }

    if (reason !== undefined) {
      return { reason, tag: "unavailable" as const };
    }

    return { tag: "empty" as const };
  });

export const getYouTubeFormatsProgram = (
  id: string
): Effect.Effect<TubeAsset[], YouTubeError, FetchDeps | YouTubeInfo> =>
  Effect.gen(function* program() {
    const { getInfo } = yield* YouTubeInfo;

    // one sweep: throttling is answered by the per-rung retry inside the
    // probe, so a video with truly no mp4 answer costs no second sweep and
    // no fixed sleep.
    const result = yield* runSweep(id, getInfo);

    if (result.tag === "muxed" || result.tag === "silent") {
      return result.assets;
    }

    if (result.tag === "unreachable") {
      return yield* Effect.fail({
        _tag: "YouTubeUnreachable" as const,
        cause: result.cause,
      });
    }

    if (result.tag === "unavailable") {
      return yield* Effect.fail({
        _tag: "YouTubeUnavailable" as const,
        reason: result.reason,
      });
    }

    return [];
  });
