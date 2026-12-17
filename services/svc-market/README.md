# svc-market

Vendor lifecycle for `market.vendors` (§8.7) plus listings and one-time purchase for `market.commerce`.

## API

- `profile` and `listed` carry no scope: the shopfront must resolve for ANONYMOUS. Operator procedures carry no module guard; a desk operator's authority is `market:ops`. `claimSlot` and `releaseSlot` take no `vendorId`.
- No vetting criterion here: it belongs to the owner. `vet` records an operator's decision and reason and refuses without `market:ops` (`market.vet_operator_required`).
- Ranking, quality scoring and featured placement are reserved to the owner (`docs/DIRECTION-2026-07-31.md` §8); public lists are in registration order.
- No stake numbers here: slot capacity is read from svc-token's `GET /internal/stake/:userId`, never stored. The stake read fails closed (`market.stake_unavailable`), is thrown, never returned as an eligibility verdict, and runs before the slot lock so svc-token latency never holds the vendor row; only occupancy is counted under the lock.
- No suspension policy or transition map; leaving `approved` releases the vendor's slots in the same transaction.
- A vendor is listed if approved, holding an open slot, and the tier covers one, computed on every read; over-held vendors keep their oldest slots live, the rest refuse purchase (`market.listing_over_capacity`). Unstaking releases nothing (no bus subject exists); `usableSlots` clamps held slots to current capacity on read, and no `is_listed` column may exist. Create listing gates on approved plus `claimSlot({ ref: listingId })`, not `listingEligibility`, which would refuse every first listing.
- `profile` answers one NOT_FOUND for every reason; its outage case throws (500), not a cacheable 404.
- `src/vendor-slots.test.ts` needs Postgres; a run without it has not proved no overselling.
- `market.vendor_status_events` is append-only by trigger.

## Events

None published, none consumed.

## Ledger

Only the commerce half posts, via `marketPurchase`, `marketPurchaseHold`, `marketPurchaseRefund` and `marketPurchaseRelease` on svc-ledger's `postRecipe` door.

- `MARKET_HOUSE_COMMISSION_BPS` is owner-gated with no default; the owner sets it on the host. Unset refuses `market.commission_not_configured` and the public catalogue returns [].
- A pending purchase settles from its claim snapshot, not a later listing or env rate.
- Signal providers are vetted against the owner's `MARKET_SIGNAL_PROVIDER_MIN_TIER` and `MARKET_SIGNAL_PROVIDER_MIN_FILLS`; blank refuses `market.provider_criteria_not_set`.
- `cancelSubscription` does not reverse the ledger; automatic recurring subscribe is not built.

Flags `market.listings` and `market.vendorApplications` are `NOT_ENFORCED`: the live control is the edge kill-switch. Service keys: `crates/svc-ledger/CALLER-BINDING.md`.
