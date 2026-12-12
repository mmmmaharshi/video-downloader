# ADR-0012: Card actions and the GIF conversion gate

Status: superseded by ADR-0014.

## Context

ADR-0010 made Download a white outline. Later requests filled it, put the actions side by side at full width, and made GIF-like assets convert automatically. The card must not appear until its GIF is ready, and the original clip frame must never show.

## Decision

- Download is a filled `btn-light` action labelled "Download video". GIF actions are outline buttons. Each action carries `flex-fill` so two share the footer.
- A `gif: "video"` asset starts `ConvertGif` when a result arrives. No card renders while it converts; the status line says "Making GIF…". A ready conversion adds the card; a failure adds a retry card with no media.
- A new submit clears `conversions`. A new result keeps only conversions for its own assets. A late command result for an absent asset is dropped.
- The two component variables in `app.css` are the card surface and the button weight.

## Consequences

- The page grows when cards arrive, since no slot is reserved. That is the chosen behaviour.
- Two filled actions exist; only `Fetch` carries the blue accent.
