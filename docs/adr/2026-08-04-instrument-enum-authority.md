# ADR: instrument enum authority — a schedule nobody defined must refuse, not throw

Accepted 2026-08-04 (owner decision, D-S-05). Code cites this file (`packages/contracts/src/instruments.ts`, `svc-trade` trade-service).

- An instrument declares `asset_class`, quote convention, tick, lot, settlement and trading schedule. Each enumerated field has exactly one authority; a value outside it is a refusal that names the value, never a throw and never a default.
- The `asset_class` values permitted are those defined by the instrument model in `packages/contracts`. An unknown `asset_class` refuses, naming the value and the permitted set.
- A schedule name without a `TRADING_SCHEDULES` entry refuses (never assume 24/7); the definition lands in the same change as the enum value.
- The enum is the authority, not a mirror of one. An enum value present in one place and absent in another fails the build.
- Model every instrument honestly, but list none the platform cannot settle: forex and commodities do not list in production until fiat settlement rails exist. A modelled but unsettleable instrument is absent from every user-facing market list.
- Do not merge `feat/multi-asset-instruments`; close #734. The work is on main, and the branch's migration lacks the `display_name` backfill (fleet-down).

## Owner

- Owner only: listing any forex or commodity instrument (blocked on fiat settlement rails).
- Owner only: any change to the six-field model itself.
