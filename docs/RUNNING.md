# Running the platform

Image rule: always build locally (`--build`), never Hub-pull `intafaced/app:dev`: that name on Docker Hub isn't ours.

`pnpm platform:reset` destroys every volume, including the ledger (`platform:down` keeps data). `intafaced-migrate` `Exited (0)` is success.

**A new version on a host that people use** goes in with `node tooling/infra/new-version.mjs` and no other way: database steps first, then one service at a time, and one that doesn't come up gets its old image back. `docker compose up` for all of them is for an empty host: it keeps everybody waiting until the last one is there.

### Founder access on the local Docker stack

Customer app http://localhost:8090, founder console http://localhost:3100 (use `localhost`, not `127.0.0.1`: passkey RP ID). Use Chrome or Firefox for the console: Safari will not store its Secure cookie over plain http. Local only: commands refuse unless `NODE_ENV` is not `production`, `INTAFACED_LOCAL_FOUNDER=1` and `APP_ENV` is `dev` or `test`.

1. `INTAFACED_LOCAL_FOUNDER=1 pnpm local:founder init` (secrets in git-ignored `.env.founder.local`, `.env.founder-secrets.local`; invites valid 72 h).
2. `pnpm platform:up:founder`.
3. When svc-edge is healthy: `INTAFACED_LOCAL_FOUNDER=1 pnpm local:founder enrol`.
4. Repeat step 2; svc-identity pins the founder pair. Log in at /login as `local_nitro` or `local_phantom`; code via `pnpm local:founder code nitro`.

- The pin is permanent for that database. To start over: `pnpm platform:reset`, `init --force --force-new-db`, then steps 2 to 4. Never use these flags on a database that still has founders: the new `IDENTITY_TOTP_SECRET_KEY` locks them out.
- Without `ADMIN_ORIGIN` and `ADMIN_SESSION_SECRET`, every login answers `admin.session_unconfigured`; kill-switch and ledger-freeze reads also need `ADMIN_OPERATOR_TOKEN` / `ADMIN_TREASURY_TOKEN`.

### Optional investor outreach runtime

Opt-in: `docker compose -f docker-compose.apps.yml -f docker-compose.outreach.yml up -d --build`, after supplying every owner value in `.env.example` (inputs, not evidence that a host, provider, domain or delivery route is verified). `NOTIFY_EMAIL_GATEWAY_URL` must implement svc-notify's HTTP gateway contract; SMTP or a generic provider API is not compatible.

- On an existing volume `tooling/infra/postgres-init/01-service-schemas.sql` does not rerun: a DBA creates the `svc_ops` role and `ops` schema before `OPS_DATABASE_URL` is set; no broad grant, no `intafaced_ops`, no local password.
- Production: bootstrap identity and edge with guest CRM capture unavailable, each founder completes own TOTP or WebAuthn enrolment, bind the exact ordered pair before enabling the overlay. No fixture IDs in production.
- Approved retention: deletion due six UTC calendar months after the latest meaningful contact; set `retention` to `{"publishedPolicy":"six_calendar_months_v1","automationEnabled":true}` when the notification-erasure dependency is ready. Notes, assignment, acknowledgements, page views and token refresh do not renew the clock; active discussions need a founder review expiring within 30 days. The last invocation timestamp does not prove a completed sweep.
- Outreach-only backups are encrypted and expire within 30 days, replicas and WAL included; not for ledger or statutory records. Restore quarantined: apply the deletion archive and reconcile notification deletion before HTTP traffic or either worker.
- Approved contact `mailto:privacy@intafaced.com`; approved notice: "Inactive enquiries become due for deletion six calendar months after our last meaningful contact. We review ongoing discussions separately. Outreach backups expire within 30 days, and deletion records are applied before restored contacts become available."
- The `intafaced.com` apex website stays; questionnaire and admin are separate surfaces.

## Traps

- Postgres publishes on 5433, Redis on 6380 (`POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`); besides `web` and `admin`, only `svc-edge` (4000 for the public, 4001 with `/admin` for operators) and `svc-ws` (4014) answer on localhost. Changing an app port means changing the matching `*_URL` in the same edit.
- svc-trade must wait on `ensure-streams` and svc-identity or exits `NatsError: stream not found`.
- `EDGE_PRINCIPAL_SECRET` and `INTERNAL_SERVICE_SECRET` must be identical fleet-wide, or the stack reports healthy and 401s everything.
- `DATABASE_URL` in `.env` is for host processes; containers get theirs from compose. Each service migrates as its own role, never `intafaced_ops`.
- `svc-protocol` `/ready` 503 without `PROTOCOL_RPC_URL` is expected.
