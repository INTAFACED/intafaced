# svc-market

Vendor lifecycle for `market.vendors` (§8.7) plus listings and one-time purchase for `market.commerce`.

Doctrine: §0.6 no balances here; §2 no SQL into another service's schema; the stake numbers stay in svc-token; value moves only through `packages/ledger-client`.

## API

tRPC under `/trpc` (edge mounts `/api/market`); routes are in the source. `profile` and `listed` carry no scope and no matrix guard: svc-edge forwards a token-less request as ANONYMOUS and the shopfront must resolve for it. `applyAsVendor` and `mine` carry `{ module: 'market' }`; operator procedures deliberately do not, since a desk operator's authority is `market:ops`, not their KYC tier. `claimSlot` and `releaseSlot` take no `vendorId`: a claim that could name its vendor would let anyone burn somebody else's capacity.

## What this service will not decide

- There is no vetting criterion here: what makes an application good is an open product question that belongs to the owner. `vet` records an operator's decision and reason and applies the state; without `market:ops` it refuses `market.vet_operator_required`.
- Ranking, quality scoring and featured placement are reserved to the owner (`docs/DIRECTION-2026-07-31.md` §8). Public lists are in registration order (`created_at ASC`, tie-broken by id), not ranked.
- There are no stake numbers here. Slot capacity (`AccessTier.vendorSlots`) is read from svc-token's `GET /internal/stake/:userId`, never stored.
- There is no suspension policy and no transition map: any transition between decided states is permitted. Leaving `approved` releases the vendor's slots in the same transaction.

## The founders' listing review

- `submitStrategyListing` writes a listing `in_review`: it holds its slot and is on no public list, since every public read takes `status = 'active'` only. `createListing` and `createStrategyListing` still go live at once and are not reviewed.
- `ops.listingReview.decide` needs a second factor and an identity `market.listing.review` approval from a different operator, bound to the listing, its review round, the decision and the reason. Approve makes the listing `active`; reject makes it `rejected`, keeps the reason for the seller (`myListings.reviewReason`) and releases the slot. One append-only row per decision, keyed `market:review:<listing>:<round>`.
- The criteria are the owner's `MARKET_LISTING_REVIEW_CRITERIA` (items separated by `|`); blank, the queue waits and every decision refuses `market.review_criteria_unset` before an approval is spent. A takedown is `ops.takedownListing`; its reason shows in `ops.listingReview.list`'s audit.

## Slots and listing eligibility

- The stake read fails closed: any failure refuses `market.stake_unavailable`, including on `slots`. It is thrown, never recorded as a finding about the vendor.
- The stake lookup happens before the `FOR UPDATE` lock on the vendor row; occupancy is counted inside it. `src/vendor-slots.test.ts` needs Postgres and skips without it, so a run without Docker has not proved no overselling.
- `ref` makes a claim idempotent; listings set it to the listing id.
- There is no unstake subscriber and no `is_listed` column. A vendor is listed if approved, holding an open slot, and the current tier covers one: computed on every read. `slots` reports `usable = min(held, capacity)`, 0 if not `approved`.
- Over-held vendors keep their oldest open slots (`claimed_at ASC`) live; the rest drop from the catalogue and refuse purchase with `market.listing_over_capacity`.
- `profile` answers one NOT_FOUND for every reason, so nobody can enumerate vendors an operator removed. Its outage case throws (500) instead, because a 404 would be false and cacheable. The directory drops a vendor whose stake read fails.
- `listingEligibility` returns a verdict code, not an exception, except `market.stake_unavailable`. Create listing does not use it (first listing claims the slot); it gates on approved plus `claimSlot({ ref: listingId })`.
- `market.vendor_status_events` is append-only by database trigger; a correction is a new row. Nothing from it reaches a stranger.

## Events

None published, none consumed. Unstake has no bus subject; eligibility re-reads svc-token live.

## Service keys (S2S v3)

With `S2S_AUTH_MODE`, `S2S_SIGNING_KID` and `S2S_SIGNING_KEY` set, calls to svc-ledger are signed with svc-market's own key; `dual` also sends the shared secret. Calls to identity and token still use the shared secret. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.

## Ledger

The vendors half moves no value. The commerce half posts only `marketPurchase`, `marketPurchaseHold`, `marketPurchaseRefund` and `marketPurchaseRelease` through svc-ledger's `postRecipe` door. Market tables hold no balances.

- The house rate `MARKET_HOUSE_COMMISSION_BPS` is owner-gated, with no in-code default; the owner sets it on the host. Unset refuses `market.commission_not_configured` on createListing and fresh purchase, and the public catalogue returns [].
- Commission floors (customer favour); the buyer pays exactly the listed price.
- Purchase idempotency key is `market.purchase:<purchaseId>`. A pending purchase settles from its claim snapshot, not a later listing or env rate; settle updates only while `status = 'pending'`.
- Listing categories are a product enum in `@intafaced/contracts`, not an owner env value.
- Signals: a provider is vetted once against the owner's criteria `MARKET_SIGNAL_PROVIDER_MIN_TIER` and `MARKET_SIGNAL_PROVIDER_MIN_FILLS`; either blank refuses `market.provider_criteria_not_set`.
- `cancelSubscription` stops new access and does not reverse the ledger. Automatic recurring subscribe is not built and refuses.

## Kill-switch

Flags `market.listings` and `market.vendorApplications` are `NOT_ENFORCED`: the live control is the edge kill-switch, since `/api/market` is in `UPSTREAMS` (`services/svc-edge/src/routes.ts`).

Native migration tests require an explicit `TEST_DATABASE_URL` and create their own databases.
