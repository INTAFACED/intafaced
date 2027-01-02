# Running the platform

Image rule: always build locally (`--build`), never Hub-pull `intafaced/app:dev`: that name on Docker Hub isn't ours.

`pnpm platform:reset` destroys every volume, including the ledger (`platform:down` keeps data). `intafaced-migrate` `Exited (0)` is success.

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

- On an existing volume `tooling/infra/postgres-init/01-service-schemas.sql` does not rerun: a DBA creates the `svc_ops` role and `ops` schema before `OPS_DATABASE_URL` is set; no broad grant, no `intafaced_ops`, no local password. The same goes for `svc_money` and `money`, and for the schema of every service that came after the volume was made: without them the migrations of that service fail, and nothing starts. And to `svc_trade_ideas`, the login an idea trades with: make it with its password (`SVC_TRADE_IDEAS_DB_PASSWORD`), then run `SELECT trade.let_ideas_trade()` as `svc_trade`, or svc-trade doesn't start.
- Production: bootstrap identity and edge with guest CRM capture unavailable, each founder completes own TOTP or WebAuthn enrolment, bind the exact ordered pair before enabling the overlay. No fixture IDs in production.
- Approved retention: deletion due six UTC calendar months after the latest meaningful contact; set `retention` to `{"publishedPolicy":"six_calendar_months_v1","automationEnabled":true}` when the notification-erasure dependency is ready. Notes, assignment, acknowledgements, page views and token refresh do not renew the clock; active discussions need a founder review expiring within 30 days. The last invocation timestamp does not prove a completed sweep.
- Outreach-only backups are encrypted and expire within 30 days, replicas and WAL included; not for ledger or statutory records. Restore quarantined: apply the deletion archive and reconcile notification deletion before HTTP traffic or either worker.
- Approved contact `mailto:privacy@intafaced.com`; approved notice: "Inactive enquiries become due for deletion six calendar months after our last meaningful contact. We review ongoing discussions separately. Outreach backups expire within 30 days, and deletion records are applied before restored contacts become available."
- The `intafaced.com` apex website stays; questionnaire and admin are separate surfaces.

## A real host

One machine with 8 GB of memory or more and 25 GB free, Ubuntu or Debian, Intel/AMD or ARM, ports 80 and 443 open, and the site's name pointing at it.

1. Fill in a copy of `tooling/host/owner.env.example` on the machine. Blank means not decided: what needs it stays closed.
2. `curl -fsSLO https://raw.githubusercontent.com/INTAFACED/intafaced/main/tooling/host/begin.sh`, then `sudo sh begin.sh owner.env` makes production, and `sudo sh begin.sh owner.env copy` its twin for testing on another machine, which refuses every real network.
3. Each founder keeps the block in `/opt/intafaced/.env.d/recovery-sheet.txt`. With it, an empty machine becomes the lost one: `sudo sh begin.sh sheet.txt back`, or back to a minute with `--to "2027-01-01 12:30"` (UTC). The lost one has to stay off.

Everything after that is `node tooling/host/host.mjs` in `/opt/intafaced`; without a word behind it, it lists what it can do: open and shut the door, name the founders and the second person for the alarm, stop new orders, put in a new version, look.

- **Nothing but the front listens to the world** (80 and 443). The database takes only encrypted connections, each role with its own password, and every service signs with its own key.
- **The backup** goes to the storage named in the owner's file, sealed: every change within a minute, a whole one each night. So do the settings, at every change.
- **The alarm** (`tooling/alarm/watch.mjs`) sends its push straight to the phones of the two founders who have notifications on, and after ten minutes without an answer to the second person too. Production itself pushes to no phone until its owner's file says `PUSH=on`; until then the copy rings for it, so name the founders there too and turn on notifications at its address. The copy watches production from outside and rings when the whole machine is gone: put the two `WATCH_OTHER_` lines of production's recovery sheet into the copy's file. Of what svc-bank writes down about paying shops, only what stops payments wakes somebody; the rest waits for seven in the morning in Bali (`SHOPS` in `facts.mjs`). A partner that wasn’t paid, or a double payment that the shop doesn’t refund, ends when somebody presses Settled in the operator console (Bank operations, Paying shops), and rings again if they take it back.
- **Which country somebody calls from** is read from a public list, new each day and taken only when it fits its checksum. When the two don't fit yet, a new machine takes the last pair that did and says of which day it is: `Countries daily` on GitHub keeps one a day.
- `Launch rehearsal` on GitHub (by hand) plays all of it on empty machines: `gh workflow run launch-rehearsal.yml`.

## Traps

- Postgres publishes on 5433, Redis on 6380 (`POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`); besides `web` and `admin`, only `svc-edge` (4000) and `svc-ws` (4014) answer on localhost. Changing an app port means changing the matching `*_URL` in the same edit.
- svc-trade must wait on `ensure-streams` and svc-identity or exits `NatsError: stream not found`.
- `EDGE_PRINCIPAL_SECRET` and `INTERNAL_SERVICE_SECRET` must be identical fleet-wide, or the stack reports healthy and 401s everything.
- `DATABASE_URL` in `.env` is for host processes; containers get theirs from compose. Each service migrates as its own role, never `intafaced_ops`.
- `svc-protocol` `/ready` 503 without `PROTOCOL_RPC_URL` is expected.
