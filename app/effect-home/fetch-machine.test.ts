// Stories for the fetch lifecycle: the resolve request runs Submitted to a
// settled state. Loading holds only the url, so it never carries assets.

import { MachineTest } from "@typeonce/effect-machine/testing";
import { Effect, Option } from "effect";
import { describe, expect, test } from "vitest";

import { FetchEvents, FetchMachine, FetchStates } from "./fetch-machine";

const url = "https://youtu.be/dQw4w9WgXcQ";

const noAssetsWhileLoading = MachineTest.invariants(FetchMachine).state(
  "Loading never holds assets",
  ({ snapshot }) => {
    const loading = FetchStates.get(snapshot, "Loading");

    return Option.isNone(loading) || !("assets" in loading.value);
  }
);

describe("fetch-machine", () => {
  test("check finds no problems", async () => {
    const report = await Effect.runPromise(
      MachineTest.check(FetchMachine, { invariants: [noAssetsWhileLoading] })
    );

    expect(report.ok).toBe(true);
  });

  test("SubmittedForm then SucceededResolve settles Ready", async () => {
    const trace = await Effect.runPromise(
      MachineTest.run(FetchMachine, {
        events: [
          FetchEvents.SubmittedForm({ url }),
          FetchEvents.SucceededResolve({ url }),
        ],
      })
    );

    expect(FetchStates.matches(trace.final, "Ready")).toBe(true);

    const report = await Effect.runPromise(
      MachineTest.checkInvariants(FetchMachine, trace, [noAssetsWhileLoading])
    );

    expect(report.checks).toHaveLength(1);
    expect(report.checks[0]?.status).toBe("passed");
  });

  test("SubmittedForm then FailedResolve settles Failed", async () => {
    const trace = await Effect.runPromise(
      MachineTest.run(FetchMachine, {
        events: [
          FetchEvents.SubmittedForm({ url }),
          FetchEvents.FailedResolve({ message: "Post not found." }),
        ],
      })
    );

    expect(FetchStates.matches(trace.final, "Failed")).toBe(true);

    const report = await Effect.runPromise(
      MachineTest.checkInvariants(FetchMachine, trace, [noAssetsWhileLoading])
    );

    expect(report.checks).toHaveLength(1);
    expect(report.checks[0]?.status).toBe("passed");
  });
});
