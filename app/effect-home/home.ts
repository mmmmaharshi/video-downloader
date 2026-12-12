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

const startConversion = (asset: Asset) => ({
  command: ConvertGif.make({
    downloadHref: asset.downloadHref,
    videoUrl: asset.videoUrl,
  }),
  state: GifConversion.Converting(),
});

const statusText = (model: HomeModel): string => {
  if (model.fetch._tag === "Loading") {
    return "Fetching…";
  }

  if (model.fetch._tag === "Failed") {
    return `Could not fetch — ${model.fetch.message}`;
  }

  if (
    Object.values(model.conversions).some(
      (conversion) => conversion._tag === "Converting"
    )
  ) {
    return "Making GIF…";
  }

  return "Paste a public video link. Fetch it, then download the file.";
};

const MEDIA_CLASS = "img-fluid rounded d-block mx-auto";

const DOWNLOAD_CLASS = "btn btn-light flex-fill";

const SECONDARY_CLASS = "btn btn-outline-secondary flex-fill";

const MUTED_CLASS = "text-body-secondary";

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

  const converting = Object.values(model.conversions).some(
    (conversion) => conversion._tag === "Converting"
  );

  const busy = loading || converting;

  const lockClass = (base: string): string =>
    busy ? `${base} disabled` : base;

  const gifCopyHint = () =>
    h.ol
      .class("small text-body-secondary mt-2 mb-0 ps-3")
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

      return h.p
        .class(`${MUTED_CLASS} mb-0`)
        .children("The GIF could not be made. Try again.");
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
        .class(`${MUTED_CLASS} mb-0`)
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
    const link = h.a
      .attr("href", asset.downloadHref)
      .class(lockClass(DOWNLOAD_CLASS))
      .children("Download video");

    return busy
      ? link.attr("aria-disabled", "true").attr("tabindex", "-1")
      : link;
  };

  const gifDownloadControl = (asset: Asset) => {
    const conversion = model.conversions[asset.videoUrl];

    if (conversion?._tag !== "Ready") {
      return null;
    }

    const link = h.a
      .attr("href", conversion.url)
      .attr("download", gifFilename(asset))
      .class(lockClass(SECONDARY_CLASS))
      .children("Download GIF");

    return busy
      ? link.attr("aria-disabled", "true").attr("tabindex", "-1")
      : link;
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
        .class(SECONDARY_CLASS)
        .children("Making GIF…");
    }

    return h.button
      .attr("type", "button")
      .disabled(busy)
      .on("click", HomeMessage.ClickedConvertGif({ videoUrl: asset.videoUrl }))
      .class(SECONDARY_CLASS)
      .children("Make GIF");
  };

  const assetView = (asset: Asset, index: number) => {
    if (asset.gif === "video") {
      const conversion = model.conversions[asset.videoUrl];

      if (conversion?._tag !== "Ready" && conversion?._tag !== "Failure") {
        return null;
      }
    }

    const heading =
      asset.title ?? (model.assets.length > 1 ? `Video ${index + 1}` : "Video");

    const detail = [asset.platform, asset.label]
      .filter((part) => part !== undefined)
      .join(" · ");

    return h.li.children(
      h.div
        .class("card h-100")
        .children(
          h.div
            .class("card-header")
            .children(
              h.h2.class("h5 fw-medium mb-1").children(heading),
              h.p.class(`small ${MUTED_CLASS} mb-0`).children(detail)
            ),
          h.div.class("card-body").children(previewView(asset)),
          h.div
            .class("card-footer")
            .children(
              h.div
                .class("d-flex gap-2")
                .children(
                  downloadControl(asset),
                  gifDownloadControl(asset),
                  convertControl(asset)
                )
            )
        )
    );
  };

  return h.div.class("min-vh-100").children(
    h.main.class("container px-4 py-5").children(
      h.div.class("row justify-content-center").children(
        h.div.class("col-12 col-lg-8").children(
          h.h1.class("mb-4").children("Video downloader"),
          h.form
            .on("submit", HomeMessage.SubmittedForm())
            .class("row g-2")
            .children(
              h.div.class("col-12").children(
                h.input
                  .attr("type", "text")
                  .attr("name", "url")
                  .attr("autocapitalize", "none")
                  .attr("autocomplete", "off")
                  .attr("placeholder", "Paste any video link")
                  .attr("spellcheck", "false")
                  .attr("aria-label", "Video link")
                  .value(model.url)
                  .on("input", ({ value }) => HomeMessage.ChangedUrl({ value }))
                  .disabled(busy)
                  .class("form-control")
              ),
              h.div
                .class("col-12")
                .children(
                  h.button
                    .attr("type", "submit")
                    .disabled(busy)
                    .class("btn btn-primary w-100")
                    .children("Fetch")
                )
            ),
          h.p
            .attr("role", "status")
            .class(
              model.fetch._tag === "Failed"
                ? "text-danger-emphasis mt-3 mb-4"
                : `${MUTED_CLASS} mt-3 mb-4`
            )
            .children(statusText(model)),
          model.fetch._tag === "Ready" &&
            h.ul
              .class("list-unstyled d-flex flex-column gap-4 mb-0")
              .children(
                model.assets.map((asset, index) => assetView(asset, index))
              ),
          model.notice !== "" &&
            h.div
              .attr("role", "alert")
              .class("alert alert-warning mt-4 mb-0")
              .children(model.notice)
        )
      )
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

      const start = startConversion(asset);

      return $.evolve({
        conversions: withConversion($.model.conversions, videoUrl, start.state),
        notice: "",
      }).run(start.command);
    },
    FailedConvertGif: ($, { message, videoUrl }) => {
      if (!$.model.assets.some((asset) => asset.videoUrl === videoUrl)) {
        return $.model;
      }

      return $.evolve({
        conversions: withConversion(
          $.model.conversions,
          videoUrl,
          GifConversion.Failure()
        ),
        notice: `Could not make a GIF: ${message}`,
      });
    },
    LoadedResolution: ($) => {
      const { resolution } = $.queries;

      if (resolution._tag === "Success") {
        const answer = resolution.value;

        const url =
          $.model.fetch._tag === "Loading"
            ? $.model.fetch.url
            : $.model.url.trim();

        // A result for an older link can land after the user moved on.
        if (answer.url !== url) {
          return $.model;
        }

        const { assets } = answer;
        const urls = new Set(assets.map((asset) => asset.videoUrl));

        const kept = Object.fromEntries(
          Object.entries($.model.conversions).filter(([videoUrl]) =>
            urls.has(videoUrl)
          )
        );

        const starts = assets.flatMap((asset) =>
          asset.gif === "video" && kept[asset.videoUrl] === undefined
            ? [{ asset, ...startConversion(asset) }]
            : []
        );

        const conversions = {
          ...kept,
          ...Object.fromEntries(
            starts.map(({ asset, state }) => [asset.videoUrl, state])
          ),
        };

        const fields = {
          ...applyResolved(assets, url),
          conversions,
        };

        return starts.length === 0
          ? $.evolve(fields)
          : $.evolve(fields).run(...starts.map(({ command }) => command));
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
        conversions: {},
        error: "",
        fetch: HomeFetch.Loading({ url }),
        notice: "",
      });
    },
    SucceededConvertGif: ($, { gifUrl, videoUrl }) => {
      if (!$.model.assets.some((asset) => asset.videoUrl === videoUrl)) {
        return $.model;
      }

      return $.evolve({
        conversions: withConversion(
          $.model.conversions,
          videoUrl,
          GifConversion.Ready({ url: gifUrl })
        ),
      });
    },
  },
  view: homeView,
});

export const Home = HomeNoDeps.pipe(
  Component.provide([ConvertGif.layer, SearchResolve.layer])
);
