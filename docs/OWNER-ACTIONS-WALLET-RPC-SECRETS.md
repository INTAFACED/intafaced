# OWNER ACTIONS — wallet RPC secrets

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

Companion: [`SECRET-ROTATION-READINESS.md`](SECRET-ROTATION-READINESS.md). Rotation needs a human with authority over a chain account or a vendor account. An agent must not rotate these, invent replacements, or generate a key to make a service boot. A committed secret is disclosed forever by git history, so the only remedy is to make the value useless.

## A1 — ECT withdrawal signing secret (first)

The seed that signed every ECT withdrawal was committed in `01_wallet_rpc/ect` (`coin.withdraw-wallet`; now `${ECT_WITHDRAW_WALLET_SECRET}`) and POSTed in cleartext over plain HTTP to `coin.rpc`.

1. Check the balance at `coin.withdraw-address` (public, same properties file). Non-zero is an incident.
2. Sweep any balance to a new address whose key was generated off this machine and outside this repository.
3. Generate the replacement secret outside the repo; never paste it in a file, commit, PR or chat.
4. Set `ECT_WITHDRAW_WALLET_SECRET` in the deployment environment only.
5. Decide whether `coin.rpc` stays plain HTTP: terminate TLS in front of the node or keep the path on a private network.

## A2 — second ECT secret, in a deleted `main()`

`EctApi.main()` held a different hard-coded wallet secret and a source account. Rotating A1 does not cover this account: check the source account named in that method (recover it from git history), sweep anything it holds, and treat the key as burned. There is no variable to set; the code path is gone.

## A3 — ACT node RPC credential

`01_wallet_rpc/act/src/test/java/ActClientTest.java` holds a node URL with a weak password inline. It is almost certainly upstream's node. Only the owner can say whether the node is ours; if it is, rotate it.

## A4 — do not deploy `01_wallet_rpc` against real value

The [vendored-exchange ADR](adr/2026-07-28-vendored-exchange-integration.md) makes a security review a precondition of adoption, and that review has not happened. Treat every module in `01_wallet_rpc` as untrusted until it is read. Pointing it at a testnet is no mitigation: the ETH withdrawal paths also broadcast through a hardcoded mainnet Etherscan endpoint and sign without a chain id, so a testnet signature is valid on every EVM chain.
