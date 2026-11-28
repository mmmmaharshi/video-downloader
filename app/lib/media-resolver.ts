// Module: MediaResolver — deep module per CONTEXT.md
// Interface: resolve(sourceUrl, deps?) → VideoAsset[]
// A post can hold several videos (X lists them all in mediaDetails); Instagram's page
// exposes at most one, so IG resolves to a one-element list.
// Seam: fetch (live in prod, in-memory fixtures in tests — two adapters = real seam)

import { Effect } from "effect";

import { containerOf } from "./container";
import {
  resolveDailymotionProgram,
  toThrownError as toDailymotionThrownError,
} from "./dailymotion-effect";
import {
  resolveFacebookProgram,
  toThrownError as toFacebookThrownError,
} from "./facebook-effect";
import { fetchDepsLayer } from "./fetch-deps";
import type { FetchDeps } from "./fetch-deps";
import {
  resolveGenericProgram,
  toThrownError as toGenericThrownError,
} from "./generic-effect";
import { resolveInstagramProgram, toThrownError } from "./instagram-effect";
import {
  resolveLoomProgram,
  toThrownError as toLoomThrownError,
} from "./loom-effect";
import { EMPTY_LINK } from "./messages";
import { extractThumbnail } from "./og-meta";
import { hostMatches, isPlatformHost } from "./platforms";
import type { HostLookup } from "./public-host";
import {
  resolveRedditProgram,
  toThrownError as toRedditThrownError,
} from "./reddit-effect";
import { byQuality, renditionLabel } from "./renditions";
import type { VideoAsset } from "./resolve-query";
import { resolveRumbleProgram, rumbleErrorMessage } from "./rumble-effect";
import {
  resolveStreamableProgram,
  toThrownError as toStreamableThrownError,
} from "./streamable-effect";
import {
  resolveThreadsProgram,
  toThrownError as toThreadsThrownError,
} from "./threads-effect";
import {
  resolveTikTokProgram,
  toThrownError as toTikTokThrownError,
} from "./tiktok-effect";
import {
  resolveTwitterProgram,
  toThrownError as toTwitterThrownError,
} from "./twitter-effect";
import {
  resolveVimeoProgram,
  toThrownError as toVimeoThrownError,
} from "./vimeo-effect";
import { getYouTubeFormats } from "./youtube";
import type { TubeAsset, YouTubeDeps } from "./youtube";

export interface MediaResolverDeps {
  fetch?: typeof fetch | undefined;
  youtube?:
    | ((id: string, deps?: YouTubeDeps) => Promise<TubeAsset[]> | TubeAsset[])
    | undefined;
  lookup?: HostLookup | undefined;
}

// Path shapes only: the host comes from the one list in Platforms.
const INSTA_PATH_RE =
  /^\/(?<kind>p|reels?|tv)\/(?<shortcode>[A-Za-z0-9_-]+)\/?$/u;

const TWEET_PATH_RE = /^\/(?:[^/?#]+\/)*status(?:es)?\/(?<id>\d+)(?:[/?#]|$)/iu;

// One URL/host read for every matcher: a link that cannot parse matches nothing.
const parseTarget = (
  sourceUrl: string
): { host: string; url: URL } | undefined => {
  try {
    const url = new URL(sourceUrl);

    return { host: url.hostname.toLowerCase(), url };
  } catch {
    return undefined;
  }
};

const instagramPost = (
  url: string
): { kind: string; shortcode: string } | undefined => {
  const parsed = URL.parse(url);

  if (!parsed || !hostMatches("instagram", parsed.hostname.toLowerCase())) {
    return undefined;
  }

  const groups = parsed.pathname.match(INSTA_PATH_RE)?.groups;

  if (!groups?.kind || !groups.shortcode) {
    return undefined;
  }

  // the embed route takes the singular form of the path the link used
  const kind = groups.kind === "reels" ? "reel" : groups.kind;

  return { kind, shortcode: groups.shortcode };
};

const tweetId = (url: string): string | undefined => {
  const parsed = URL.parse(url);

  if (!parsed || !hostMatches("twitter", parsed.hostname.toLowerCase())) {
    return undefined;
  }

  return parsed.pathname.match(TWEET_PATH_RE)?.groups?.id;
};

// a supported host with an unrecognized path is a mistyped platform link,
// not a generic page — fail fast instead of fetching it
const isKnownMediaHost = (sourceUrl: string): boolean =>
  isPlatformHost(new URL(sourceUrl).hostname.toLowerCase());

// Instagram answers the plural /reels/ route with a login redirect for anonymous
// fetches while /reel/ serves the same post: fetch the canonical singular form.
const canonicalReelUrl = (url: string): string =>
  url.replace("instagram.com/reels/", "instagram.com/reel/");

// A watch page is identified by its 11-char id, wherever it sits: watch?v= (any param
// order), youtu.be, /shorts/, /live/, /embed/. A regex cannot read query params, so parse.
const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/u;

const matchYouTubeId = (sourceUrl: string): string | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (host === "youtu.be") {
    const [id] = url.pathname.slice(1).split("/");

    return id && YT_ID_RE.test(id) ? id : undefined;
  }

  if (hostMatches("youtube", host)) {
    const v = url.searchParams.get("v");

    if (v && YT_ID_RE.test(v)) {
      return v;
    }

    const pathId = url.pathname.match(
      /^\/(?:shorts|live|embed)\/(?<pathId>[A-Za-z0-9_-]{11})(?:\/|$)/u
    )?.groups?.pathId;

    if (pathId) {
      return pathId;
    }
  }

  return undefined;
};

// Facebook ships the video file only on the full (browser-header) page variant:
// browser_native_hd/sd_url inside the ScheduledServerJS payload, with og:video
// and hd_src/sd_src as fallbacks. Supported shapes: /reel/<id>, /watch/?v=<id>,
// /<page>/videos/<id>, and the fb.watch short link.
const matchFacebookId = (
  sourceUrl: string
): { id: string; fetchUrl: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (host === "fb.watch") {
    const [code] = url.pathname.slice(1).split("/");

    return code ? { fetchUrl: sourceUrl, id: code } : undefined;
  }

  if (hostMatches("facebook", host)) {
    const reel = url.pathname.match(/^\/reel\/(?<id>\d+)(?:\/|$)/u)?.groups?.id;

    if (reel) {
      return { fetchUrl: `https://www.facebook.com/reel/${reel}/`, id: reel };
    }

    const v = url.searchParams.get("v");

    if (v && /^\d+$/u.test(v)) {
      return { fetchUrl: `https://www.facebook.com/watch/?v=${v}`, id: v };
    }

    const video = url.pathname.match(/\/videos\/(?<id>\d+)(?:\/|$)/u)?.groups
      ?.id;

    if (video) {
      return {
        fetchUrl: `https://www.facebook.com/watch/?v=${video}`,
        id: video,
      };
    }
  }

  return undefined;
};

// Reddit posts with video: the .json endpoint exposes media.reddit_video.fallback_url
// (the direct mp4) plus a thumbnail. Crossposts carry the media on crosspost_parent_list.
const matchReddit = (sourceUrl: string): { id: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (!hostMatches("reddit", host)) {
    return undefined;
  }

  // redd.it short links carry the id as the whole path
  if (host === "redd.it") {
    const [id] = url.pathname.slice(1).split("/");

    return id ? { id } : undefined;
  }

  const comments = url.pathname.match(/\/comments\/(?<id>[a-z0-9]+)/iu)?.groups
    ?.id;

  if (comments) {
    return { id: comments };
  }

  return undefined;
};

const matchStreamable = (sourceUrl: string): { code: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (!hostMatches("streamable", host)) {
    return undefined;
  }

  // the short link is /<code>; the /o/, /s/, /e/ and /embed/ prefixes are path
  // segments, never letters of the code
  const [, first = "", second = ""] = url.pathname.split("/");
  const code = ["o", "s", "e", "embed"].includes(first) ? second : first;

  return /^[A-Za-z0-9]+$/u.test(code) ? { code } : undefined;
};

const matchVimeo = (
  sourceUrl: string
): { hash?: string; id: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (!hostMatches("vimeo", host)) {
    return undefined;
  }

  const path = url.pathname;

  const videoMatch = path.match(
    /\/video\/(?<id>\d+)(?:\/(?<hash>[A-Za-z0-9]+))?/u
  );

  if (videoMatch?.groups?.id) {
    return { hash: videoMatch.groups.hash, id: videoMatch.groups.id };
  }

  const direct = path.match(/^\/(?<id>\d+)(?:\/(?<hash>[A-Za-z0-9]+))?/u);

  if (direct?.groups?.id) {
    return { hash: direct.groups.hash, id: direct.groups.id };
  }

  return undefined;
};

const matchTikTok = (sourceUrl: string): { id: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (!hostMatches("tiktok", host)) {
    return undefined;
  }

  const id = url.pathname.match(/\/video\/(?<id>\d+)/u)?.groups?.id;

  return id ? { id } : undefined;
};

const matchThreads = (sourceUrl: string): { id: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (!hostMatches("threads", host)) {
    return undefined;
  }

  const id =
    url.pathname.match(/\/(?:post|t)\/(?<id>[A-Za-z0-9_-]+)/u)?.groups?.id ??
    // eslint-disable-next-line unicorn/prefer-array-find -- last non-empty path segment, not a filtered first match
    url.pathname.split("/").filter(Boolean).at(-1);

  return id ? { id } : undefined;
};

const matchDailymotion = (sourceUrl: string): { id: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (host === "dai.ly") {
    const [id] = url.pathname.slice(1).split("/");

    return id ? { id } : undefined;
  }

  if (!hostMatches("dailymotion", host)) {
    return undefined;
  }

  const id = url.pathname.match(
    /\/(?:video|embed\/video)\/(?<id>[A-Za-z0-9]+)/u
  )?.groups?.id;

  return id ? { id } : undefined;
};

const matchRumble = (
  sourceUrl: string
): { direct: boolean; id: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined || !hostMatches("rumble", parsed.host)) {
    return undefined;
  }

  const { url } = parsed;

  // Rumble ids carry their leading v (v1a2b3c); the embed page uses the same form
  const embed = url.pathname.match(/^\/embed\/(?<id>v[A-Za-z0-9]+)\/?$/u)
    ?.groups?.id;

  if (embed) {
    return { direct: true, id: embed };
  }

  const watch = url.pathname.match(/^\/v(?<id>[A-Za-z0-9]+)(?:[.-]|$)/u)?.groups
    ?.id;

  return watch ? { direct: false, id: `v${watch}` } : undefined;
};

const matchLoom = (sourceUrl: string): { id: string } | undefined => {
  const parsed = parseTarget(sourceUrl);

  if (parsed === undefined) {
    return undefined;
  }

  const { host, url } = parsed;

  if (!hostMatches("loom", host)) {
    return undefined;
  }

  const id = url.pathname.match(/\/(?:share|embed)\/(?<id>[A-Za-z0-9]+)/u)
    ?.groups?.id;

  return id ? { id } : undefined;
};

type YoutubeGetter = NonNullable<MediaResolverDeps["youtube"]>;

// One Effect program for every resolver: pure URL matching picks the branch
// and each platform program maps its typed failures to the legacy thrown-Error
// strings. resolveRaw provides the single FetchDeps Layer and runs this once,
// so the seam owns one Layer and one error channel instead of thirteen bridges.
// eslint-disable-next-line complexity -- dispatch over supported providers
const resolveDispatchProgram = (
  trimmed: string,
  getFormats: YoutubeGetter
): Effect.Effect<VideoAsset[], Error, FetchDeps> =>
  Effect.gen(function* dispatch() {
    const insta = instagramPost(trimmed);

    if (insta) {
      const { kind, shortcode } = insta;
      const canonical = canonicalReelUrl(trimmed);

      const streams = yield* Effect.mapError(
        resolveInstagramProgram({ kind, shortcode, sourceUrl: canonical }),
        toThrownError
      );

      return [
        {
          platform: "instagram" as const,
          shortcode,
          sourceUrl: canonical,
          thumbnail: streams.thumbnail,
          videoUrl: streams.videoUrl,
        },
      ];
    }

    const fb = matchFacebookId(trimmed);

    if (fb) {
      return yield* Effect.mapError(
        resolveFacebookProgram({
          fetchUrl: fb.fetchUrl,
          id: fb.id,
          sourceUrl: trimmed,
        }),
        toFacebookThrownError
      );
    }

    const tweet = tweetId(trimmed);

    if (tweet) {
      return yield* Effect.mapError(
        resolveTwitterProgram({ id: tweet, sourceUrl: trimmed }),
        toTwitterThrownError
      );
    }

    const reddit = matchReddit(trimmed);

    if (reddit) {
      return yield* Effect.mapError(
        resolveRedditProgram({
          fetchUrl: trimmed,
          id: reddit.id,
          sourceUrl: trimmed,
        }),
        toRedditThrownError
      );
    }

    const streamable = matchStreamable(trimmed);

    if (streamable) {
      return yield* Effect.mapError(
        resolveStreamableProgram({ code: streamable.code, sourceUrl: trimmed }),
        toStreamableThrownError
      );
    }

    const vimeo = matchVimeo(trimmed);

    if (vimeo) {
      return yield* Effect.mapError(
        resolveVimeoProgram({
          hash: vimeo.hash,
          id: vimeo.id,
          sourceUrl: trimmed,
        }),
        toVimeoThrownError
      );
    }

    const tiktok = matchTikTok(trimmed);

    if (tiktok) {
      return yield* Effect.mapError(
        resolveTikTokProgram({ id: tiktok.id, sourceUrl: trimmed }),
        toTikTokThrownError
      );
    }

    const threads = matchThreads(trimmed);

    if (threads) {
      const streams = yield* Effect.mapError(
        resolveThreadsProgram({ sourceUrl: trimmed }),
        toThreadsThrownError
      );

      return [
        {
          platform: "threads" as const,
          shortcode: threads.id,
          sourceUrl: trimmed,
          thumbnail: streams.thumbnail,
          videoUrl: streams.videoUrl,
        },
      ];
    }

    const dailymotion = matchDailymotion(trimmed);

    if (dailymotion) {
      return yield* Effect.mapError(
        resolveDailymotionProgram({ id: dailymotion.id, sourceUrl: trimmed }),
        toDailymotionThrownError
      );
    }

    const loom = matchLoom(trimmed);

    if (loom) {
      const streams = yield* Effect.mapError(
        resolveLoomProgram({ sourceUrl: trimmed }),
        toLoomThrownError
      );

      return [
        {
          platform: "loom" as const,
          shortcode: loom.id,
          sourceUrl: trimmed,
          thumbnail: streams.thumbnail,
          videoUrl: streams.videoUrl,
        },
      ];
    }

    const rumble = matchRumble(trimmed);

    if (rumble) {
      const streams = yield* Effect.mapError(
        resolveRumbleProgram({
          direct: rumble.direct,
          id: rumble.id,
          sourceUrl: trimmed,
        }),
        (error) => new Error(rumbleErrorMessage(error))
      );

      const { html, mp4s } = streams;

      // renditions of one VOD, not separate videos: one labeled asset per rung,
      // best first — the same picker YouTube gets.
      return byQuality(
        mp4s.map((m) => ({ height: m.meta?.h, url: m.url }))
      ).map((m) => ({
        label: renditionLabel(m),
        platform: "rumble" as const,
        shortcode: rumble.id,
        sourceUrl: trimmed,
        thumbnail: html === undefined ? undefined : extractThumbnail(html),
        videoUrl: m.url,
      }));
    }

    const ytId = matchYouTubeId(trimmed);

    if (ytId) {
      // the injectable formats seam stays a promise function: lift it so a sync
      // throw rejects like an async one, and keep a thrown Error as-is (the
      // seam's contract is Error; a non-Error double reports unreachable).
      const formats = yield* Effect.tryPromise({
        catch: (cause) =>
          cause instanceof Error
            ? cause
            : new Error("YouTube is unreachable right now. Try again later."),
        try: () => Promise.resolve().then(() => getFormats(ytId)),
      });

      // renditions of one video, not separate videos: one labeled asset per rung
      const assets = byQuality(
        formats.map((f) => ({
          height: f.height,
          title: f.title,
          url: f.videoUrl,
        }))
      ).map((f) => ({
        label: renditionLabel(f),
        platform: "youtube" as const,
        shortcode: ytId,
        sourceUrl: trimmed,
        thumbnail: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
        title: f.title,
        videoUrl: f.url,
      }));

      if (!assets.length) {
        return yield* Effect.fail(
          new Error("No downloadable video found for this post.")
        );
      }

      return assets;
    }

    if (!URL.parse(trimmed)) {
      return yield* Effect.fail(
        new Error("Invalid URL. Paste a link to a video page or file.")
      );
    }

    if (isKnownMediaHost(trimmed)) {
      return yield* Effect.fail(
        new Error(
          "Invalid URL. On this host only a video post or file link is downloadable."
        )
      );
    }

    // A video response's body is never read — only headers — so large files
    // cost nothing.
    return yield* Effect.mapError(
      resolveGenericProgram({ sourceUrl: trimmed }),
      toGenericThrownError
    );
  });

// async only so sync validation throws reject the promise instead of
// throwing synchronously — callers uniformly await
// eslint-disable-next-line require-await -- async for uniform await contract; the dispatch holds the complexity
const resolveRaw = async (
  sourceUrl: string,
  deps: MediaResolverDeps = {}
): Promise<VideoAsset[]> => {
  const trimmed = sourceUrl.trim();

  if (!trimmed) {
    throw new Error(EMPTY_LINK);
  }

  const layer = fetchDepsLayer(deps.fetch, deps.lookup);

  // the injectable formats seam keeps its promise shape, but it must inherit
  // this call's transport and DNS lookup: otherwise the YouTube HEAD probe
  // silently uses a different (Node-only) resolver than every other platform
  const getFormats: YoutubeGetter =
    deps.youtube ??
    ((id) => getYouTubeFormats(id, { fetch: deps.fetch, lookup: deps.lookup }));

  return Effect.runPromise(
    Effect.provide(resolveDispatchProgram(trimmed, getFormats), layer)
  );
};

// One owner for the gif fact. A resolver that only saw a URL (an og:video from
// another platform) still gets a real gif recognized here; the client never
// has to re-derive it from the path.
export const resolve = async (
  sourceUrl: string,
  deps: MediaResolverDeps = {}
): Promise<VideoAsset[]> => {
  const assets = await resolveRaw(sourceUrl, deps);

  return assets.map((asset) =>
    asset.gif === undefined && containerOf(asset.videoUrl) === "gif"
      ? { ...asset, gif: "file" }
      : asset
  );
};
