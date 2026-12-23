# svc-token

Reads what somebody has staked in IFC, and the trading-fee discount that gives; it holds no balance and sets no price. IFC is a ledger asset, not a coin.
Taken out: opening and closing a stake, because it books customer money (project-state decision PR #5488), and minting, buybacks and burns, paying revenue to stakers, governance and token launches until their room is in the app (project-state decision PR #5314). They wait in git at the tag `before-purge-2026-12-22`; their tables and rows stay.

## API

- A person lists their own stakes with `token:read`; `accessOf` gives their tier and discount.
- `feeDiscount.publish` changes the discount ladder: `admin:write`, an approval from a second founder, and the version it replaces.
- `/internal/stake/:userId` tells svc-trade what somebody has staked. A blank ladder answers with no discount.
- The ladder is the owner's value: blank refuses `token.params_unset`, never a default.

## Events

Publishes and consumes nothing.

## Ledger

Reads one balance: the pot of a stake. A row that differs from its pot refuses `token.stake_ledger_mismatch`. It posts nothing.

## Service keys

A key-signed call that fails is never retried against the shared secret (`crates/svc-ledger/CALLER-BINDING.md`).
