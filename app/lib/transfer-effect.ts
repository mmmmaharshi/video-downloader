import { Effect, Option } from "effect";

import { readCappedUtf8 } from "./capped-body";
import { containerOf, isManifestContainer } from "./container";
import type { Container } from "./container";
import { FetchDeps, classifyTransportError } from "./fetch-deps";
import { FETCH_TIMEOUT_MS, fetchGuarded } from "./guarded-fetch";
import type { HostLookup } from "./public-host";
import { UA } from "./user-agent";

// Module: TransferEffect — the download proxy as an Effect program.
// Dependencies arrive as a FetchDeps Layer; failures are a plain tagged union,
// mapped to the legacy thrown-Response contract at the bridge in transfer.ts
// (ADR-0001 keeps Transfer's Response currency). Byte caps, range
// passthrough, and manifest absolutization move with the flow so the two
// never disagree.

// stays inside the function's own wall clock; the platform still cuts a stream that overruns it
const UPSTREAM_MAX_MS = 4 * 60_000;

// one download through the function, not a bulk mirror
const MAX_DOWNLOAD_BYTES = 1024 ** 3;

export interface TransferForbidden {
  readonly _tag: "TransferForbidden";
}

export interface TransferUnreachable {
  readonly _tag: "TransferUnreachable";
}

export interface TransferBadUpstream {
  readonly _tag: "TransferBadUpstream";
  readonly status: number;
}

export interface TransferTooLarge {
  readonly _tag: "TransferTooLarge";
}

export type TransferError =
  | TransferBadUpstream
  | TransferForbidden
  | TransferTooLarge
  | TransferUnreachable;

// One 413 for both places that answer it: a known length refuses before the
// body, and a manifest read refuses while buffering.
const TOO_LARGE_MESSAGE = "This file is too large to download here";

const tooLarge = (): Response =>
  new Response(TOO_LARGE_MESSAGE, { status: 413 });

// Legacy contracts, pinned by test: the bridge keeps proxy()'s thrown-Response
// behavior while the program reasons in tags.
export const toThrownResponse = (error: TransferError): Response => {
  switch (error._tag) {
    case "TransferForbidden": {
      // legacy transfer copy has no trailing period; the guard message does
      return new Response("Only public links are supported", { status: 403 });
    }

    case "TransferUnreachable": {
      return new Response("Upstream unreachable", { status: 502 });
    }

    case "TransferBadUpstream": {
      return new Response(`Upstream ${error.status}`, { status: 502 });
    }

    case "TransferTooLarge": {
      return tooLarge();
    }

    default: {
      const exhaustive: never = error;

      throw new Error(`Unhandled TransferError: ${JSON.stringify(exhaustive)}`);
    }
  }
};

// A manifest is text the proxy rewrote, not bytes it streamed: caching the
// rewrite input skips the upstream fetch on repeat views without ever
// holding video. The final-url entry skips redirect hops the same way; the
// hops themselves stay guarded because fetchGuarded re-checks every one.
export interface TransferManifestEntry {
  readonly at: number;
  readonly bytes: number;
  readonly contentType: string;
  readonly text: string;
}

export interface TransferFinalUrlEntry {
  readonly at: number;
  readonly finalUrl: string;
}

export interface TransferCache {
  readonly finalUrls: Map<string, TransferFinalUrlEntry>;
  readonly manifests: Map<string, TransferManifestEntry>;
}

export const createTransferCache = (): TransferCache => ({
  finalUrls: new Map(),
  manifests: new Map(),
});

// In-isolate memo, not the Cache API: every cached value (a rewritten
// manifest, a post-redirect media URL) is public CDN data with no user
// identity in it, so cross-request reuse is the point, not a leak. The
// cache and clock stay injectable for tests; promote to `caches.default`
// only with a workers-pool test seam that can observe the async store.
const defaultTransferCache: TransferCache = createTransferCache();

// the window a cached entry stays usable, clamped so a caller cannot ask for
// stale-by-default or refresh-every-hit
const DEFAULT_CACHE_TTL_S = 120;
const MIN_CACHE_TTL_S = 30;
const MAX_CACHE_TTL_S = 300;

const MAX_CACHE_ENTRIES = 64;

const cacheTtlMs = (ttlSec?: number | undefined): number => {
  const clamped = Math.min(
    MAX_CACHE_TTL_S,
    Math.max(MIN_CACHE_TTL_S, ttlSec ?? DEFAULT_CACHE_TTL_S)
  );

  return clamped * 1000;
};

const freshEntry = <Entry extends { readonly at: number }>(
  map: Map<string, Entry>,
  key: string,
  now: number,
  ttlMs: number
): Entry | undefined => {
  const hit = map.get(key);

  if (hit === undefined || now - hit.at > ttlMs) {
    if (hit !== undefined) {
      map.delete(key);
    }

    return undefined;
  }

  return hit;
};

const storeEntry = <Entry>(
  map: Map<string, Entry>,
  key: string,
  entry: Entry
): void => {
  if (!map.has(key) && map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next();

    if (!oldest.done) {
      map.delete(oldest.value);
    }
  }

  map.set(key, entry);
};

// content-length is only a claim from upstream. Count the bytes that actually
// arrive so a chunked or under-reported body cannot exceed the cap.
const boundedBody = (
  body: ReadableStream<Uint8Array>,
  limit: number,
  onCancel: () => void
): ReadableStream<Uint8Array> => {
  let seen = 0;

  // TS's DOM lib omits the cancel slot the runtime honors, so the extra
  // member carries it; the pipe itself stays exactly what it was
  const transformer: Transformer<Uint8Array, Uint8Array> & {
    cancel?: () => void;
  } = {
    cancel() {
      // the client went away mid-stream: stop the upstream, not just ourselves
      onCancel();
    },
    transform(chunk, controller) {
      seen += chunk.byteLength;

      if (seen > limit) {
        // headers are already on the wire, so the client sees a truncated
        // download instead of a late 413; the length check above covers the
        // hosts that declare their size
        controller.error(new Error(TOO_LARGE_MESSAGE));

        return;
      }

      controller.enqueue(chunk);
    },
  };

  return body.pipeThrough(new TransformStream(transformer));
};

// A manifest is buffered to rewrite its refs, so it needs a small cap of its
// own: a playlist is text, and downloading the video's 1 GiB budget into memory
// would be a mistake.
const MANIFEST_MAX_BYTES = 8 * 1024 * 1024;

const readCappedText = async (
  body: ReadableStream<Uint8Array> | null,
  limit: number
): Promise<string> => {
  const { exceeded, text } = await readCappedUtf8(body, limit);

  if (exceeded) {
    throw tooLarge();
  }

  return text;
};

// A manifest points at its media relatively, and a saved playlist has no base
// url left to resolve them against, so the downloaded file would not play.
// Rewrite every reference absolute. `new URL` leaves absolute refs alone.
// `catch` keeps a reference that is not a url at all verbatim: the player fails
// that one file, rather than us failing the whole download.
const absolutize = (ref: string, base: string): string => {
  try {
    return new URL(ref, base).href;
  } catch {
    return ref;
  }
};

const absolutizeM3u8 = (body: string, base: string): string =>
  body
    .split("\n")
    .map((line) => {
      if (line.trim() === "") {
        return line;
      }

      // tags carry their own refs in URI="…" attributes (key, init map, renditions)
      const tagged = line.replaceAll(
        /URI="(?<ref>[^"]+)"/gu,
        (_match, ref: string) => `URI="${absolutize(ref, base)}"`
      );

      return tagged.startsWith("#") ? tagged : absolutize(tagged.trim(), base);
    })
    .join("\n");

// The DASH refs are BaseURL elements and the attributes that name media
// (byte ranges — indexRange, mediaRange — are numbers, not urls, so they are
// left alone). Median templates like `$Number$` survive `new URL` verbatim.
const absolutizeMpd = (body: string, base: string): string =>
  body
    .replaceAll(
      /<BaseURL>(?<ref>[^<]+)<\/BaseURL>/gu,
      (_match, ref: string) =>
        `<BaseURL>${absolutize(ref.trim(), base)}</BaseURL>`
    )
    .replaceAll(
      /(?<attr>\b(?:initialization|media|sourceURL|xlink:href)=")(?<ref>[^"]+)"/gu,
      (_match, attr: string, ref: string) => `${attr}${absolutize(ref, base)}"`
    );

const absolutizeManifest = (
  body: string,
  base: string,
  container: Container
): string =>
  container === "mpd" ? absolutizeMpd(body, base) : absolutizeM3u8(body, base);

// one header shape for the download, whether the manifest came from the
// upstream or the cache, so the two can never disagree
const downloadHeaders = (stem: string, contentType: string, ext: Container) => {
  // the stem arrives from the query string — keep it out of the header grammar
  const safeName = stem.replaceAll(/[^\w.-]+/gu, "_");

  return {
    "Cache-Control": "private, max-age=60",
    "Content-Disposition": `attachment; filename="${safeName}.${ext}"`,
    "Content-Type": contentType,
  };
};

interface TransferInput {
  readonly cache?: TransferCache | undefined;
  readonly cacheTtlSec?: number | undefined;
  readonly maxBytes?: number | undefined;
  readonly maxMs?: number | undefined;
  readonly now?: number | undefined;
  readonly range?: string | null | undefined;
  readonly signal?: AbortSignal | null | undefined;
  readonly stem: string;
  readonly videoUrl: string;
}

// a repeat view skips the fetch when the last rewrite is still fresh; a
// range asks for a slice, not the whole file, so it always refetches
const serveCachedManifest = (args: {
  readonly cache: TransferCache;
  readonly limit: number;
  readonly now: number;
  readonly range: string | null;
  readonly stem: string;
  readonly ttlMs: number;
  readonly videoUrl: string;
}): Effect.Effect<Option.Option<Response>, TransferError> =>
  Effect.gen(function* cached() {
    if (args.range !== null) {
      return Option.none();
    }

    const hit = freshEntry(
      args.cache.manifests,
      args.videoUrl,
      args.now,
      args.ttlMs
    );

    if (hit === undefined) {
      return Option.none();
    }

    const hitExt = containerOf(args.videoUrl, hit.contentType);

    if (!isManifestContainer(hitExt)) {
      return Option.none();
    }

    if (hit.bytes > Math.min(MANIFEST_MAX_BYTES, args.limit)) {
      return yield* Effect.fail({ _tag: "TransferTooLarge" as const });
    }

    return Option.some(
      new Response(absolutizeManifest(hit.text, args.videoUrl, hitExt), {
        headers: downloadHeaders(args.stem, hit.contentType, hitExt),
      })
    );
  });

interface UpstreamFetch {
  readonly body: ReadableStream<Uint8Array>;
  readonly res: Response;
  readonly url: string;
}

// one guarded fetch of the file itself: each hop is checked against the
// guard and dials the approved address, so no separate guard call is needed
const fetchUpstream = (args: {
  readonly clientSignal: AbortSignal | null;
  readonly doFetch: typeof fetch;
  readonly lookup: HostLookup;
  readonly maxMs: number;
  readonly range: string | null;
  readonly startUrl: string;
  readonly stopUpstream: AbortController;
}): Effect.Effect<UpstreamFetch, TransferError> =>
  Effect.gen(function* fetch() {
    // fast-fail when headers stall; the overall bound accepts truncating a stalled stream
    const guarded = yield* Effect.tryPromise({
      catch: (cause) =>
        classifyTransportError(cause, {
          badRedirect: { _tag: "TransferUnreachable" as const },
          blocked: { _tag: "TransferForbidden" as const },
          tooManyRedirects: { _tag: "TransferUnreachable" as const },
          unreachable: { _tag: "TransferUnreachable" as const },
          unresolved: { _tag: "TransferForbidden" as const },
        }),
      try: () => {
        const timer = setTimeout(
          () => args.stopUpstream.abort(),
          FETCH_TIMEOUT_MS
        );

        const headers = new Headers({ "User-Agent": UA });

        // a seeking video asks for byte ranges; the upstream answers 206 and the
        // proxy passes that answer through instead of rebuffering the whole file
        if (args.range !== null) {
          headers.set("Range", args.range);
        }

        const signals: AbortSignal[] = [
          args.stopUpstream.signal,
          AbortSignal.timeout(args.maxMs),
        ];

        // the client going away aborts the fetch with it
        if (args.clientSignal !== null) {
          signals.push(args.clientSignal);
        }

        return fetchGuarded(
          { doFetch: args.doFetch, lookup: args.lookup },
          args.startUrl,
          {
            headers,
            // the overall bound outlives this block: a trickling upstream must not hold the connection forever
            signal: AbortSignal.any(signals),
          }
        ).finally(() => clearTimeout(timer));
      },
    });

    const { body } = guarded.res;

    if (!guarded.res.ok || body === null) {
      return yield* Effect.fail({
        _tag: "TransferBadUpstream" as const,
        status: guarded.res.status,
      });
    }

    return { body, res: guarded.res, url: guarded.url };
  });

// remember a successful manifest read for repeat views: the rewrite input,
// not the rewritten text, keyed by the request url the refs resolve against
const cacheManifest = (args: {
  readonly cache: TransferCache;
  readonly contentType: string;
  readonly now: number;
  readonly range: string | null;
  readonly text: string;
  readonly videoUrl: string;
}): void => {
  if (args.range === null) {
    storeEntry(args.cache.manifests, args.videoUrl, {
      at: args.now,
      bytes: new TextEncoder().encode(args.text).length,
      contentType: args.contentType,
      text: args.text,
    });
  }
};

export const transferProgram = (
  input: TransferInput
): Effect.Effect<Response, TransferError, FetchDeps> =>
  Effect.gen(function* program() {
    const { stem, videoUrl } = input;
    const { doFetch, lookup } = yield* FetchDeps;

    const cache = input.cache ?? defaultTransferCache;
    const clientSignal = input.signal ?? null;
    const limit = input.maxBytes ?? MAX_DOWNLOAD_BYTES;
    const maxMs = input.maxMs ?? UPSTREAM_MAX_MS;
    const now = input.now ?? Date.now();
    const range = input.range ?? null;
    const ttlMs = cacheTtlMs(input.cacheTtlSec);

    const served = yield* serveCachedManifest({
      cache,
      limit,
      now,
      range,
      stem,
      ttlMs,
      videoUrl,
    });

    if (Option.isSome(served)) {
      return served.value;
    }

    // a repeat view skips redirect hops when the last landing is still fresh
    const startUrl =
      freshEntry(cache.finalUrls, videoUrl, now, ttlMs)?.finalUrl ?? videoUrl;

    // one owned abort for the whole transfer: a stalled header, the total
    // bound, the client's disconnect, and a downstream cancel all funnel here.
    // aborting the composed fetch signal destroys its body, which a direct
    // body.cancel could not do once the pipe holds the lock
    const stopUpstream = new AbortController();

    const {
      body,
      res: upstream,
      url: finalUrl,
    } = yield* fetchUpstream({
      clientSignal,
      doFetch,
      lookup,
      maxMs,
      range,
      startUrl,
      stopUpstream,
    });

    // remember where the hops landed so the next identical request skips them;
    // the bytes themselves are never cached
    if (finalUrl !== videoUrl) {
      storeEntry(cache.finalUrls, videoUrl, { at: now, finalUrl });
    }

    const contentType = upstream.headers.get("content-type") ?? "video/mp4";

    // the container decides the download's extension: one rule, shared with the
    // preview, so the two can never disagree about what this file is
    const ext = containerOf(videoUrl, contentType);

    const base = downloadHeaders(stem, contentType, ext);

    const length = upstream.headers.get("content-length");

    if (length && Number(length) > limit) {
      yield* Effect.promise(() => body.cancel());

      return yield* Effect.fail({ _tag: "TransferTooLarge" as const });
    }

    // a downstream cancel must stop the upstream too: aborting the fetch
    // destroys its body, so neither egress nor pulls continue after one.
    // the client's own disconnect needs no listener: its signal is already
    // in the composed fetch signal, so the fetch aborts with it directly
    const dropUpstream = (): void => {
      stopUpstream.abort();
    };

    // a 206 is a byte slice, not a file: stream it through untouched, naming nothing
    if (upstream.status === 206) {
      const rangeHeaders = new Headers({
        "Cache-Control": "private, max-age=60",
        "Content-Type": contentType,
      });

      for (const name of ["Accept-Ranges", "Content-Length", "Content-Range"]) {
        const value = upstream.headers.get(name);

        if (value) {
          rangeHeaders.set(name, value);
        }
      }

      return new Response(boundedBody(body, limit, dropUpstream), {
        headers: rangeHeaders,
        status: 206,
      });
    }

    if (isManifestContainer(ext)) {
      const text = yield* Effect.tryPromise({
        // overflow answers 413; anything else that breaks mid-body is the
        // upstream failing, which must not claim the file was too large
        catch: (cause) =>
          cause instanceof Response
            ? { _tag: "TransferTooLarge" as const }
            : { _tag: "TransferUnreachable" as const },
        try: () => readCappedText(body, Math.min(MANIFEST_MAX_BYTES, limit)),
      });

      cacheManifest({
        cache,
        contentType,
        now,
        range,
        text,
        videoUrl,
      });

      return new Response(absolutizeManifest(text, videoUrl, ext), {
        headers: base,
      });
    }

    const headers = length ? { ...base, "Content-Length": length } : base;

    // seeking works when the client knows ranges are served
    return new Response(boundedBody(body, limit, dropUpstream), {
      headers: { ...headers, "Accept-Ranges": "bytes" },
    });
  });
