// Module: EffectHomeSchema — the home view's Schemas for the Effect UI port.
// Model mirrors the Foldkit Model, with a `fetch` field for the resolve
// lifecycle in place of its status string: FetchMachine states as data, so
// the Model cannot hold loading with both data and an error at once.

import { UiSchema } from "@effect/ui";
import { Schema } from "effect";

import { resolvedAssetSchema } from "../lib/resolve-query";

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeProps = Schema.Struct({});

export type HomeProps = typeof HomeProps.Type;

// One conversion per asset url: Loading while the gif encodes, Success
// carries the bytes the download and copy flows read back.
// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const GifConversion = UiSchema.TaggedEnum({
  Loading: {},
  Success: { data: Schema.instanceOf(Blob) },
  Failure: { error: Schema.String },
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
  fetch: HomeFetch,
  capabilities: Schema.Struct({
    clipboard: Schema.Boolean,
    worker: Schema.Boolean,
  }),
  conversions: Schema.Record(Schema.String, GifConversion),
  copying: Schema.Array(Schema.String),
  error: Schema.String,
  notice: Schema.String,
  pendingCopies: Schema.Array(Schema.String),
  pendingDownloads: Schema.Array(Schema.String),
  recent: Schema.optional(
    Schema.Struct({
      assets: Schema.Array(resolvedAssetSchema),
      at: Schema.Number,
      url: Schema.String,
    })
  ),
  url: Schema.String,
});

export type HomeModel = typeof HomeModel.Type;

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeMessage = UiSchema.TaggedEnum({
  ChangedUrl: { value: Schema.String },
  ClickedCopyGif: { videoUrl: Schema.String },
  ClickedDownloadGif: { videoUrl: Schema.String },
  CompletedGoDownload: { videoUrl: Schema.String },
  CompletedSaveGif: { videoUrl: Schema.String },
  FailedConvertGif: { videoUrl: Schema.String },
  FailedCopyGif: { videoUrl: Schema.String },
  FailedResolve: { error: Schema.String },
  SubmittedForm: {},
  SucceededClock: { now: Schema.Number, url: Schema.String },
  SucceededConvertGif: {
    blob: Schema.instanceOf(Blob),
    videoUrl: Schema.String,
  },
  SucceededCopyGif: {
    mode: Schema.Literals(["gif", "link"]),
    videoUrl: Schema.String,
  },
  SucceededResolve: {
    assets: Schema.Array(resolvedAssetSchema),
    resolvedAt: Schema.Number,
    url: Schema.String,
  },
});

export type HomeMessage = typeof HomeMessage.Type;

// eslint-disable-next-line no-redeclare -- Effect UI documents the Schema value and its Type alias under one name
export const HomeEvents = UiSchema.TaggedEnum({});

export type HomeEvents = typeof HomeEvents.Type;
