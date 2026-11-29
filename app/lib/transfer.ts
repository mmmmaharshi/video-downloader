// Module: Transfer — deep module per CONTEXT.md
// Interface: proxy(videoUrl, stem, deps?) → Response
// Owns streaming + download naming. The caller proves the url came from the
// resolver (a signed href); the url itself is re-checked against the private
// network here, because the resolver can hand us an address it read out of a page.
// The flow runs as an Effect program (FetchDeps Layer) and is bridged back to
// promises here, so the route keeps its thrown-Response contract (ADR-0001).

import { Effect } from "effect";

import { fetchDepsLayer } from "./fetch-deps";
import type { HostLookup } from "./public-host";
import { toThrownResponse, transferProgram } from "./transfer-effect";
import type { TransferCache } from "./transfer-effect";

export interface TransferDeps {
  fetch?: typeof fetch | undefined;
  lookup?: HostLookup | undefined;
  maxMs?: number | undefined;
  /** the client's byte-range request, forwarded so video seeking works */
  range?: string | null | undefined;
  /** lower cap for tests; one download's worth by default */
  maxBytes?: number | undefined;
  cache?: TransferCache | undefined;
  cacheTtlSec?: number | undefined;
  now?: number | undefined;
  /** the client's disconnect signal, aborting the upstream with it */
  signal?: AbortSignal | null | undefined;
}

export const proxy = (
  videoUrl: string,
  stem: string,
  deps: TransferDeps = {}
): Promise<Response> => {
  const layer = fetchDepsLayer(deps.fetch, deps.lookup);

  return Effect.runPromise(
    Effect.mapError(
      Effect.provide(
        transferProgram({
          cache: deps.cache,
          cacheTtlSec: deps.cacheTtlSec,
          maxBytes: deps.maxBytes,
          maxMs: deps.maxMs,
          now: deps.now,
          range: deps.range,
          signal: deps.signal,
          stem,
          videoUrl,
        }),
        layer
      ),
      toThrownResponse
    )
  );
};
