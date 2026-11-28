// Module: EffectHome — the home view as an Effect UI component.
// Ports app/foldkit-home: the same Model (with a `fetch` field mirroring
// FetchMachine in place of the status string), exhaustive update, view, and
// Commands. Entry wiring comes in a later slice.
import { Component } from "@effect/ui";
import type { UiStruct } from "@effect/ui";
import { Html } from "@effect/ui/html";

import { containerOf, isManifestContainer } from "../lib/container";
import { FRESH_MS } from "../lib/freshness";
import { canCopyGif, hasWorker } from "../lib/gif-convert";
import { EMPTY_LINK } from "../lib/messages";
import { stemOf } from "../lib/stem";
import {
  ConvertGif,
  CopyGif,
  GoDownload,
  ReadClock,
  ResolveUrl,
  SaveGif,
} from "./commands";
import {
  GifConversion,
  HomeEvents,
  HomeFetch,
  HomeMessage,
  HomeModel,
  HomeProps,
} from "./home-schema";

type Asset = HomeModel["assets"][number];

const HomeDef = Html.component({
  events: HomeEvents,
  message: HomeMessage,
  model: HomeModel,
  name: "Home",
  props: HomeProps,
});

// An X gif is an mp4 wearing the flag: only it converts.
const without = (urls: readonly string[], url: string): string[] =>
  urls.filter((entry) => entry !== url);

const withUrl = (urls: readonly string[], url: string): string[] =>
  urls.includes(url) ? [...urls] : [...urls, url];

const conversionOf = (model: HomeModel, videoUrl: string) =>
  model.conversions[videoUrl];

// The saved gif carries the mp4's name, with the gif container.
const gifFilename = (model: HomeModel, videoUrl: string): string => {
  const index = model.assets.findIndex((asset) => asset.videoUrl === videoUrl);

  if (index === -1) {
    return "video.gif";
  }

  return `${stemOf(model.assets, index)}.gif`;
};

// The one rule for "needs a conversion": a video gif, a worker to run it, and
// no stored result yet.
const needsConversion = (
  model: HomeModel,
  asset: Asset,
  conversions: HomeModel["conversions"]
): boolean =>
  asset.gif === "video" &&
  model.capabilities.worker &&
  conversions[asset.videoUrl] === undefined;

// One place answers a resolved list, whether it came from the network or the
// cache: prune conversions the new list dropped, prefetch the gif work the
// kept list still lacks, and show the assets.
const applyResolved = (
  model: HomeModel,
  assets: readonly Asset[],
  url: string
) => {
  const urls = new Set(assets.map((asset) => asset.videoUrl));

  const kept: HomeModel["conversions"] = Object.fromEntries(
    Object.entries(model.conversions).filter(([videoUrl]) => urls.has(videoUrl))
  );

  const converts = assets.flatMap((asset) =>
    needsConversion(model, asset, kept)
      ? [
          ConvertGif.make({
            downloadHref: asset.downloadHref,
            videoUrl: asset.videoUrl,
          }),
        ]
      : []
  );

  const loading = { ...kept };

  for (const asset of assets) {
    if (needsConversion(model, asset, loading)) {
      loading[asset.videoUrl] = GifConversion.Loading();
    }
  }

  const fields = {
    assets: [...assets],
    conversions: loading,
    error: "",
    fetch: HomeFetch.Ready({ url }),
    notice: "",
  } satisfies UiStruct.EvolveFields<HomeModel>;

  return { commands: converts, fields };
};

const statusText = (model: HomeModel): string => {
  if (model.notice !== "") {
    return model.notice;
  }

  if (model.fetch._tag === "Loading") {
    return "Fetching…";
  }

  if (model.fetch._tag === "Failed") {
    return `Could not fetch — ${model.fetch.message}`;
  }

  return "Paste a public video link. Fetch it, then download the file.";
};

// The media never overflows its row: 60vh keeps landscape videos width-bound
// on tall screens while shrinking portrait videos into the visible column.
const MEDIA_CLASS = "block max-h-[60vh] w-full object-contain";

const homeView = HomeDef.view((h, model) => {
  const loading = model.fetch._tag === "Loading";

  const previewView = (asset: Asset) => {
    if (asset.gif === "file") {
      return h.img
        .attr("src", asset.videoUrl)
        .attr("alt", "GIF preview")
        .class(MEDIA_CLASS);
    }

    if (asset.gif === "video") {
      return h.video
        .attr("src", asset.videoUrl)
        .attr("autoplay", "")
        .attr("loop", "")
        .attr("muted", "")
        .attr("playsinline", "")
        .class(MEDIA_CLASS);
    }

    // YouTube mp4s are huge and gated: the thumbnail previews, the file downloads.
    if (asset.platform === "youtube" && asset.thumbnail !== undefined) {
      return h.img
        .attr("src", asset.thumbnail)
        .attr("alt", "Video thumbnail")
        .class(MEDIA_CLASS);
    }

    // The same container rule the download uses, so the preview cannot claim a
    // playlist is playable when the proxy names it a manifest.
    if (isManifestContainer(containerOf(asset.videoUrl))) {
      return h.p
        .class("text-left text-sm text-white/55")
        .children(
          "This post serves a streaming playlist, which the player cannot preview. Download it to get the file."
        );
    }

    const attrs = h.video
      .attr("src", asset.videoUrl)
      .attr("controls", "")
      .class(MEDIA_CLASS);

    return asset.thumbnail === undefined
      ? attrs
      : attrs.attr("poster", asset.thumbnail);
  };

  const downloadControl = (asset: Asset) => {
    if (asset.gif !== "video") {
      const suffix = asset.label === undefined ? "" : ` ${asset.label}`;

      return h.a
        .attr("href", asset.downloadHref)
        .class(
          "text-left text-sm text-white/85 underline decoration-white/30 underline-offset-4"
        )
        .children(`Download${suffix}`);
    }

    const conversion = conversionOf(model, asset.videoUrl);

    const working =
      conversion?._tag === "Loading" ||
      model.pendingDownloads.includes(asset.videoUrl);

    return h.button
      .attr("type", "button")
      .on("click", HomeMessage.ClickedDownloadGif({ videoUrl: asset.videoUrl }))
      .disabled(working)
      .class(
        "bg-white px-4 py-2 text-sm font-medium text-black disabled:opacity-50"
      )
      .children(working ? "Making GIF…" : "Download GIF");
  };

  const copyControl = (asset: Asset) => {
    if (asset.gif === undefined || !model.capabilities.clipboard) {
      return null;
    }

    const copying = model.copying.includes(asset.videoUrl);

    return h.button
      .attr("type", "button")
      .on("click", HomeMessage.ClickedCopyGif({ videoUrl: asset.videoUrl }))
      .disabled(copying)
      .class(
        "border border-white/15 px-4 py-2 text-sm text-white/85 disabled:opacity-50"
      )
      .children(copying ? "Copying…" : "Copy GIF");
  };

  const assetView = (asset: Asset) => {
    const heading = asset.title ?? asset.shortcode;

    const detail = [asset.platform, asset.shortcode, asset.label]
      .filter((part) => part !== undefined)
      .join(" · ");

    return h.li
      .class("flex flex-col gap-3 border-t border-white/10 pt-5")
      .children(
        h.div
          .class("flex flex-col gap-1")
          .children(
            h.p
              .class("text-left text-sm font-medium text-white/85")
              .children(heading),
            h.p.class("text-left text-xs text-white/45").children(detail)
          ),
        previewView(asset),
        h.div
          .class("flex flex-row flex-wrap gap-3")
          .children(downloadControl(asset), copyControl(asset))
      );
  };

  return h.div.class("min-h-dvh bg-[#0b0b0d] text-white/85").children(
    h.main
      .class(
        "mx-auto flex w-full max-w-[720px] flex-1 flex-col gap-8 px-6 py-10 text-left md:px-10 md:py-20"
      )
      .children(
        h.div.class("flex flex-col gap-6").children(
          h.h1
            .class(
              "text-left text-2xl font-medium tracking-tight text-white/90"
            )
            .children("Video downloader"),
          h.form
            .on("submit", HomeMessage.SubmittedForm())
            .class("flex flex-col gap-2 sm:flex-row")
            .children(
              h.input
                .attr("type", "text")
                .attr("name", "url")
                .attr("placeholder", "Paste any video link")
                .attr("aria-label", "Video link")
                .value(model.url)
                .on("input", ({ value }) => HomeMessage.ChangedUrl({ value }))
                .class(
                  "w-full border border-white/15 bg-white/5 px-3 py-2 text-white/85 placeholder:text-white/35 focus:border-white/40 focus:outline-none"
                ),
              h.button
                .attr("type", "submit")
                .disabled(loading)
                .class(
                  "bg-white px-4 py-2 font-medium text-black disabled:opacity-50"
                )
                .children(loading ? "Fetching…" : "Fetch")
            )
        ),
        h.p
          .attr("role", "status")
          .class("text-left text-sm text-white/55")
          .children(statusText(model)),
        model.fetch._tag === "Ready" &&
          h.ul
            .class("flex list-none flex-col gap-5 p-0")
            .children(model.assets.map((asset) => assetView(asset)))
      )
  );
});

const HomeNoDeps = HomeDef.make({
  init: () => ({
    assets: [],
    // Sync DOM reads like the Foldkit init: no Command needed.
    capabilities: { clipboard: canCopyGif(), worker: hasWorker() },
    conversions: {},
    copying: [],
    error: "",
    fetch: HomeFetch.Idle(),
    notice: "",
    pendingCopies: [],
    pendingDownloads: [],
    url: "",
  }),
  update: {
    ChangedUrl: ($, { value }) => $.evolve({ url: value }),
    ClickedCopyGif: ($, { videoUrl }) => {
      const asset = $.model.assets.find((entry) => entry.videoUrl === videoUrl);

      if (!asset || asset.gif === undefined) {
        return $.model;
      }

      if ($.model.copying.includes(videoUrl)) {
        return $.model;
      }

      // a video gif copies its converted bytes: convert first when they are
      // not ready yet, then copy on success
      const conversion = conversionOf($.model, videoUrl);

      if (asset.gif === "video" && conversion?._tag !== "Success") {
        const converting = conversion?._tag === "Loading";

        const fields = {
          conversions: converting
            ? $.model.conversions
            : {
                ...$.model.conversions,
                [videoUrl]: GifConversion.Loading(),
              },
          copying: withUrl($.model.copying, videoUrl),
          pendingCopies: withUrl($.model.pendingCopies, videoUrl),
        } satisfies UiStruct.EvolveFields<HomeModel>;

        return converting
          ? $.evolve(fields)
          : $.evolve(fields).run(
              ConvertGif.make({ downloadHref: asset.downloadHref, videoUrl })
            );
      }

      return $.evolve({
        copying: withUrl($.model.copying, videoUrl),
      }).run(
        CopyGif.make({
          blob: conversion?._tag === "Success" ? conversion.data : undefined,
          downloadHref: asset.downloadHref,
          kind: asset.gif,
          videoUrl,
        })
      );
    },
    ClickedDownloadGif: ($, { videoUrl }) => {
      const asset = $.model.assets.find((entry) => entry.videoUrl === videoUrl);

      if (!asset) {
        return $.model;
      }

      const conversion = conversionOf($.model, videoUrl);

      if (conversion?._tag === "Success") {
        return $.run(
          SaveGif.make({
            blob: conversion.data,
            filename: gifFilename($.model, videoUrl),
            videoUrl,
          })
        );
      }

      if (conversion?._tag === "Loading") {
        return $.evolve({
          pendingDownloads: withUrl($.model.pendingDownloads, videoUrl),
        });
      }

      return $.evolve({
        conversions: {
          ...$.model.conversions,
          [videoUrl]: GifConversion.Loading(),
        },
        pendingDownloads: withUrl($.model.pendingDownloads, videoUrl),
      }).run(ConvertGif.make({ downloadHref: asset.downloadHref, videoUrl }));
    },
    CompletedGoDownload: ($) => $.model,
    CompletedSaveGif: ($) => $.model,
    FailedConvertGif: ($, { videoUrl }) => {
      const asset = $.model.assets.find((entry) => entry.videoUrl === videoUrl);

      if ($.model.pendingDownloads.includes(videoUrl) && asset) {
        return $.evolve({
          conversions: {
            ...$.model.conversions,
            [videoUrl]: GifConversion.Failure({
              error: "Conversion failed, getting the original instead.",
            }),
          },
          // a copy queued behind the same conversion must not stay "Copying…"
          copying: without($.model.copying, videoUrl),
          notice: "Conversion failed, getting the original instead.",
          pendingCopies: without($.model.pendingCopies, videoUrl),
          pendingDownloads: without($.model.pendingDownloads, videoUrl),
        }).run(GoDownload.make({ href: asset.downloadHref, videoUrl }));
      }

      return $.evolve({
        conversions: {
          ...$.model.conversions,
          [videoUrl]: GifConversion.Failure({
            error: "Conversion failed.",
          }),
        },
        // clearing copying too: a failed conversion must not leave the
        // Copy button stuck on "Copying…" forever
        copying: without($.model.copying, videoUrl),
        pendingCopies: without($.model.pendingCopies, videoUrl),
      });
    },
    FailedCopyGif: ($, { videoUrl }) =>
      $.evolve({
        copying: without($.model.copying, videoUrl),
        notice: "Copy failed — download the file instead.",
        pendingCopies: without($.model.pendingCopies, videoUrl),
      }),
    FailedResolve: ($, { error }) =>
      $.evolve({
        assets: [],
        error,
        fetch: HomeFetch.Failed({ message: error }),
        notice: "",
      }),
    SubmittedForm: ($) => {
      const url = $.model.url.trim();

      if (!url) {
        return $.evolve({
          assets: [],
          error: EMPTY_LINK,
          fetch: HomeFetch.Failed({ message: EMPTY_LINK }),
          notice: "",
        });
      }

      // a fresh answer for the same link skips the network; the clock read
      // decides, so update never depends on a clock it cannot observe
      if ($.model.recent?.url === url) {
        return $.evolve({ error: "", notice: "" }).run(ReadClock.make({ url }));
      }

      return $.evolve({
        error: "",
        fetch: HomeFetch.Loading({ url }),
        notice: "",
      }).run(ResolveUrl.make({ url }));
    },
    SucceededClock: ($, { now, url }) => {
      const { recent } = $.model;

      if (recent && recent.url === url && now - recent.at < FRESH_MS) {
        const applied = applyResolved($.model, recent.assets, url);

        return applied.commands.length > 0
          ? $.evolve(applied.fields).run(...applied.commands)
          : $.evolve(applied.fields);
      }

      return $.evolve({ fetch: HomeFetch.Loading({ url }) }).run(
        ResolveUrl.make({ url })
      );
    },
    SucceededConvertGif: ($, { blob, videoUrl }) => {
      const asset = $.model.assets.find((entry) => entry.videoUrl === videoUrl);

      if (!asset) {
        return $.model;
      }

      const fields = {
        conversions: {
          ...$.model.conversions,
          [videoUrl]: GifConversion.Success({ data: blob }),
        },
        pendingCopies: without($.model.pendingCopies, videoUrl),
        pendingDownloads: without($.model.pendingDownloads, videoUrl),
      } satisfies UiStruct.EvolveFields<HomeModel>;

      const commands = [
        ...($.model.pendingDownloads.includes(videoUrl)
          ? [
              SaveGif.make({
                blob,
                filename: gifFilename($.model, videoUrl),
                videoUrl,
              }),
            ]
          : []),
        ...($.model.pendingCopies.includes(videoUrl)
          ? [
              CopyGif.make({
                blob,
                downloadHref: asset.downloadHref,
                kind: asset.gif ?? "video",
                videoUrl,
              }),
            ]
          : []),
      ];

      return commands.length > 0
        ? $.evolve(fields).run(...commands)
        : $.evolve(fields);
    },
    SucceededCopyGif: ($, { mode, videoUrl }) =>
      $.evolve({
        copying: without($.model.copying, videoUrl),
        notice:
          mode === "gif"
            ? "Copied — paste it anywhere to share the GIF."
            : "Copied link — paste it anywhere to share the GIF.",
        pendingCopies: without($.model.pendingCopies, videoUrl),
      }),
    SucceededResolve: ($, { assets, resolvedAt, url }) => {
      const applied = applyResolved($.model, assets, url);

      const fields = {
        ...applied.fields,
        recent: { assets: [...assets], at: resolvedAt, url },
      } satisfies UiStruct.EvolveFields<HomeModel>;

      return applied.commands.length > 0
        ? $.evolve(fields).run(...applied.commands)
        : $.evolve(fields);
    },
  },
  view: homeView,
});

export const Home = HomeNoDeps.pipe(
  Component.provide([
    ResolveUrl.layer,
    ReadClock.layer,
    ConvertGif.layer,
    SaveGif.layer,
    GoDownload.layer,
    CopyGif.layer,
  ])
);
