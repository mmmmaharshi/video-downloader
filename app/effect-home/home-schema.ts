// Module: EffectHomeSchema — the home view's Schemas for the Effect UI port.
// Model holds the resolve lifecycle as a fetch field mirroring FetchMachine:
// Idle, Loading and Ready hold only the url, Failed only the message.

import { UiSchema } from "@effect/ui";
import { Schema } from "effect";

import { resolvedAssetSchema } from "../lib/resolve-query";

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeProps = Schema.Struct({});

export type HomeProps = typeof HomeProps.Type;

// The resolve lifecycle as plain data, mirroring FetchMachine: Idle,
// Loading and Ready hold only the url, Failed only the message.
// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeFetch = UiSchema.TaggedEnum({
  Idle: {},
  Loading: { url: Schema.String },
  Ready: { url: Schema.String },
  Failed: { message: Schema.String },
});

export type HomeFetch = typeof HomeFetch.Type;

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeModel = Schema.Struct({
  assets: Schema.Array(resolvedAssetSchema),
  error: Schema.String,
  fetch: HomeFetch,
  url: Schema.String,
});

export type HomeModel = typeof HomeModel.Type;

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeMessage = UiSchema.TaggedEnum({
  ChangedUrl: { value: Schema.String },
  LoadedResolution: {},
  SubmittedForm: {},
});

export type HomeMessage = typeof HomeMessage.Type;

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeEvents = UiSchema.TaggedEnum({});

export type HomeEvents = typeof HomeEvents.Type;
