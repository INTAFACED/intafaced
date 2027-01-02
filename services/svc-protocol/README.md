# svc-protocol

Self-custody ERC-4337 smart accounts. Non-custodial structurally: no key, no ledger transaction, no function that moves a user's funds. `pnpm scan:custody` asserts it.

Invariants that must not change:

- `SmartAccount` has one unrestricted signer, `owner`. No admin, operator, pause or guardian. The account is an EIP-1167 clone with its implementation hard-coded; it cannot be upgraded.
- A session key is refused transfer and allowance selectors and the account itself as a target, at grant time (`SessionKeyLib.assertGrantable`, and `createSessionSpec` in TypeScript). `validUntil` is mandatory, at most 30 days. ERC-1271 answers for the owner only, for a signature that names this account and this chain (`messageHash`). What a session's operations may cost in fees counts toward its `spendLimitWei`, unless a paymaster pays.
- No signing key in the service: `src/env.ts` declares none and `src/chain/client.ts` makes only a `PublicClient`.
- There is no `protocol:write` scope in `packages/auth`, like `ledger:write`. Only a signature from the user's own key authorises anything here.
- `src/index.ts` refuses to start unless `checkAccess` for this module is `allowed.permissionless`.

## API

Internal tRPC (`createProtocolRouter`). Nearly everything is `publicJurisdictionProcedure('protocol', 'protocol')`: no login, no KYC tier. Read the guards in the router.

- `venueWallet`: ownership is proved by a signed EIP-4361 message from `src/address-book/session.ts`.
- The safety tag `before-purge-2026-12-25` preserves the retired contracts for lending, token launch, trust, standalone passkey ownership and the test bridge, along with earlier removals (card, merchant, RWA, vaults, NFT, attestations, privacy, recovery and address-book CRUD) (project-state decision PR #5314). Identity passkeys, embedded wallets and post-quantum accounts remain in use.
- `deployments/networks.json` is the owner-published registry that says whether the configured chain is a mainnet (`chainIsMainnet`); a registry naming `mainnet` or `intachain` refuses to load (`protocol.network_kind_forbidden`). `deployments/router-versions.json` carries the owner-set `sunsetAt`.
- `GET /health` is liveness only (chain `unprobed`); `GET /ready` is 503 when the chain is unreachable.

## Events

Publishes observations of chain state only: `intafaced.protocol.account.created`, `intafaced.protocol.session_key.created`, `intafaced.protocol.session_key.cancelled`. Payloads carry no balance, key or amount. Idempotency keys are business keys (`protocol.account:<chain>:<address>`, `protocol.session:<account>:<specHash>`). Consumes nothing.

`src/events.ts` watches the chain itself.

## Ledger

Posts no ledger transactions and holds no user value. `@intafaced/ledger-client` must not appear in `package.json` or imports (checked by `tooling/ci/custody-scan.mjs` and `src/sovereignty.test.ts`, with no `PRIVATE_KEY` env, no `createWalletClient`/`privateKeyToAccount`, no selfdestruct or upgrade path in any `.sol`). No money crosses between a chain and the ledger today (`docs/adr/2026-09-03-protocol-rails-until-intachain.md`), and this service must never become the way it does.

## Contracts

`pnpm --filter @intafaced/svc-protocol contracts:build` compiles with pinned solc 0.8.28 into `contracts/out/`, committed with a `sourceHash` that `chain/artifacts.test.ts` re-derives. The hand-written `abi.ts` must agree with the compiled ABI: a wrong output type does not throw, viem decodes it to a different value.

Nothing in `contracts/` is audited. Do not deploy to a chain holding real value before `socket.contract-toolchain` (external audit) and `socket.contract-audit` close; choosing a production chain is undecided. Depositing the `ScopedPaymaster` float is the owner's to do.

### The protected account

`contracts/keeper/AccountKeeper.sol` keeps money that a stolen everyday key can't empty, that friends can get back for its owner, and that has an heir. It isn't audited, so it is switched off: `PROTOCOL_ACCOUNT_KEEPERS` is blank and takes test networks only. A test stack puts one on its own chain, where `PROTOCOL_ACCOUNT_KEEPER_PRACTICE=on` also gives everybody's own wallet the coins for the fee, and on a press of theirs dollars to protect (`src/keeper/practice.ts`). On the beta it waits (`PARTS` in `tooling/beta/beta-rooms-list.mjs`). `protectedAccount.where` names it to the app once the code there, and the Safe under it, is the code we know (`src/keeper/where.ts`).

- The money lies in a Safe 1.4.1 of the person's own, unchanged and as Safe deployed it. The keeper is its only owner. The keeper has no admin, no upgrade and no address of ours, and it never may: the platform is nobody's guardian or heir (`docs/adr/2026-08-08-inheritance-never-platform-guardian.md`).
- Money leaves only as a `transfer` to an address. A free contract call, an approval or a signature by the account would each be a way around the limits, so none is offered. Don't add one: a new way out needs a limit that holds for it.
- What gives more away waits `slowWait` (a week), what gives less counts at once. A slow call is made twice: the first asks, the same one again does it.
- One guardian can agree to one thing that waits (`agree`), and it waits `agreedWait` (a day) from when it was asked. The same holds for a payment above the limits, higher limits and caps, guardians, the heir, a new main key and `leave`, so none of them is a way around another. Who agrees calls it from their own wallet or signs every detail (EIP-712). It can't be given before the asking, it is good for this one request, and a stop or a claim voids it. The heir never agrees, as a guardian neither, and nor do the keys of the account.
- `agreedWait` is shorter than `slowWait` and than `recoveryWait`. The owner stops a claim at once, and the peace after it is long enough to ask for other guardians and wait for them (`appealWait + slowWait + OPEN <= PEACE`). `AccountKeeperAgreed.t.sol` plays both, and holds the table of what can be gone after 30 hours, 3, 6 and 8 days.
- When the guardians claim an account for a new key, it is open whose it is: until that is settled nothing leaves, by any key, and nothing is set (`Disputed`). Each step ends by itself in a known time, whoever sleeps:
  - Enough guardians (`threshold`): the new key has it after `recoveryWait`. The main key alone can stop that, and those guardians can't claim it again for weeks, in which the owner can name others.
  - As many as the person chose at set-up (`overrule`, more than the threshold, and so many that the rest are fewer than the threshold: 4 of 5 with 2 or 3, 4 of 6 only with 3): the new key has it after `overruleWait`. They may do that at any time, also in place of a claim that runs. The main key stops it only together with so many guardians that the rest are too few (`all − overrule + 1`), so only one side can have enough, and where so many are honest the others can't even claim it first. Zero: the main key always has the last word, also in the hands of somebody who stole it, and nobody gets out when it was copied.
  - After a stop the account stays as it is for `appealWait`, in which as many as overrule the key can still claim it.
  - Nothing a guardian says is kept. A signature counts in the call that hands it in, for one kind of claim, for one number (`claims`) and for seven days at most, also a word for the owner. One that doesn't count spoils nothing for the others. The number goes up with every claim, every new owner and new guardians.
  - Who has the account in the end, for each case, is the table at the top of `test/forge/AccountKeeperDispute.t.sol`. `AccountKeeperEveryMove.t.sol` proves it by playing every order of moves on the contract itself.
- The heir waits for a silence of both keys: whatever the owner or the everyday key does says that the owner is there (`alive` says nothing else). The everyday key says so for `keyWait` (a year) after the main key was last used; then it goes on paying and says nothing, so something that pays every month by itself keeps no heir out for good. Any use of the main key begins the year anew. An allowance never says it. In an account from before this rule the year begins with the next use of either key.
- Whoever takes an account over, for the guardians or as the heir, begins anew in the same step (`take`): limits, caps, guardians, heir and everyday key from before count no more. A person who only changes to another key of their own keeps them (`accept`).
- All that was asked for is void after a claim, a stop and a new owner. A raise is also void once a limit of that token was lowered. A payee's own cap is never above the limit for every payee, unless somebody waited for that.
- `leave` hands the whole Safe over at the same address, so a person, or a later version, is never locked in.
- Whoever makes an account gives a number of their own, and each number makes one. When somebody else made the Safe at that address first, another number does it.
- A test deployment may use short waits. They are fixed when the contract is made and anybody can read them.

Warnings (`src/keeper/warnings.ts`): a person follows their own account, or one they guard or inherit, with `protectedAccount.follow`. Every 20 seconds the service reads the contract's events and says what is under way: a payment above the limits, the end of the protection, another change, a new everyday key, a named or a new main key, guardians the main key alone can't stop, guardians who were stopped, the heir. A long silence is told at 50, 75 and 90 percent. Each word goes to svc-notify once (`protocolProtectedAccountWarned`) and can't be muted. Following gives no right over the account, and switching it off is itself told. An account whose main key somebody showed counts as their own place a day after they were told so (`src/keeper/own-account.ts`), and no longer once it is off their list. The chain decides alone; when we are down, only the warnings are late.

Using it (`src/keeper/use.ts`): the main key is made on the person’s own device and never comes here. `look` reads the account in one block, with what waits and what was changed. `check` tries a call and says what it costs. `send` hands on a transaction that was signed elsewhere, and only one to our contract, on that network, without coins, and 60 an hour for one person; `landed` says what became of it. What main keys handed in is kept (`src/keeper/sends.ts`): whatever isn’t final counts, at every number, so the same call never goes out under a second number while the network can still take the first. A stop and a sign of life ask nobody: they take the first number that no block has, with a fee that puts them in the place of what hangs there. While somebody has frozen their account (`src/keeper/while-frozen.ts`), `check` says so and `send` hands in nothing that takes money out or loosens the account; svc-identity is asked right before each one, and without a clear answer it stays here too. Stopping, switching the everyday wallet off, lower limits, what friends signed and what an heir does go on. A wallet that signs by itself asks before everything it signs, wherever it goes (`src/embedded-wallet/signing-door.ts`, `while-paused.ts`), and takes a ticket of the sign-in for each: for that one act, once, and dead with the sign-in (`embeddedWallet.ticket`). The contract knows nothing of that freeze. `vouch` keeps a guardian’s signature after checking it against the contract, and `vouched` gives back those that count now. A guardian signs for a claim that the main key can stop, or for one that it can't (`overrules`). With the owner of now as the new key they sign that they stand with them, against the claim that runs.

`test/forge/AccountKeeper*.t.sol` attack it in every role against Safe's own published code (`contracts/keeper/safe-1.4.1.json`), and `src/keeper/keeper.onchain.test.ts` does the lost-key story on a chain with real keys. `contracts/keeper/openzeppelin/` is OpenZeppelin 5.0.2, unchanged (MIT).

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

`PROTOCOL_AMM_FACTORY_ADDRESS` defaults to zero, so every AMM chain read refuses until an operator deploys and configures a factory. The platform never holds LP keys and never signs an approval.
