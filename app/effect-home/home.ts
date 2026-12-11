// Module: EffectHome — the home view as an Effect UI component.
// The Model holds the resolve lifecycle as a fetch field mirroring
// FetchMachine; downloads are plain links, and GIF conversion is the one
// Command the view issues.
import { Component } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Option } from "effect";

import { containerOf, isManifestContainer } from "../lib/container";
import { EMPTY_LINK } from "../lib/messages";
import { ConvertGif } from "./commands";
import {
  GifConversion,
  HomeEvents,
  HomeFetch,
  HomeMessage,
  HomeModel,
  HomeProps,
} from "./home-schema";
import { SearchResolve } from "./queries";

type Asset = HomeModel["assets"][number];

const HomeDef = Html.component({
  events: HomeEvents,
  message: HomeMessage,
  model: HomeModel,
  name: "Home",
  props: HomeProps,
  queries: {
    resolution: {
      query: SearchResolve,
      // The fetch is the switch: Loading enables the query, anything else
      // disables it, so the cache owns the answer and its freshness.
      args: ($) =>
        $.model.fetch._tag === "Loading"
          ? { url: $.model.fetch.url }
          : undefined,
      onChange: () => HomeMessage.LoadedResolution(),
    },
  },
});

// One place answers a resolved list, whether it came from the network or
// the cache, and shows the assets.
const applyResolved = (assets: readonly Asset[], url: string) => ({
  assets: [...assets],
  error: "",
  fetch: HomeFetch.Ready({ url }),
  notice: "",
});

const withConversion = (
  conversions: HomeModel["conversions"],
  videoUrl: string,
  state: GifConversion
): HomeModel["conversions"] => ({
  ...conversions,
  [videoUrl]: state,
});

const statusText = (model: HomeModel): string => {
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

const CONTROL_CLASS =
  "border border-white/15 px-3 py-1 text-sm text-white/85 disabled:opacity-50";

const LINK_CLASS =
  "text-left text-sm text-white/85 underline decoration-white/30 underline-offset-4";

const MUTED_CLASS = "text-left text-sm text-white/55";

const gifFilename = (asset: Asset): string =>
  `${asset.platform}-${asset.shortcode}.gif`;

// The browser owns the copy: it puts the image on the clipboard, and the chat
// app turns the paste into a sticker. Nothing here suppresses the native menu.
const GIF_COPY_STEPS = [
  "Press and hold the GIF, then tap Copy. On a computer, right-click it and choose Copy image.",
  "Paste it into a chat.",
  "Send it, then tap it in the chat to save it as a sticker.",
] as const;

const homeView = HomeDef.view((h, model) => {
  const loading = model.fetch._tag === "Loading";

  const gifCopyHint = () =>
    h.ol
      .class("ml-4 list-decimal space-y-1 text-left text-xs text-white/45")
      .children(GIF_COPY_STEPS.map((step) => h.li.children(step)));

  const previewView = (asset: Asset) => {
    if (asset.gif === "file") {
      return [
        h.img
          .attr("src", asset.videoUrl)
          .attr("alt", "GIF preview")
          .class(MEDIA_CLASS),
        gifCopyHint(),
      ];
    }

    if (asset.gif === "video") {
      const conversion = model.conversions[asset.videoUrl];

      if (conversion?._tag === "Ready") {
        return [
          h.img
            .attr("src", conversion.url)
            .attr("alt", "GIF preview")
            .class(MEDIA_CLASS),
          gifCopyHint(),
        ];
      }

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
        .class(MUTED_CLASS)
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
    const suffix = asset.label === undefined ? "" : ` ${asset.label}`;

    return h.a
      .attr("href", asset.downloadHref)
      .class(LINK_CLASS)
      .children(`Download${suffix}`);
  };

  const gifDownloadControl = (asset: Asset) => {
    const conversion = model.conversions[asset.videoUrl];

    if (conversion?._tag !== "Ready") {
      return null;
    }

    return h.a
      .attr("href", conversion.url)
      .attr("download", gifFilename(asset))
      .class(LINK_CLASS)
      .children("Download GIF");
  };

  const convertControl = (asset: Asset) => {
    if (asset.gif !== "video") {
      return null;
    }

    const conversion = model.conversions[asset.videoUrl];

    if (conversion?._tag === "Ready") {
      return null;
    }

    if (conversion?._tag === "Converting") {
      return h.button
        .attr("type", "button")
        .disabled(true)
        .class(CONTROL_CLASS)
        .children("Making GIF…");
    }

    return h.button
      .attr("type", "button")
      .on("click", HomeMessage.ClickedConvertGif({ videoUrl: asset.videoUrl }))
      .class(CONTROL_CLASS)
      .children("Make GIF");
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
          .class("flex flex-row flex-wrap items-center gap-3")
          .children(
            downloadControl(asset),
            gifDownloadControl(asset),
            convertControl(asset)
          )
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
          .class(MUTED_CLASS)
          .children(statusText(model)),
        model.fetch._tag === "Ready" &&
          h.ul
            .class("flex list-none flex-col gap-5 p-0")
            .children(model.assets.map((asset) => assetView(asset))),
        model.notice !== "" &&
          h.p.attr("role", "alert").class(MUTED_CLASS).children(model.notice)
      )
  );
});

const HomeNoDeps = HomeDef.make({
  init: () => ({
    assets: [],
    conversions: {},
    error: "",
    fetch: HomeFetch.Idle(),
    notice: "",
    url: "",
  }),
  update: {
    ChangedUrl: ($, { value }) => $.evolve({ notice: "", url: value }),
    ClickedConvertGif: ($, { videoUrl }) => {
      const asset = $.model.assets.find((entry) => entry.videoUrl === videoUrl);
      const conversion = $.model.conversions[videoUrl];

      if (asset === undefined || conversion?._tag === "Converting") {
        return $.model;
      }

      return $.evolve({
        conversions: withConversion(
          $.model.conversions,
          videoUrl,
          GifConversion.Converting()
        ),
        notice: "",
      }).run(ConvertGif.make({ downloadHref: asset.downloadHref, videoUrl }));
    },
    FailedConvertGif: ($, { message, videoUrl }) =>
      $.evolve({
        conversions: withConversion(
          $.model.conversions,
          videoUrl,
          GifConversion.Failure()
        ),
        notice: `Could not make a GIF: ${message}`,
      }),
    LoadedResolution: ($) => {
      const { resolution } = $.queries;

      if (resolution._tag === "Success") {
        const url =
          $.model.fetch._tag === "Loading"
            ? $.model.fetch.url
            : $.model.url.trim();

        return $.evolve(applyResolved(resolution.value, url));
      }

      if (resolution._tag === "Failure") {
        const error = Option.getOrElse(
          Cause.findErrorOption(resolution.cause),
          () => "Could not fetch this link."
        );

        return $.evolve({
          assets: [],
          error,
          fetch: HomeFetch.Failed({ message: error }),
        });
      }

      return $.model;
    },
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

      // Loading enables the resolve query; the cache answers fresh entries
      // itself and refetches stale ones, so update issues no Command.
      return $.evolve({
        error: "",
        fetch: HomeFetch.Loading({ url }),
        notice: "",
      });
    },
    SucceededConvertGif: ($, { gifUrl, videoUrl }) =>
      $.evolve({
        conversions: withConversion(
          $.model.conversions,
          videoUrl,
          GifConversion.Ready({ url: gifUrl })
        ),
      }),
  },
  view: homeView,
});

export const Home = HomeNoDeps.pipe(
  Component.provide([ConvertGif.layer, SearchResolve.layer])
);
