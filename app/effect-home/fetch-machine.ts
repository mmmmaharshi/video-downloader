// Module: FetchMachine — the resolve lifecycle as an effect-machine.
// Idle/Loading/Ready/Failed are states, not boolean flags, so the home
// Model cannot hold loading with both data and an error at once. Event
// verbs match HomeMessage so the machine and the component share one
// vocabulary: the machine is the executable spec of the fetch field.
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
  SubmittedForm: { url: Schema.String },
  SucceededResolve: { url: Schema.String },
  FailedResolve: { message: Schema.String },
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
        SubmittedForm: {
          target: "Loading",
          data: ({ event }) => ({ url: event.url }),
        },
      },
    },
    Loading: {
      on: {
        SucceededResolve: {
          target: "Ready",
          data: ({ event }) => ({ url: event.url }),
        },
        FailedResolve: {
          target: "Failed",
          data: ({ event }) => ({ message: event.message }),
        },
      },
    },
    Ready: {
      on: {
        SubmittedForm: {
          target: "Loading",
          data: ({ event }) => ({ url: event.url }),
        },
      },
    },
    Failed: {
      on: {
        SubmittedForm: {
          target: "Loading",
          data: ({ event }) => ({ url: event.url }),
        },
      },
    },
  },
});
