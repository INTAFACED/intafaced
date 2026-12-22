# ADR: Predict resolution stack

**Status:** Accepted as spec (2026-09-18). **Decision owner:** Nitro. Nitro unparked INTACHAIN P1 and allowed Predict to start (2026-10-13).

A Predict market is outcome shares on the INTACORE clob, never a fiat ledger book, and is not listable until its resolution source is named, frozen and enforceable. Bond, slash and window magnitudes are owner-only (D-S-14); blank means refuse, never default.

- Lifecycle: create -> list -> trade -> report -> challenge window -> dispute (IFC bond) -> final -> settle; trading halts at report.
- List needs a frozen outcome set (and scalar bounds), a named designated reporter (fallback frozen too) or oracle adapter, and an owner-published challenge window. "The house decides" is not a source. Unset window, bond or slash split refuses create, list and dispute; blank bond never skips to final. Adapters with no live measurements do not resolve.
- No outcome is added after list; a disputer cannot invent one. A losing reporter is slashed, split owner-published.
- Settlement is chain-final and never posts the fiat ledger; resolution is hidden before final and the book is never the oracle.
- No returns-ranked leaderboard, no fiat/Predict book blending, no `audited: true`. Zero KYC on chain; geo-gate the hosted front-end only (`JURISDICTION_MATRIX`).
- No `svc-predict` before the INTACORE clob. Blank-param tests are unset-refuse tests. Code is done only with a resolution-dispute game-theory test suite (doctrine section 38).

Owner decides: every window, bond, slash split, creation and resolution fee; who may be a verified creator and whether the house is ever reporter; JURISDICTION_MATRIX content.
