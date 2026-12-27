# Local test stack

Open http://localhost:3210 for passkeys (bound to a hostname); http://127.0.0.1:3210 otherwise. Needs PostgreSQL 16 and 14 GB free disk. Ports: `tooling/scripts/local-test-facts.mjs`.

## Commands

- `LOCAL_STACK_S2S=dual` needs a stopped stack; `keypair` is refused because `seed-own-record` signs with the shared secret. With keys on, an operator's KYC review is refused (`auth.kyc_agent_refused`), so most journeys fail at step one.
- `LOCAL_STACK_STATE=<absolute path>` selects another state folder; use it for every later command.
- One stack per checkout. An agent gets a shared slot only (`tooling/scripts/stack-slots.json`), never on a Mac, and only for a change to the app that reaches further than its screens: a service, the database, money, an order or the sign-in (`tooling/scripts/stack-rule.mjs`). For a change that only draws, the start refuses and prints the command that runs its browser walks on GitHub in about 3 minutes. A Claude cloud session has a machine to itself, so there any change may start one.
- INTAFACED holds no customer money, so a TEST person's money is at the TEST partner (`testPartner.fund`), on their TEST venue account or in their TEST wallet. Edge's kill-state file is written once as an explicit all-on list; without it Edge halts every module.
- `/ws` has the owner's limits blank, so streams refuse by `ws.*_unset`.

## Check your own journey

You may run a stack of your own before pushing. A local pass never counts: a step counts when it passes in the Real-app journeys run on `main`. With `--only` the start lists the services left out as DOWN and exits 1.

## Every Customer door is reachable

Not connected on purpose:

| Door               | Not connected          | Why                                                                                                                                                                         |
| ------------------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigator / Agents | Model provider         | `AGENTS_PROVIDER=mock`; metering at labelled TEST rates charges TEST USDT.                                                                                                  |
| P2P                | Offer caps             | Owner-unpublished, unset. `P2P_FEE_BPS=0` is a LOCAL TEST free cut. `LOCAL_TEST_KMS=1` seals instrument details; unset, a sealed row refuses `p2p.instrument_kms_required`. |
| Notifications      | Email, push, SMS       | No gateway; the in-app inbox works.                                                                                                                                         |
| Quant              | Data lake, venue vault | Not connected.                                                                                                                                                              |
| Protocol           | Chain node             | `PROTOCOL_RPC_URL` closed port; reads refuse (`rail.crypto`).                                                                                                               |

Not started: DEX. A start with a new TEST chain empties the Indexer's rows first (a new chain begins at block 0; old rows halt it, `indexer.halted`).

## A fresh stack, or a cloud container (root)

A wiped state folder trades only after these steps, in order (the journeys workflow runs the same):

```sh
pnpm local:stack
node tooling/scripts/local-test-gates.mjs apply
node tooling/scripts/local-test-gates.mjs verify
LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply --state "$LOCAL_STACK_STATE"
```

As root, Postgres runs as OS user `postgres`, which cannot enter `/root`: set `LOCAL_STACK_STATE` outside it.

**In a Claude cloud session** one command starts the stack, readies it and runs the walks you name:

```sh
pnpm install --frozen-lockfile
pnpm local:stack journey next-door next-front-venue --keep
pnpm local:stack:stop
```

The first start builds everything and takes about 2 minutes, a later one about 15 seconds; a walk adds 20 seconds to 2 minutes. Pictures land in `.jr/results`. The cloud environment sets `LOCAL_STACK_STATE`, `LOCAL_STACK_NATS_BIN` and `JOURNEY_CHROMIUM`; without the first two the start refuses.

## Windows, through WSL

The stack runs in Ubuntu on WSL 2, not in Windows itself. These steps are for an x64 PC.

1. In PowerShell: `wsl --install -d Ubuntu-24.04`, restart if it asks, then open Ubuntu and make your user. Every later step is typed in Ubuntu.
2. Tools. Ubuntu 24.04 carries PostgreSQL 16, and the stack runs its own copy of it on its own port:

   ```sh
   sudo apt update && sudo apt install -y build-essential curl git lsof postgresql-16
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
   curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
   ```

   Then close Ubuntu and open it again, so that it finds them.

3. The code, in your Linux home and not under `/mnt/c`, which is slow and does not keep the private file modes the stack sets:

   ```sh
   cd ~ && git clone https://github.com/INTAFACED/intafaced.git && cd intafaced
   nvm install "$(cat .node-version)" && corepack enable
   pnpm install --frozen-lockfile
   ```

   Another Node has to be `^20.19.0` or `>=22.12.0`. `engines` in `package.json` allows more, but with an older one the bundler's Linux build is skipped and the customer build fails. `corepack enable` puts pnpm next to node, where the stack looks for it.

4. `nats-server` and `anvil`. The stack carries a checked NATS for Apple silicon only, so name a Linux one; without `anvil` there is no TEST chain. These are the versions and checksums of `.github/actions/nats-server` and `.github/actions/anvil`:

   ```sh
   mkdir -p ~/stack-bin && cd ~/stack-bin
   curl -fsSLo nats.tgz https://github.com/nats-io/nats-server/releases/download/v2.10.24/nats-server-v2.10.24-linux-amd64.tar.gz
   curl -fsSLo foundry.tgz https://github.com/foundry-rs/foundry/releases/download/v1.5.1/foundry_v1.5.1_linux_amd64.tar.gz
   sha256sum -c <<'SUMS' && tar -xzf nats.tgz --strip-components=1 nats-server-v2.10.24-linux-amd64/nats-server && tar -xzf foundry.tgz anvil
   ee6500f364e3a741b496ae0296c04f2a9d53bbaabac457104ac74596b4a59d85  nats.tgz
   73640b01bd9ed29fdb4965085099371f8cf0dbbec3e2086cf54564efc4dcfe88  foundry.tgz
   SUMS
   cat >> ~/.bashrc <<'RC'
   export LOCAL_STACK_NATS_BIN="$HOME/stack-bin/nats-server"
   export LOCAL_STACK_ANVIL_BIN="$HOME/stack-bin/anvil"
   export LOCAL_STACK_STATE="$HOME/.intafaced/local-test-stack"
   RC
   source ~/.bashrc
   ```

5. `cd ~/intafaced`, then the four commands of [A fresh stack](#a-fresh-stack-or-a-cloud-container-root). The first start also builds the Rust services, which takes some minutes.
6. Open http://localhost:3210 in your Windows browser: WSL passes `localhost` on to Ubuntu. `pnpm local:stack:stop` stops the stack.

## Founder console

A new browser asks for a code "mailed" to `email-outbox.log` in the state folder: `local-test-entry.mjs code a|b`, valid about 30 seconds. `ADMIN_TREASURY_TOKEN` (treasury doors) is minted for founder a for 24 hours at console start; after founder a's session is revoked or the pair is enrolled again, `restart admin`.

## Local test stand-ins

No agreement or quiz gates a futures open (owner decision 2026-10-27); `TEST_FUTURES_OI_LIMITS` in `local-test-gates.mjs` sets open-interest limits, and an open on a market with none refuses. Without the `terms` and `assets` gates, Pay sends refuse `bank.personal_transfer_terms_unset` and the address book `bank.withdraw_network_unsupported`. `INTAFACED_SCREENING_FAIL_CLOSED=off` lets the TEST screening fixture count as "a list exists".

Screening: Edge refuses every `/api/*` call with `edge.screening_unset` (503) until a sanctions list is set; the stack never invents one. A machine may hold the owner's approved TEST fixture at `~/.intafaced/local-test-stack/screening.local.json`: not counsel's list, never copied to staging or production.

**Local test founders:** `local_test_founder_a` and `_b`, credentials in `~/.intafaced/local-test-stack/founders.json`; not the Docker stack founders. A founder session carries extra scopes (`IDENTITY_FOUNDER_SESSION_SCOPES`), a LOCAL TEST grant; which founder holds which scope on a real stack is the owner's decision.

Production refuses `local-test:` lifecycle records, any test sanctions list, `INTAFACED_SCREENING_FAIL_CLOSED=off`, `LOCAL_TEST_KMS` and `INTAFACED_TEST_BUSINESS_BLOCKS` outside `APP_ENV` dev or test (#4606/#4607/#4611); nothing yet refuses the other stand-ins (#4612). The LOCAL TEST trade values (`TRADE_MAX_*`, `TRADE_FEE_SCHEDULE`, slippage, spread, convert, cancel-all) are not owner decisions.

## Local test content

`local-test-seed.mjs apply|status|unseed` needs `LOCAL_TEST=1` and `APP_ENV` (if set) `dev` or `test`. `unseed` deletes no rows. Home content comes from `local-test-seed.mjs home`, not `apply`. The `seed` compose service exits 2 unless `APP_ENV` is `dev` or `test`; first generate `.env.tester.local` with `local-test-compose-env.mjs` (mode 600, git-ignored).
