# ADR: Predict resolution stack

**Status:** Accepted as spec (2026-09-18). **Decision owner:** Nitro. Nitro unparked INTACHAIN P1 and allowed Predict to start (2026-10-13).

A Predict market is outcome shares on the INTACORE clob (price-time, same matching spec), never a fiat ledger book. A market is not listable until its resolution source is named, frozen and enforceable. Bond, slash and window magnitudes are owner-only (D-S-14); no number is seeded in code. Blank means refuse, never default.

## Rules

- Lifecycle: create (source bound) -> list -> trade -> report -> challenge window -> dispute (IFC bond) -> final -> settle. Trading halts at report.
- List is refused without: frozen outcome set (and scalar bounds), named designated reporter or named oracle adapter, and an owner-published challenge window. A fallback reporter is frozen at list too. "The house decides" is not a source; if the house reports, say designated reporter = house key.
- If the challenge window, dispute bond or slash split is unset, refuse create, list and dispute; do not default. An unset window also means the market cannot resolve.
- An oracle adapter with no live measurements is no adapter. Unscored adapters do not resolve.
- No outcome is added after list. A report outside the frozen set or scalar bounds is invalid. A disputer cannot invent an outcome.
- Blank bond refuses the dispute path; it never skips to final. A reporter who loses a dispute is slashed; the split is owner-published, with no default in code.
- Settlement is chain-final on outcome shares. The fiat ledger is never posted. Resolution is not shown in the UI or API before final, and the book is never the oracle.
- No returns-ranked Predict leaderboard. No fiat/Predict book blending; fiat user ids are never market ids. No `audited: true`.
- Zero KYC on chain; geo-gate the hosted front-end only (`JURISDICTION_MATRIX`).
- Do not write `svc-predict` before the INTACORE clob exists. Tests for blank owner params are unset-refuse tests; never fill in a bond "so tests look live".
- Code is done only with a resolution-dispute game-theory test suite (doctrine section 38).

## Owner decides

- Every window length, bond, slash split, creation fee and resolution fee.
- Who may be a verified creator at launch, and whether the house is ever designated reporter.
- JURISDICTION_MATRIX content.
