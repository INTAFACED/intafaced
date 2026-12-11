# Running the platform

Where this file disagrees with [`AGENTS.md`](../AGENTS.md) or the code, they win. Image rule: [`FLEET-TIP-IMAGES.md`](runbooks/FLEET-TIP-IMAGES.md): local `--build`, staging digest + `--no-build`, never Hub-pull `intafaced/app:dev`.

`pnpm platform:down` keeps data; `pnpm platform:reset` destroys every volume, including the ledger. `intafaced-migrate` `Exited (0)` is success.

### Founder access on the local Docker stack

Customer app http://localhost:8090, founder console http://localhost:3100. Use `localhost`, not `127.0.0.1` (passkey RP ID); Chrome or Firefox for the console. Local only: commands refuse unless `NODE_ENV` is not `production`, `INTAFACED_LOCAL_FOUNDER=1` and `APP_ENV` is `dev` or `test`.

1. `INTAFACED_LOCAL_FOUNDER=1 pnpm local:founder init` (secrets in git-ignored `.env.founder.local`, `.env.founder-secrets.local`; invites valid 72 h).
2. `pnpm platform:up:founder`.
3. When svc-edge is healthy: `INTAFACED_LOCAL_FOUNDER=1 pnpm local:founder enrol`.
4. Repeat step 2; svc-identity pins the founder pair. Log in at /login as `local_nitro` or `local_phantom`; code via `pnpm local:founder code nitro`.

- The pin is permanent for that database. To start over: `pnpm platform:reset`, then `init --force --force-new-db`, then steps 2 to 4. Never use these flags on a database that still has founders: the new `IDENTITY_TOTP_SECRET_KEY` locks them out.
- Without `ADMIN_ORIGIN` and `ADMIN_SESSION_SECRET`, every login answers `admin.session_unconfigured`. Kill-switch and ledger-freeze reads still need `ADMIN_OPERATOR_TOKEN` / `ADMIN_TREASURY_TOKEN`.

### Optional investor outreach runtime

Opt-in: `docker compose -f docker-compose.apps.yml -f docker-compose.outreach.yml up -d --build`, after supplying every owner value in `.env.example`. These are inputs, not evidence that a host, provider, domain or delivery route is verified.

- Admin ingress must preserve its public `Host`, overwrite `X-Forwarded-Proto` with one `https`, keep the Next listener private (`apps/admin/README.md`).
- On an existing volume `tooling/infra/postgres-init/01-service-schemas.sql` does not rerun: a DBA creates the `svc_ops` role and `ops` schema before `OPS_DATABASE_URL` is set; no broad grant, no `intafaced_ops`, no local password. The CRM service runs its own migrations.
- `NOTIFY_EMAIL_GATEWAY_URL` and token must implement the committed guest notification HTTP contract.
- Production: bootstrap identity and edge with guest CRM capture unavailable, each founder completes own TOTP or WebAuthn enrolment, bind the exact ordered pair before enabling the overlay. No fixture IDs in production.
- Approved retention policy: deletion due six UTC calendar months after the latest meaningful contact; set `retention` to `{"publishedPolicy":"six_calendar_months_v1","automationEnabled":true}` when the notification-erasure dependency is ready. Notes, assignment, acknowledgements, page views and token refresh do not renew the clock; active discussions need a founder review expiring within 30 days. The last invocation timestamp does not prove a completed sweep.
- Outreach-only backups are encrypted and expire within 30 days, replicas and WAL included; not for ledger or statutory records. Restore quarantined: apply the deletion archive and reconcile notification deletion before HTTP traffic or either worker.
- Approved contact `mailto:privacy@intafaced.com`; approved notice: "Inactive enquiries become due for deletion six calendar months after our last meaningful contact. We review ongoing discussions separately. Outreach backups expire within 30 days, and deletion records are applied before restored contacts become available."
- Keep the `intafaced.com` apex website; questionnaire/admin are separate surfaces.

## Traps

- Postgres publishes on 5433, Redis on 6380 (`POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`). Only `svc-edge` (4000) and `svc-ws` (4014) answer on localhost besides `web` and `admin`; changing an app port means changing the matching `*_URL` in the same edit.
- svc-trade must wait on svc-matching and svc-identity or exits `NatsError: stream not found`; svc-p2p's startup sweep posts to the ledger, so it depends on svc-ledger.
- `EDGE_PRINCIPAL_SECRET` and `INTERNAL_SERVICE_SECRET` must be identical fleet-wide, or the stack reports healthy and 401s everything.
- Container connection strings come from compose (`postgres:5432`); `DATABASE_URL` in `.env` is for host processes. Each service migrates as its own role, never `intafaced_ops`.
- `svc-protocol` `/ready` 503 is expected without an EVM RPC (`PROTOCOL_RPC_URL`); `svc-blueprint` `engine.usable: false` is expected and harmless.
- `.dockerignore` keeps host `node_modules` out but keeps devDependencies on purpose: `tsx` runs every `db:migrate`.
