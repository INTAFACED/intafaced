# ADR: instrument enum authority — a schedule nobody defined must refuse, not throw

Accepted 2026-08-04, owner decision (D-S-05). Code cites this file (`packages/contracts/src/instruments.ts`, `svc-trade` trade-service).

- Each enumerated instrument field has one authority; a value outside it refuses naming the value (and permitted set), never throws, never defaults. A schedule without a `TRADING_SCHEDULES` entry refuses (never assume 24/7), defined in the same change as the enum value. An enum value in one place and absent in another fails the build. The enum is the authority, not a mirror: a hardcoded array "mirroring" another file drifts silently, so derive or be the single source.
- A schedule name without a `TRADING_SCHEDULES` entry refuses, never assuming 24/7. It is a refusal that names the value, never a throw and never a default.
- Forex and commodities do not list in production until fiat settlement rails exist; an unsettleable instrument is absent from every user-facing market list.
- Do not merge `feat/multi-asset-instruments`; close #734 (work is on main; its migration lacks the `display_name` backfill).
- Owner only: listing any forex or commodity instrument; any change to the six-field model.
