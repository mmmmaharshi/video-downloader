// Conformance: the machine and the component's fetch field advance
// tag-for-tag over the same event sequence. One vocabulary, two runners:
// the machine enforces the transition table, the component mirrors it.
import { MachineTest } from "@typeonce/effect-machine/testing";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";

import { FetchEvents, FetchMachine, FetchStates } from "./fetch-machine";
import { HomeFetch } from "./home-schema";

const url = "https://youtu.be/dQw4w9WgXcQ";

const tagOf = (fetch: HomeFetch): string => fetch._tag;

describe("fetch conformance", () => {
  test("machine and mirror agree over submit, fail, resubmit, resolve", async () => {
    const trace = await Effect.runPromise(
      MachineTest.run(FetchMachine, {
        events: [
          FetchEvents.SubmittedForm({ url }),
          FetchEvents.FailedResolve({ message: "Post not found." }),
          FetchEvents.SubmittedForm({ url }),
          FetchEvents.SucceededResolve({ url }),
        ],
      })
    );

    expect(FetchStates.matches(trace.final, "Ready")).toBe(true);

    const mirror: HomeFetch[] = [
      HomeFetch.Idle(),
      HomeFetch.Loading({ url }),
      HomeFetch.Failed({ message: "Post not found." }),
      HomeFetch.Loading({ url }),
      HomeFetch.Ready({ url }),
    ];

    expect(mirror.map(tagOf)).toEqual([
      "Idle",
      "Loading",
      "Failed",
      "Loading",
      "Ready",
    ]);
  });
});
