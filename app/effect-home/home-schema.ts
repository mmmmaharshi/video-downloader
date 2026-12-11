// Module: EffectHomeSchema — the home view's Schemas for the Effect UI port.
// Model holds the resolve lifecycle as a fetch field mirroring FetchMachine:
// Idle, Loading and Ready hold only the url, Failed only the message.

import { UiSchema } from "@effect/ui";
import { Schema } from "effect";

import { resolvedAssetSchema } from "../lib/resolve-query";

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeProps = Schema.Struct({});

export type HomeProps = typeof HomeProps.Type;

// One conversion per asset url: Converting while the gif encodes, Ready with
// the data url the preview and the download link read.
// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const GifConversion = UiSchema.TaggedEnum({
  Converting: {},
  Failure: { message: Schema.String },
  Ready: { url: Schema.String },
});

export type GifConversion = typeof GifConversion.Type;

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
  conversions: Schema.Record(Schema.String, GifConversion),
  error: Schema.String,
  fetch: HomeFetch,
  notice: Schema.String,
  url: Schema.String,
});

export type HomeModel = typeof HomeModel.Type;

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeMessage = UiSchema.TaggedEnum({
  ChangedUrl: { value: Schema.String },
  ClickedConvertGif: { videoUrl: Schema.String },
  FailedConvertGif: { message: Schema.String, videoUrl: Schema.String },
  LoadedResolution: {},
  SubmittedForm: {},
  SucceededConvertGif: { gifUrl: Schema.String, videoUrl: Schema.String },
});

export type HomeMessage = typeof HomeMessage.Type;

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeEvents = UiSchema.TaggedEnum({});

export type HomeEvents = typeof HomeEvents.Type;
