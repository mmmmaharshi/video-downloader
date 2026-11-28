// Module: FetchMachine — the resolve lifecycle as an effect-machine.
// Idle/Loading/Ready/Failed are states, not boolean flags, so the home
// Model cannot hold loading with both data and an error at once.
import { Machine } from "@typeonce/effect-machine";
import { Schema } from "effect";

export const FetchStates = Machine.state({
  states: {
    Idle: {},
    Loading: { fields: { url: Schema.String } },
    Ready: { fields: { url: Schema.String } },
    Failed: { fields: { message: Schema.String } },
  },
});

export const FetchEvents = Machine.events({
  Submitted: { url: Schema.String },
  Resolved: { url: Schema.String },
  Rejected: { message: Schema.String },
});

export const FetchMachine = Machine.make({
  id: "Fetch",
  root: FetchStates,
  events: FetchEvents,
}).handle({
  initial: { target: "Idle" },
  states: {
    Idle: {
      on: {
        Submitted: {
          target: "Loading",
          data: ({ event }) => ({ url: event.url }),
        },
      },
    },
    Loading: {
      on: {
        Resolved: {
          target: "Ready",
          data: ({ event }) => ({ url: event.url }),
        },
        Rejected: {
          target: "Failed",
          data: ({ event }) => ({ message: event.message }),
        },
      },
    },
    Ready: {
      on: {
        Submitted: {
          target: "Loading",
          data: ({ event }) => ({ url: event.url }),
        },
      },
    },
    Failed: {
      on: {
        Submitted: {
          target: "Loading",
          data: ({ event }) => ({ url: event.url }),
        },
      },
    },
  },
});
