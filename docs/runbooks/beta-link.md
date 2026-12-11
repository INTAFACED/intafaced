# The beta link

The Customer app on the latest `main`, always on, on TEST funds only, for the owner's beta walk and the people he invites (#9346).

- **Link:** `https://beta.intafaced.com/`, behind a login only invited emails pass. **TEST mailbox:** `https://beta-mail.intafaced.com/`. **Join host:** `https://join.intafaced.com/` (project-state decision PR #4539, 7 Dec 2026). On the box: `http://localhost:6210/` and `http://localhost:6290/`.
- All commands below run on the box: `node tooling/beta/beta-host.mjs <command>`.
  - `status`: state (`up`, `updating`, `blocked`, `down`, `refused`), commit served and why (`~/.intafaced/beta/status.json`).
  - `testers` (`--json`): each invited account's stages, STUCK with why, and help requests from /support.
  - `move`: move to main now, for a fix testers need before the daily slot; it also ends a hold.
  - `back [<sha>]`: within 15 seconds go back to a commit on main (default: the one before the served) and hold until main moves past (#11065).
  - `keep <sha> <until> [<by>]`: pin a launch candidate for at most 30 hours (#11065); `keep <sha> now` or `move` ends it, and a kept commit that fails to come up ends it too.
  - `revoke <their Access email>` (#12398): the token leaves `invited.json` (kept under `revoked`), the front and mailbox refuse them, no pass approves or funds them, their sessions end. It does not touch Cloudflare: remove their Access seat by hand in the dashboard.
  - `backup`: run the nightly backup now.
  - `install` (once, from the beta checkout), `stop`.
- **A tester's trouble reaches a builder** (#11218): every 5 minutes `tooling/beta/beta-reports.mjs` files each STUCK invited tester and help request as a `bug` + `beta` issue (account id, stage, last call, venue refusal words; never an email, viewer token or the tester's words). `beta-reports.mjs pass --dry` shows the plan; filed state is `~/.intafaced/beta/reports.json`.

## How it works

One copy of the local test stack runs on the Linux box in `~/.intafaced/beta/checkout` (state `~/.intafaced/beta/state`, slot 3). `intafaced-beta.service` runs `beta-host.mjs serve`, which every 30 minutes fetches main and runs `verify launch`. A failed install, launch, TEST funds check or ready check goes back to the last commit that came up, behind the updating page, and that commit is refused, even on demand, until main moves past it (`~/.intafaced/beta/served.json`; #11029).

Only the launch desk runs (`LOCAL_STACK_PROFILE=launch-desk`, `tooling/scripts/local-stack-profile.mjs`). Other services read `off` and edge answers their routes as not connected (`EDGE_UPSTREAMS_OFF`).

While testers are on (anyone invited has opened the TEST mailbox, `~/.intafaced/beta/invited.json`), a move restarts the stack and sends every open tab to the updating page, so main moves once a day at the first round after 20:00 UTC (04:00 Bali; `BETA_MOVE_AT=HH:MM` sets another) or on demand. With nobody invited it follows main each round. An update takes about five minutes and `status.json` reads `updating`; the front shows an "Updating the beta" page, and "The beta is resting" when the app refuses.

**Who can open it:** the stack listens on loopback only. The only way in is a Cloudflare Tunnel the box dials out, behind Cloudflare Access (one-time PIN to an invited email). The tunnel also refuses any request without an Access token (`originRequest.access`).

| Unit (systemd user)             | What it does                                                                                                                                                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intafaced-beta-tunnel.service` | `beta.intafaced.com` to `127.0.0.1:6211`, `beta-mail` to `6291`, `join` to `6221`; the host check's exact public paths first, without the Access check; anything else 404. Config `~/.cloudflared/intafaced-beta.yml`, credentials beside it (mode 600). |
| `intafaced-beta-front.service`  | `tooling/beta/beta-front.mjs`: maps the public origin onto the stack's loopback names, shows the updating page; `serve` rewrites its unit when the file changes.                                                                                         |
| `intafaced-beta.service`        | the stack itself.                                                                                                                                                                                                                                        |

The stack accepts only its loopback `Host` and `Origin`, so the front rewrites `Host`, and rewrites `Origin` only when it is exactly `https://beta.intafaced.com` (a cross-site call stays refused). Test: `node --test tooling/beta/beta-front.test.mjs tooling/beta/beta-round.test.mjs`. The front also refuses the code-less `auth.register` door and any raw path that is not in normal form (`.` or `..` segment, `%2e`, backslash).

**Cloudflare side:** the `intafaced.com` zone, tunnel `intafaced-beta`, Access apps and invite list are set by the owner's agents with his Cloudflare key, which lives outside this repository. Bypass apps open exactly three public descriptor paths and nothing else: the apex's `/apex-deployment.json`, the beta's `/customer-deployment.json`, the join host's `/invitation-deployment.json` (project-state decision PRs #4539, #4543); J-home-ia-11 #5 reads them with no secret. Every other path stays behind the login.

**TEST funds only:** after every round `beta-host.mjs check` reads the environment of every stack process and fails when any address names a host other than this machine, and checks the TEST banner. A failed check stops the stack. Every rail is a TEST stand-in (`docs/LOCAL-TEST-STACK.md`).

**Nightly backup** (`tooling/beta/beta-backup.mjs`, #12400): first round after 19:17 UTC (`BETA_BACKUP_AT=HH:MM`) dumps Postgres with `tooling/infra/backup/pg-backup.sh`, copies `invited.json`, `granted.json`, `testnet-funded.json`, `reports.json`, `served.json` and `state/secrets.json` to `~/.intafaced/beta/backups/<UTC stamp>/`, and sends it with `restic` to the repository named in `~/.intafaced/beta/backup.env` (mode 600: `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE`, the store's credentials), then runs a restore test. Result: `~/.intafaced/beta/backup.json`; without `backup.env` the copy stays on the box and `status` warns. Restore: `restic restore latest --tag intafaced-beta --target /tmp/r`, put the files back, `pg-backup.sh restore <dir>` into a fresh server.

**Sized for testers** (#12400): svc-ws starts with 1,000 sockets per address and per hub (`BETA_WS_SOCKETS`, `tooling/beta/beta-sockets.test.mjs`). A desk tab on the venue opens no socket (2 Dec).

## Sign in as a test customer

1. Open the link, enter an invited email at Cloudflare and type the 6-digit code it mails.
2. Tap **Sign up** with the same email (#14902): its code is filled in for you. Any other address is refused by the front (`tooling/beta/beta-front.mjs`, #11217, #11578) because its code could never reach you.
3. More than one account, or an agent's walk: open the TEST mailbox, which leads with **Sign up with <your address>**. That address is your token (login email with every other character a dash, then a short code), a dot and `1`, at `local-test.invalid`; the mailbox shows only mail to addresses starting with your token.
4. Home is in the kit's look, dark (its values are Volt's until the new palette lands). Under **Verification** request **Full**; the stack's TEST approvers approve it and 1000 TEST USDT arrive with nobody in the loop; the app reloads itself (#11217).

**Tour** (#14350): open `https://beta.intafaced.com/__tour/on` once, signed in; in this browser only it types what a tester would, using a fresh `.tour` TEST address (#14409). It presses nothing; `/__tour/off` turns it off.

**Invited testers are approved and funded automatically** (`tooling/beta/beta-invited.mjs`, #10243). The front passes each Access viewer's token to the mailbox, which records it in `invited.json`. An Access service token (the public walk's) names no email; the front passes the walker token `SERVICE_VIEWER` (#11637). Every 15 seconds `serve` approves a pending Full or Basic request of an account at a recorded token (token, or token, a dot and more, at `local-test.invalid`) through the two-person TEST door, then once it holds Full gives it 1000 TEST USDC through the real ledger, once per account (fixed ledger reference), at most 3 accounts per person (`granted.json`; the agents' own invite is not capped, #11104). The same amount is kept in that account's TEST partner account, put back after an svc-bank restart through its signed loopback tool door (#10632, #12422, #12441); the beta starts svc-ops with `LOCAL_STACK_VALUATION_PRICES=test`. Any other account gets nothing.

Once the account has an embedded wallet, the same pass sends 25 TEST USDC to it on Hyperliquid's TEST network (`tooling/beta/beta-testnet.mjs`, #10842) by dispatching `hl-testnet-send.yml` with `gh`, so the funded key stays in CI. Once per account and address, at most 3 accounts per person (`testnet-funded.json`, written before each dispatch), one send at a time; a failure is retried after 5 minutes, 3 tries; a send whose run id was lost waits 20 minutes or until the funds show before it counts as failed, so a crash never causes a second send. Below 25 free TEST USDC at the funder nothing is sent. Test on the box: `node tooling/beta/beta-host.mjs invited-test --checkout ~/.intafaced/beta/checkout --watch`.

## When it is not up

- **`blocked`: no TEST screening file.** Edge refuses every call until a sanctions screening list is set, and no agent invents one. The owner's approved TEST fixture is in the repository secrets `INTAFACED_SANCTIONS_REGIONS` and `INTAFACED_SANCTIONS_LIST_SOURCE`; by his decision (`tooling/ci/ci-review/REVIEW.md`, entry of 2026-11-22) an agent dispatches `beta-screening-seal.yml`, which seals them to the box's key `tooling/beta/seal.pub.pem`; download the artifact and decrypt it, unseen, into `~/.intafaced/beta/state/screening.local.json` (mode 600, `{"regions": "...", "source": "..."}`). The next round starts the stack.
- **The owner's vendor keys** (`TURNKEY_ORGANIZATION_ID`, `TURNKEY_API_PUBLIC_KEY`, `TURNKEY_API_PRIVATE_KEY`, `OPENSANCTIONS_API_KEY`; his decision is cited in the workflow's header) reach the box the same way: make an RSA-4096 key on the box (`~/.intafaced/beta/seal/seal.key`, mode 600), commit its public half as `tooling/beta/seal.pub.pem`, dispatch `beta-screening-seal.yml`, decrypt `key.enc` with that key and `vendors.enc` with the result, under `umask 077`, into `~/.intafaced/beta/state/vendors.local.json`; then delete the key and the download. Show only that each name is set, never a value. No service reads them until a start asks: `LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey` for svc-identity and svc-protocol, `LOCAL_STACK_PAY_SCREENER=opensanctions` for svc-pay.
- **Wallet provider** (`BETA_WALLET_PROVIDER` in `beta-host.mjs`, #11092) is `test` until testers are invited; while it is, the TEST mailbox refuses every new invitee (403) and `status` says so. To open invites: his paid plan first, then `BETA_WALLET_PROVIDER = 'turnkey'` in one PR, then one passing walk before the first invite. With the TEST list, the screening vendor's switch stays off.
- **`down`:** the reason names the step; log `~/.intafaced/beta/round.log`; the next round retries. **`refused`:** the TEST funds check found a route off the machine; stays stopped until a change on main removes it.
- **Cloudflare error (502 or 1033):** `systemctl --user status intafaced-beta-tunnel.service intafaced-beta-front.service`; `journalctl --user -u intafaced-beta-tunnel`.

The beta's units run at CPU and IO weight 1000, with `MemoryLow=2G` and `OOMScoreAdjust=-500` (#11062, #12444), kept by `syncPriority`; `OOMScoreAdjust` applies at the supervisor's next restart. Check: `systemctl --user show intafaced-beta.service intafaced-beta-front.service intafaced-beta-tunnel.service -p CPUWeight -p IOWeight -p MemoryLow -p OOMScoreAdjust`. Close the public door alone: `systemctl --user disable --now intafaced-beta-tunnel.service`.
