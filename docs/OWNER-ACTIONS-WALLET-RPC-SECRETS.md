# OWNER ACTIONS — wallet RPC secrets

> **Not current rules (2026-10-17).** AGENTS.md and the code win.

Companion: [`SECRET-ROTATION-READINESS.md`](SECRET-ROTATION-READINESS.md). An agent must not rotate these, invent replacements, or generate a key to make a service boot. A committed secret is disclosed forever by git history; the only remedy is to make the value useless.

## A1 — ECT withdrawal signing secret (first)

The seed was committed in `01_wallet_rpc/ect` (`coin.withdraw-wallet`; now `${ECT_WITHDRAW_WALLET_SECRET}`) and POSTed in cleartext to `coin.rpc`. Check the balance at `coin.withdraw-address` (non-zero is an incident); sweep it to a new address whose key was generated off this machine; generate the replacement outside the repo; set it in the deployment environment only; decide whether `coin.rpc` stays plain HTTP.

## A2 — second ECT secret, in a deleted `main()`

`EctApi.main()` held a different hard-coded secret and a source account. Rotating A1 does not cover it: recover the account from git history, sweep it, treat the key as burned. There is no variable to set.

## A3 — ACT node RPC credential

`01_wallet_rpc/act/src/test/java/ActClientTest.java` holds a node URL with a weak password, almost certainly upstream's node. Only the owner can say whether the node is ours; if it is, rotate it.

## A4 — do not deploy `01_wallet_rpc` against real value

The [vendored-exchange ADR](adr/2026-07-28-vendored-exchange-integration.md) requires a security review before adoption, and it has not happened. A testnet is no mitigation: ETH withdrawals broadcast through a hardcoded mainnet Etherscan endpoint and sign without a chain id.
