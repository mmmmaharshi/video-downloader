// Module: EffectHomeQueries — the home view's resolve query. The Query
// cache owns freshness now (staleTime FRESH_MS), so the component holds no
// copy of the answer and reads no clock.
import { Query } from "@effect/ui";
import { Effect, Schema } from "effect";

import { FRESH_MS } from "../lib/freshness";
import { resolvedAssetSchema, resolveResultSchema } from "../lib/resolve-query";
import { API_RESOLVE } from "../lib/routes";

const NETWORK_ERROR = "Network error. Check your connection and try again.";

export class SearchResolve extends Query.Service<SearchResolve>()(
  "home/SearchResolve",
  {
    args: { url: Schema.String },
    success: Schema.Struct({
      assets: Schema.Array(resolvedAssetSchema),
      url: Schema.String,
    }),
    error: Schema.String,
    staleTime: FRESH_MS,
  }
) {
  static readonly layer = this.toLayer(({ url }) =>
    Effect.gen(function* fetchResolve() {
      const form = new FormData();

      form.set("url", url);

      const response = yield* Effect.tryPromise({
        catch: () => NETWORK_ERROR,
        try: () => fetch(API_RESOLVE, { body: form, method: "POST" }),
      });

      const json: unknown = yield* Effect.tryPromise({
        catch: () => NETWORK_ERROR,
        try: () => response.json(),
      });

      const decoded = yield* Schema.decodeUnknownEffect(resolveResultSchema)(
        json
      ).pipe(Effect.mapError(() => "Bad response. Try again."));

      if ("error" in decoded) {
        return yield* Effect.fail(decoded.error);
      }

      return { assets: decoded.assets, url };
    })
  );
}
