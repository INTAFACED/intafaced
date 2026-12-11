# svc-protocol

Self-custody ERC-4337 smart accounts (§17.4, §17.5). Non-custodial structurally: no key, no ledger transaction, no function that moves a user's funds. `pnpm scan:custody` and `src/sovereignty.test.ts` assert it (Doctrine §16.10).

Invariants that must not change:

- `SmartAccount` has one unrestricted signer, `owner`. No admin, operator, pause or guardian. The account is an EIP-1167 clone with its implementation hard-coded; it cannot be upgraded.
- A session key is refused transfer and allowance selectors and the account itself as a target, at grant time (`SessionKeyLib.assertGrantable`, and `createSessionSpec` in TypeScript). `validUntil` is mandatory, at most 30 days. ERC-1271 answers for the owner only.
- No signing key in the service: `src/env.ts` declares none and `src/chain/client.ts` makes only a `PublicClient`.
- There is no `protocol:write` scope in `packages/auth`, like `ledger:write`. Only a signature from the user's own key authorises anything here.
- `src/index.ts` refuses to start unless `checkAccess` for this module is `allowed.permissionless` (§22).

## API

Internal tRPC (`createProtocolRouter`). Nearly everything is `publicJurisdictionProcedure('protocol', 'protocol')`: no login, no KYC tier. Read the guards in the router.

- `totalSupply` for a token template is a decimal string of whole tokens, scaled to `bigint` in `src/launch/params.ts` only; never a JS `number`. Decimals 0-18 (`numeric(38,18)`); supply up to 10^20 - 1 is enforced in `params.ts` only, the contract allows full `uint256`.
- Token launch decisions: anyone may deploy and the creator signs and sends; nobody keeps mint authority (no mint, owner, pause or upgrade); the factory is not payable and takes no fee (a fee is a Fiat Plane ledger recipe, §0.6); the template is not audited. A repeated `createToken` reverts `TokenAlreadyDeployed` where `createAccount` returns the existing account, deliberately.
- `walletSession`/`addressBook`: ownership is proved by a signed EIP-4361 message from `src/address-book/session.ts`; every `addressBook.*` call is a mutation so the token never sits in a URL; the owner comes from the session, never from a named address.
- `contract.*`: source on file is the committed builds in `contracts/out/`. `exact` means the runtime matches with immutables masked (`deployedCodeMatches`: Solidity splices immutables into the runtime, so plain equality is false for every correct deployment); `similar` means equal once the CBOR metadata tail is cut; anything else is `unverified`. Not covered: EIP-1967 beacons, Diamond facets, sources compiled outside this repo.
- `networks.list` serves the owner-published registry `deployments/networks.json`; unpublished fields are null, and a registry naming `mainnet` or `intachain` refuses to load (`protocol.network_kind_forbidden`). `deployments/router-versions.json` carries the owner-set `sunsetAt`.
- `GET /health` is liveness only (chain `unprobed`); `GET /ready` is 503 when the chain is unreachable.

## Events

Publishes observations of chain state only: `intafaced.protocol.account.created`, `intafaced.protocol.session_key.created`, `intafaced.protocol.session_key.cancelled`. Payloads carry no balance, key or amount. Idempotency keys are business keys (`protocol.account:<chain>:<address>`, `protocol.session:<account>:<specHash>`). Consumes nothing.

`src/events.ts` watches the chain itself; that belongs in `svc-indexer` and moves there when `indexer.readmodels` lands.

## Ledger

Posts no ledger transactions and holds no user value. `@intafaced/ledger-client` must not appear in `package.json` or imports (checked by `tooling/ci/custody-scan.mjs` and `src/sovereignty.test.ts`, with no `PRIVATE_KEY` env, no `createWalletClient`/`privateKeyToAccount`, no selfdestruct or upgrade path in any `.sol`). `svc-bridge` is the only custodial seam between planes (§17.3); this service must never become it.

## Contracts

`pnpm --filter @intafaced/svc-protocol contracts:build` compiles with pinned solc 0.8.28 into `contracts/out/`, committed with a `sourceHash` that `chain/artifacts.test.ts` re-derives. The hand-written `abi.ts` must agree with the compiled ABI: a wrong output type does not throw, viem decodes it to a different value.

Nothing in `contracts/` is audited. Do not deploy to a chain holding real value before `socket.contract-toolchain` (external audit) and `socket.contract-audit` close; choosing a production chain is undecided. Depositing the `ScopedPaymaster` float is Nitro Class X.

## Kill-switch

`protocol.smartAccounts` in the admin console, or `PROTOCOL_RELAY_ENABLED=false`. It stops only our relaying (`health.relayEnabled`); it never stops a user transacting, and must never freeze funds.

## Running it

```bash
docker compose up -d                                  # includes `evm` (anvil, dev-only)
pnpm --filter @intafaced/svc-protocol db:migrate      # runs as svc_protocol, which owns the schema
pnpm --filter @intafaced/svc-protocol chain:deploy    # factory + implementation on the dev chain
pnpm --filter @intafaced/svc-protocol test
pnpm --filter @intafaced/svc-protocol dev
```

The dev chain is not a decision about what chain ships. Its genesis start makes `chain:deploy` land at the same addresses `docker-compose.apps.yml` names. With it stopped, chain paths refuse `protocol.chain_unreachable` (503). Tests marked "needs a chain" skip without it. It has no EntryPoint and no bundler. A missing bundler degrades convenience, never access: the user submits the operation themselves.

## AMM

`PROTOCOL_AMM_FACTORY_ADDRESS` defaults to zero, so every AMM chain read refuses until an operator deploys and configures a factory. The platform never holds LP keys and never signs an approval. Fee cap is `PROTOCOL_SWAP_MAX_FEE_PER_GAS_WEI`; blank refuses `protocol.swap_fee_cap_unset`.
