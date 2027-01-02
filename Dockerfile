# INTAFACED — one image for the Node services and Admin.
#
# ── Why ONE image and not thirteen ──────────────────────────────────────────
#
# The Node services and Admin live in a single pnpm workspace with shared
# `@intafaced/*` packages. `turbo run build` builds their graph in
# dependency order, once, with one node_modules. Cutting that into thirteen
# per-service images would mean thirteen `pnpm install`s of the same lockfile
# and thirteen copies of the same `packages/contracts` build — the same work,
# thirteen times, for containers that will run on the same host anyway.
#
# So: build the workspace once, ship it once, and let the container's COMMAND
# decide which process starts. `docker-compose.apps.yml` sets that command per
# service. Thirteen containers, one image, one set of layers on disk.
#
# `turbo prune --docker` is the alternative and it is the right tool when the
# services deploy independently to different registries — it trades install
# time for a smaller per-service image. Here the whole fleet comes up together
# on one machine, so the smaller total is one shared image, not eleven pruned
# ones. Revisit this the day services get separate deploy pipelines.
#
# ── Non-root ────────────────────────────────────────────────────────────────
#
# The final stage runs as `node` (uid 1000, shipped by the base image). Nothing
# in the runtime writes inside /app except Next's `.next/cache`.

# ── base ────────────────────────────────────────────────────────────────────
# bookworm-slim, not alpine: `@node-rs/argon2` (svc-identity's password hasher),
# esbuild and sharp all publish glibc prebuilds. On musl at least one of them
# falls back to a source build or to a slower JS path, and svc-identity's
# readiness endpoint reports argon2 availability — a service that silently
# starts without it is a service quietly hashing passwords the wrong way.
# Node 24: its OpenSSL 3.5 offers the hybrid post-quantum key exchange
# X25519MLKEM768 first on every outgoing TLS call, with X25519 beside it for a
# far end that lacks it, and it reports the group a connection agreed, which
# services/svc-trade/src/venue/pq-tls.test.ts checks (intafaced#12935).
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable
WORKDIR /app

# ── deps ────────────────────────────────────────────────────────────────────
# Manifests only, so this layer is invalidated by a dependency change and not
# by every edit to a source file. The list is explicit rather than `COPY . .`
# for exactly that reason.
#
# THE LIST MUST STAY IN SYNC WITH THE WORKSPACE, and nothing about a missing
# entry is obvious: pnpm installs a workspace it cannot see the manifest for as
# though it had no dependencies, so the failure surfaces as
# "Cannot find module '@intafaced/contracts'" during `pnpm build` — which reads
# like a broken import rather than a missing COPY.
#
# A missing entry fails the image build, which the journeys stack runs on main
# after every merge.
FROM base AS deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# The lockfile names these patches; `--frozen-lockfile` fails without them.
COPY patches ./patches

COPY apps/admin/package.json                 apps/admin/
COPY apps/customer/package.json              apps/customer/
COPY apps/invitation/package.json            apps/invitation/
COPY apps/mobile/package.json                apps/mobile/

COPY packages/account-reader/package.json    packages/account-reader/
COPY packages/address-reader/package.json    packages/address-reader/
COPY packages/auth/package.json              packages/auth/
COPY packages/conditions/package.json        packages/conditions/
COPY packages/config/package.json            packages/config/
COPY packages/contracts/package.json         packages/contracts/
COPY packages/db/package.json                packages/db/
COPY packages/events/package.json            packages/events/
COPY packages/exchange-contract/package.json packages/exchange-contract/
COPY packages/i18n/package.json              packages/i18n/
COPY packages/ledger-client/package.json     packages/ledger-client/
COPY packages/market-data/package.json       packages/market-data/
COPY packages/money-math/package.json        packages/money-math/
COPY packages/real-money-lock/package.json   packages/real-money-lock/
COPY packages/safe-regex/package.json        packages/safe-regex/
COPY packages/service-kit/package.json       packages/service-kit/
COPY packages/telemetry/package.json         packages/telemetry/
COPY packages/ui/package.json                packages/ui/
COPY packages/venue-contracts/package.json   packages/venue-contracts/
COPY packages/venue-sim/package.json         packages/venue-sim/
COPY packages/venue-hyperliquid/package.json packages/venue-hyperliquid/
COPY packages/market-reader/package.json     packages/market-reader/
COPY packages/venue-practice/package.json    packages/venue-practice/

COPY services/svc-identity/package.json      services/svc-identity/
COPY services/svc-notify/package.json        services/svc-notify/
COPY services/svc-ops/package.json           services/svc-ops/
COPY services/svc-support/package.json       services/svc-support/
COPY services/svc-protocol/package.json      services/svc-protocol/
COPY services/svc-ops/package.json           services/svc-ops/
COPY services/svc-trade/package.json         services/svc-trade/
COPY services/svc-edge/package.json          services/svc-edge/
COPY services/svc-indexer/package.json       services/svc-indexer/
COPY services/svc-ws/package.json            services/svc-ws/
COPY services/svc-partner-desk/package.json services/svc-partner-desk/
COPY packages/partner-desk-contract/package.json packages/partner-desk-contract/
COPY services/svc-payout-desk/package.json services/svc-payout-desk/
COPY packages/payout-desk-contract/package.json packages/payout-desk-contract/
COPY packages/money-contract/package.json packages/money-contract/
COPY packages/onchain-desk-contract/package.json packages/onchain-desk-contract/
COPY packages/onchain-desk-solidity/package.json packages/onchain-desk-solidity/
COPY packages/personal-pay-contract/package.json packages/personal-pay-contract/
COPY packages/get-paid-contract/package.json packages/get-paid-contract/
COPY services/svc-get-paid/package.json services/svc-get-paid/
COPY packages/personal-pay-vault/package.json packages/personal-pay-vault/
COPY packages/rail-kit/package.json packages/rail-kit/
COPY packages/savings-pool/package.json packages/savings-pool/
COPY services/svc-personal-pay/package.json services/svc-personal-pay/
COPY services/svc-money/package.json services/svc-money/
COPY packages/savings-contract/package.json packages/savings-contract/
COPY services/svc-savings/package.json services/svc-savings/
COPY services/svc-onchain-desk/package.json services/svc-onchain-desk/
COPY packages/pretend-chain/package.json packages/pretend-chain/
COPY services/svc-trader-record/package.json services/svc-trader-record/
COPY packages/trader-record-contract/package.json packages/trader-record-contract/
COPY services/svc-strategy-lab/package.json services/svc-strategy-lab/
COPY packages/strategy-lab-contract/package.json packages/strategy-lab-contract/
COPY packages/follow-sum/package.json packages/follow-sum/
COPY packages/spendable/package.json packages/spendable/
COPY packages/follow-contract/package.json packages/follow-contract/
COPY services/svc-follow/package.json services/svc-follow/
COPY packages/feature-kit/package.json packages/feature-kit/
COPY packages/feature-test-kit/package.json packages/feature-test-kit/
COPY packages/money-judge/package.json packages/money-judge/
COPY packages/pretend-venue/package.json packages/pretend-venue/


# `--frozen-lockfile` is the point of this line: the image resolves to exactly
# what the repo resolved to, or it fails. A lockfile drift discovered here is a
# broken build; discovered in production it is a different program.
#
# No package of somebody else's runs a program of its own while it is installed.
# esbuild, which every `db:migrate` runs under (tsx), finds its binary without one.
RUN pnpm install --frozen-lockfile --ignore-scripts

# ── build ───────────────────────────────────────────────────────────────────
FROM deps AS build

# node_modules is already here from `deps` and .dockerignore keeps the host's
# out of the context, so this cannot overwrite it with a foreign install.
COPY . .

# Compose starts Admin from this image. The customer site builds in
# apps/customer/Dockerfile for vendor-shell. Invitation and mobile ship
# separately (project-state decision PR #5649).
# Package builds call tooling/scripts/tsc.mjs, which runs tsc only when CI is set (tsrs otherwise): the image is
# built by the same compiler that judged it in CI.
ENV CI=true
RUN pnpm exec turbo run build --filter='!mobile' --filter='!@intafaced/customer' --filter='!@intafaced/invitation'
# Next writes keys of its own into the console's build. They are the console's, and no service's image holds them.
RUN mv apps/admin/.next /console

# ── runtime ─────────────────────────────────────────────────────────────────
# Deliberately keeps devDependencies. `tsx` is a devDependency and every
# service's `db:migrate` is `tsx scripts/migrate.ts`, so a production-pruned
# runtime could not run its own migrations — and the migration one-shot in
# compose runs from this same image on purpose, so that what migrates the
# database is byte-identical to what then reads it.
FROM base AS runtime

ENV NODE_ENV=production

COPY --from=build --chown=node:node /app /app
# /app itself is root's (WORKDIR made it); a service's own state directory, `.data` (svc-edge's kill-switch file,
# EDGE_KILL_STATE_PATH), is the node user's, or the service could never write it.
RUN mkdir -p /app/.data && chown node:node /app/.data

# The commit this image was built from, for packages/real-money-lock. Root owns it, so no service can change it, and it is left
# out of the build's context. Without the argument the file is empty, and nothing in the image can ever move real money.
ARG BUILT_FROM=
RUN printf '%s' "$BUILT_FROM" > /app/.built-from && chmod 0444 /app/.built-from

USER node

# No CMD. Every container built from this image is told which process to be by
# `command:` in docker-compose.apps.yml — a default here would be a thirteenth
# opinion about what "the app" is.

# ── console ─────────────────────────────────────────────────────────────────
FROM runtime AS console
COPY --from=build --chown=node:node /console /app/apps/admin/.next
