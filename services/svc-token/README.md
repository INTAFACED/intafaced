# svc-token

Staking IFC, and the trading-fee discount a stake gives; it holds no balance and sets no price. IFC is a ledger asset, not a coin.
Taken out until its room is in the app (project-state decision PR #5314): minting, buybacks and burns, paying revenue to stakers, governance and token launches. They wait in git at the tag `before-purge-2026-12-22`; their tables and rows stay.

## API

- A person stakes, takes back and lists their own stakes with `token:stake` and `token:read`; `accessOf` gives their tier and discount.
- `feeDiscount.publish` changes the discount ladder: `admin:write`, an approval from a second founder, and the version it replaces.
- `/internal/stake/:userId` tells svc-trade, svc-market and svc-academy what somebody has staked. A blank ladder answers with no discount.
- The ladder is the owner's value: blank refuses `token.params_unset`, never a default.

## Events

Publishes `intafaced.token.stake.created`. Consumes nothing.

## Ledger

Recipes `stake` and `unstake`, through svc-ledger's `postRecipe`. `stakes.amount` never changes after insert.

## Ordering decisions that matter

- Stake: claim `pending` before the ledger post; delete the pending row only when the ledger confirms insufficient funds.
- Unstake: claim `unstaking` under row lock, post outside it.

## Service keys

A key-signed call that fails is never retried against the shared secret (`crates/svc-ledger/CALLER-BINDING.md`).
