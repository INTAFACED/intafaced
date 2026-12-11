# Running the platform

Current rules: [`AGENTS.md`](../AGENTS.md). Where this file disagrees with AGENTS.md or the code, they win.

## From a clean clone

```bash
cp .env.example .env      # read the header of that file
pnpm install
pnpm platform:up          # docker compose -f docker-compose.apps.yml up -d --build
```

Image rule: [`FLEET-TIP-IMAGES.md`](runbooks/FLEET-TIP-IMAGES.md). Local `--build`, staging digest + `--no-build`, never Hub-pull `intafaced/app:dev`.

`platform:up` runs migrations and infra itself. `pnpm platform:ps` shows 21 containers: every `svc-*`, `web` and `admin` `Up (healthy)`, and `intafaced-migrate` `Exited (0)` (a one-shot; exiting is success). S2S services are not published on the host: only `svc-edge` (4000) and `svc-ws` (4014) answer `/health` on localhost.

`pnpm platform:down` keeps data; `pnpm platform:reset` destroys every volume, including the ledger. `infra:*` and `platform:*` share one compose project (`intafaced`); `platform:up` after `infra:up` does not restart the database.

### Founder access on the local Docker stack

Two doors: the customer app is http://localhost:8090 (register and password sign-in) and the founder console is http://localhost:3100 (the two founders only). Use `localhost`, not `127.0.0.1`: a passkey cannot be bound to an IP address (WebAuthn RP ID `localhost`, origins `:8090` and `:3100`). Use Chrome or Firefox for the console; Safari will not store its secure cookie over plain http.

Local only. Every command below refuses unless `NODE_ENV` is not `production`, `INTAFACED_LOCAL_FOUNDER=1` is set, and `APP_ENV` is exactly `dev` or `test`. Staging and production keep refusing blank secrets, `localhost` passkey origins and plain-http admin origins.

```bash
# 1. Fresh local secrets and two single-use founder invites (valid 72 h). Writes two
#    git-ignored mode-600 files and prints only their paths:
#      .env.founder.local          compose env file (keys, origins, invite hashes)
#      .env.founder-secrets.local  founder passwords, invite codes, 2FA secrets
INTAFACED_LOCAL_FOUNDER=1 pnpm local:founder init

# 2. Start the stack with both env files (replaces pnpm platform:up for founder work).
#    pnpm platform:up:founder is exactly:
#      docker compose --env-file .env --env-file .env.founder.local -f docker-compose.apps.yml up -d --build
pnpm platform:up:founder

# 3. When svc-edge is healthy, create the founders through the real svc-identity doors
#    (auth.registerFounder, then totp.enrol / totp.confirm). Safe to re-run if it stops half way.
INTAFACED_LOCAL_FOUNDER=1 pnpm local:founder enrol

# 4. Repeat step 2. svc-identity now sees the founder pair and pins it.
```

Then open http://localhost:3100/login with handle `local_nitro` (or `local_phantom`) and the password from `.env.founder-secrets.local`. The 6-digit code: `INTAFACED_LOCAL_FOUNDER=1 pnpm local:founder code nitro` (a code works once, so wait for the next to sign in again), or add the founder's `totpSecret` to an authenticator app.

- The pin is permanent for that database. To start over: `pnpm platform:reset` (restarts without the founder env file), then `init --force --force-new-db`, then steps 2 to 4. `--force` alone is refused while the secrets file records created founders; old files are kept as `.env.founder*.bak-<timestamp>.local`. Never use these flags on a database that still has founders: the new `IDENTITY_TOTP_SECRET_KEY` locks them out.
- The console starts blank-closed: with `ADMIN_ORIGIN` and `ADMIN_SESSION_SECRET` set neither in `.env` nor in `.env.founder.local`, every login answers `admin.session_unconfigured`.
- Kill-switch and ledger-freeze reads in the console still need `ADMIN_OPERATOR_TOKEN` / `ADMIN_TREASURY_TOKEN`.
- `pnpm local:founder:test` runs the script's tests.

### Optional investor outreach runtime

Opt-in; the default `pnpm platform:up` enables no guest intake, CRM storage or provider delivery. After supplying every required owner value listed in `.env.example`:

```bash
docker compose -f docker-compose.apps.yml -f docker-compose.outreach.yml up -d --build
```

These are configuration inputs, not evidence that a host, founder identity, provider, domain or delivery route is verified.

- The admin ingress must preserve its configured public `Host`, overwrite `X-Forwarded-Proto` with one `https` value and keep the Next listener private. See `apps/admin/README.md`. This overlay does not provision that ingress or prove deployed TLS.
- On a fresh local volume, `tooling/infra/postgres-init/01-service-schemas.sql` creates the `svc_ops` role and `ops` schema. The CRM service runs its own migrations at startup; the `migrate` container does not. On an existing volume the init script does not rerun: a database administrator must create the dedicated role and schema, with database `CONNECT` and schema ownership, before `OPS_DATABASE_URL` is set. Do not use a broad grant, `intafaced_ops` or the local `svc_ops` password. Production credentials come from the production secret manager.
- `NOTIFY_EMAIL_GATEWAY_URL` and token must implement the committed guest notification HTTP contract; SMTP or a generic provider API is not automatically compatible. Compose does not probe delivery.
- Production: bootstrap the real identity and edge runtime with guest CRM capture unavailable, use `/register` and `/uc/safe`, each founder completes their own TOTP or WebAuthn enrolment, verify both live active users and bind the exact ordered pair before enabling the overlay. No fixture IDs or enrolled credentials belong in production.
- Approved outreach policy: deletion due six UTC calendar months after the latest meaningful contact across linked originals. Set configuration member `retention` to `{"publishedPolicy":"six_calendar_months_v1","automationEnabled":true}` when the live notification-erasure dependency is ready. Internal notes, assignment, automatic acknowledgements, page views and token refresh do not renew the clock. Active discussions need an evidenced founder review that expires within 30 days. Inspect the actual retention status and aged-record result; the last invocation timestamp does not prove a completed sweep.
- Encrypted outreach-only backups, restricted keys, and scheduled expiration/disposal within 30 days, including restorable replicas and WAL. Not for ledger or statutory records. Keep the latest durable, independently protected deletion archive as long as a restorable copy needs it. Restore while quarantined: apply the archive, reconcile notification deletion and verify deleted contacts stay deleted before allowing HTTP traffic or either background worker.
- Approved contact `mailto:privacy@intafaced.com`. After the policy and backup controls are enabled, the approved notice is: "Inactive enquiries become due for deletion six calendar months after our last meaningful contact. We review ongoing discussions separately. Outreach backups expire within 30 days, and deletion records are applied before restored contacts become available." Verify receipt at the owned mailbox separately.
- Create separate questionnaire/admin deployment surfaces; preserve the existing `intafaced.com` apex website.

## Ports

A native Postgres owns 5432, so compose publishes Postgres on 5433 (5432 inside the network) and Redis on 6380. Both are overridable with `POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`. Application ports are fixed in the compose file; changing one means changing the matching `LEDGER_URL` / `MATCHING_URL` / `IDENTITY_URL` in the same edit. Pure S2S services use `expose` only so a host-open laptop is not a second money plane.

Host-published HTTP ports: 3000 (`web`), 3100 (`admin`), 4000 (`svc-edge`, the only HTTP API door) and 4014 (`svc-ws`, live depth stream). Ports 4001-4013 (`svc-ledger`, `svc-identity`, `svc-token`, `svc-trade`, `svc-matching`, `svc-pay`, `svc-p2p`, `svc-agents`, `svc-bank`, `svc-dex`, `svc-blueprint`, `svc-protocol`, `svc-indexer`) are reachable only inside the compose network, not on localhost.

## Boot order

Encoded as `depends_on` in `docker-compose.apps.yml`. Traps:

- svc-trade owns no JetStream stream (`ownedStreams: []`) but subscribes to `orderFilled`/`orderCancelled` (on the `matching` stream) and publishes on the `identity` stream, so it must wait on both svc-matching and svc-identity, or it exits with `NatsError: stream not found`.
- svc-p2p runs its settlement sweep once before its HTTP listener opens, and that sweep posts to the ledger: svc-ledger is a real boot dependency for it.
- svc-pay and svc-bank open no bus connection; svc-matching has no `DATABASE_URL` (in-memory books, file journal), so it does not wait on `migrate`.

## Migrations

One one-shot `migrate` container runs every service's `db:migrate`; everything with a schema waits on `service_completed_successfully`. Each service migrates as its own Postgres role (`svc_ledger`, `svc_trade`, ...), never `intafaced_ops`; those roles own one schema and hold no database-level `CREATE`, so a migration straying outside its schema fails in dev.

## Environment

`EDGE_PRINCIPAL_SECRET` and `INTERNAL_SERVICE_SECRET` must hold the same value across the whole fleet. Two different values give a platform that starts, reports healthy, and 401s every authenticated request and every ledger post. Both use `${VAR:?message}`, so compose refuses to start if either is unset.

Container connection strings are set by compose, not read from `.env`: inside the network the database host is `postgres:5432`. `DATABASE_URL` in `.env` is for host processes (`pnpm dev`, `vitest`, `psql`).

## When it does not come up

- `required variable EDGE_PRINCIPAL_SECRET is missing a value`: no `.env`; `cp .env.example .env`.
- A service in `Restarting`: `docker compose -f docker-compose.apps.yml logs svc-trade --tail 40`. `NatsError: stream not found` means a service reached the bus before the owner of its stream; start through compose so `depends_on` applies. A missing-schema error means `migrate` failed: read its logs.
- `svc-protocol` healthy but `/ready` 503: expected, the compose stack runs no EVM RPC. Start `anvil` on the host (found at `host.docker.internal:8545`) or set `PROTOCOL_RPC_URL`. Nothing else depends on it.
- `svc-blueprint` reports `engine.usable: false`: expected and harmless; the mock engine's `lastUpdate` goes stale after 60 seconds. `/ready` stays 200.
- Everything healthy but nothing works: check the two shared secrets are identical everywhere.

## The image

One image (`intafaced/app:dev`) serves all containers; `command:` in compose picks the process. `.dockerignore` keeps the host's `node_modules` out of the build context (pnpm symlinks copied from another OS break or silently mismatch). It keeps devDependencies on purpose: `tsx` runs every `db:migrate`, and the `migrate` one-shot uses this same image so what migrates the database is byte-identical to what reads it.
