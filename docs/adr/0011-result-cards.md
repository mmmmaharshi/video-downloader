# ADR-0011: Result cards

Status: superseded by ADR-0014.

## Context

ADR-0010 removed the result cards in favour of records separated by space. The request is to put each result back in a card.

## Decision

- One Bootstrap `.card` per result, with `.card-body`.
- Surface `#111` on the `#0a0a0a` canvas, 10% border, 6 px radius, no shadow.
- Cards are 24 px apart, which stays larger than the 16 px gap inside a card.
- The heading, metadata, media, and actions stay in the same order inside the card.

## Consequences

- Each result reads as one bounded object.
- The card is the only raised surface; the canvas and chrome stay neutral.
- A future pass toward dividers has to reopen this decision.
