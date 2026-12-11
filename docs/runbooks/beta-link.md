# The beta link

The Customer app on the latest `main`, always on, on TEST funds only, for the owner's beta walk and the people he invites (#9346).

- **Link:** `https://beta.intafaced.com/`, behind a login only invited emails pass
- **TEST mailbox** (the codes the app sends): `https://beta-mail.intafaced.com/`, behind the same login
- **Join host** (the stack's invitation site): `https://join.intafaced.com/`, behind the same login
  (project-state decision PR #4539, 7 Dec 2026)
- **On the box itself:** `http://localhost:6210/` and `http://localhost:6290/`
- **State now:** `node tooling/beta/beta-host.mjs status` on the box (`~/.intafaced/beta/status.json`): its first line
  names the state, the commit served, main's commit when it differs, and why (`up`, `updating` while a round moves it,
  `blocked` or `down` with the reason).
- **Where each tester is:** `node tooling/beta/beta-host.mjs testers` on the box (`--json` for the same as data): one
  block per invited account, by account id: signed up, wallet made, funded, desk reached, first order, the venue's
  refusals with their words, errors, the last thing they did, and STUCK with why (an error after their last stage, or no
  new stage for 30 minutes short of a first order), and each help request they opened from /support, in their words.
- **A tester's trouble reaches a builder** (#11218): every 5 minutes the supervisor's reports pass
  (`tooling/beta/beta-reports.mjs`) files each STUCK invited tester, and each help request, as one `bug` + `beta` issue
  on this repo, by account id, stage, last call and the venue's refusal words; never an email, a viewer token or the
  tester's own words. A tester seen stuck again gets a comment on their issue. The agents' own walks are never filed.
  What was filed is in `~/.intafaced/beta/reports.json`; `beta-reports.mjs pass --dry` shows the next pass's plan.
  Help works on the beta: its `launch-desk` profile runs svc-support.
- **Move it now:** `node tooling/beta/beta-host.mjs move` on the box, for a fix testers need before the daily slot.
- **Move it back:** `node tooling/beta/beta-host.mjs back [<sha>]` on the box, for a commit that came up but broke
  testers: within 15 seconds it goes back to `<sha>`, a commit on main (default: the one before the commit served), and
  holds there until main moves past the main of that moment; `status` names the held commit and why, and `move` ends the
  hold at once (#11065).
- **Keep it for the launch candidate:** `node tooling/beta/beta-host.mjs keep <sha> <until> [<by>]`, which the 48-hour
  tester script asks for the build whose own run proves every launch journey: within 15 seconds the beta moves to
  `<sha>`, a commit on main, and stays there until `<until>` (at most 30 hours from the ask), so a tester's whole day and
  the build's count read the same build; `keep <sha> now` or `move` ends it, and a kept commit that fails to come up
  ends it too.

## How it works

One copy of the local test stack (`tooling/scripts/local-test-stack.mjs`) runs on the Linux box, in its own checkout of
`origin/main` (`~/.intafaced/beta/checkout`), its own state folder (`~/.intafaced/beta/state`) and slot 3, so its ports
never move. The systemd user service `intafaced-beta.service` runs `tooling/beta/beta-host.mjs serve`, which every 30
minutes fetches main and runs `verify launch`, which readies the stack the way a journeys shard is readied and restarts
what is down. When main has moved, it first moves the checkout to main and installs, so the launch rebuilds what
changed: a merge to main is on the link within about 35 minutes. The mailbox page names the commit served.

**Only the launch desk runs.** The beta starts the stack with `LOCAL_STACK_PROFILE=launch-desk`
(`tooling/scripts/local-stack-profile.mjs`): identity, edge, customer, notify, bank, ops, pay, ledger and its
rail-statements, protocol and its TEST wallet provider, indexer, trade, ws, support, tax (Profit and loss), agents,
p2p (contract escrow), the TEST venue adapter, NATS, Postgres and the TEST chain. Every other service stays in the repo
and in CI, and is off here: its health row reads `off`, and edge answers
its routes as not connected here (`EDGE_UPSTREAMS_OFF`), which the app says plainly. `status` names each running process
and their count.

**While testers are on** (anyone invited has opened the TEST mailbox, `~/.intafaced/beta/invited.json`), each move
restarts the stack and sends every open tab to the updating page, so main moves only once a day, at the first round after
the daily slot (20:00 UTC, 04:00 in Bali; `BETA_MOVE_AT=HH:MM` in the service's environment sets another), or on demand
(`beta-host.mjs move`, which the supervisor picks up within 15 seconds). With nobody invited it follows main each round.
A moved commit that fails its install, its launch, the TEST funds check or readied goes back to the last commit that came
up, behind the updating page, and that commit is refused, even on demand, until main moves past it
(`~/.intafaced/beta/served.json`; #11029).

**While it updates:** the update rebuilds and restarts the stack in its one checkout, which takes about five minutes on
the box. From before the checkout moves until the new stack passes the TEST funds check and Markets lists priced markets,
`status.json` reads `updating`, and the front answers every page load with a short "Updating the beta" page that reloads
itself; an open app tab reloads onto it within 15 seconds. A launch on a stack that is up and readied changes nothing a
tester sees. When the app refuses, or the status is `down`, `refused` or `blocked`, a page load gets "The beta is
resting" instead of a browser error. A second stack readied beside the first would avoid the wait, at twice the build and
memory on a box that is already loaded.

**Who can open it (the allow list):** the stack listens only on the box's own loopback, and nothing on the home
network can reach it. The only way in from outside is a Cloudflare Tunnel, which the box dials out. Cloudflare Access sits
in front of both names: a one-time PIN mailed to an email on the invite list, and nobody else gets past the login. The
tunnel itself also refuses any request that does not carry an Access token for its app (cloudflared's
`originRequest.access`), so a request can't skip the login even if the Access app were removed.

| Piece                                          | On the box                                                                                                              | What it does                                                                                                                                                                                                            |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intafaced-beta-tunnel.service` (systemd user) | `~/.local/bin/cloudflared`, config `~/.cloudflared/intafaced-beta.yml`, credentials beside it (mode 600)                | `beta.intafaced.com` → `127.0.0.1:6211`, `beta-mail.intafaced.com` → `127.0.0.1:6291`, `join.intafaced.com` → `127.0.0.1:6221` (the host check's exact public paths first, without the Access check), anything else 404 |
| `intafaced-beta-front.service` (systemd user)  | `~/.intafaced/beta/checkout/tooling/beta/beta-front.mjs`; `serve` writes its unit and restarts it when the file changes | maps the public origin onto the stack's loopback names (below); shows the updating page                                                                                                                                 |
| `intafaced-beta.service`                       | `tooling/beta/beta-host.mjs serve`                                                                                      | the stack itself, unchanged                                                                                                                                                                                             |

**Why the front:** the stack knows only its loopback origin. Its Customer server refuses any other `Host`, and Edge and
svc-ws accept only `http://localhost:6210` as an `Origin`. The front rewrites the `Host`, and rewrites the `Origin` only
when it is exactly `https://beta.intafaced.com`, so a cross-site call is still refused. It points loopback redirects and the
mailbox's links at the public name, and strips Access's token before the stack sees it. Nothing in the stack's environment
changes, so the TEST funds check below stays as strict as before. Test: `node --test tooling/beta/beta-front.test.mjs
tooling/beta/beta-round.test.mjs`.

**The Cloudflare side** (the `intafaced.com` zone, the tunnel `intafaced-beta`, the Access apps and their invite list,
and the Bypass apps that open exactly the host check's paths to anyone: the apex's `/apex-deployment.json`, the
beta's `/customer-deployment.json`, and the join host's `/invitation-deployment.json`, each also routed by the tunnel without the Access check; every other path stays
behind the login, the join host's api included, so J-home-ia-11 #5 reads the live hosts with no secret: the hosts,
project-state decision PR #4539; the three public descriptor paths and nothing else,
project-state decision PR #4543) is set by the owner's agents with his Cloudflare key, which lives outside this repository.

**TEST funds only, shown by a check:** after every round, `beta-host.mjs check` reads the environment of every process
the stack started and fails when any address names a host other than this machine, so no service has a route to a real
chain, venue, bank or card rail. It also checks that the page carries the TEST banner. A failed check stops the stack.
Blank prices and limits refuse, as on every test stack. Every rail is a TEST stand-in (`docs/LOCAL-TEST-STACK.md`).

**The nightly backup** (`tooling/beta/beta-backup.mjs`, #12400): at the first round after 19:17 UTC (03:17 in Bali;
`BETA_BACKUP_AT=HH:MM` in the service's environment sets another), `serve` dumps the stack's Postgres (every database
and its roles, with `tooling/infra/backup/pg-backup.sh`) and copies `invited.json`, `granted.json`,
`testnet-funded.json`, `reports.json`, `served.json` and the stack's `state/secrets.json`, each with its checksum, into
`~/.intafaced/beta/backups/<UTC stamp>/` (the newest 3 stay). It sends that folder off the box with `restic` into the
repository `~/.intafaced/beta/backup.env` names (mode 600, `NAME=value` lines: `RESTIC_REPOSITORY`,
`RESTIC_PASSWORD_FILE` and the store's own credentials, restic's variables), encrypted with that password, keeping a
copy a day for 14 days. Then the restore test reads the copy back from the store, checks every checksum and state file,
restores the dump into a scratch database on the stack's server, counts its tables against the live database's, and
drops it. A failed night is tried again two hours later. What happened is `~/.intafaced/beta/backup.json`, and
`beta-host.mjs status` says it among the limits: `ok` only for a copy off the box under a day old; with no
`backup.env`, the copy stays on the box and the line warns. One now: `node tooling/beta/beta-host.mjs backup`. To
restore the box: `restic restore latest --tag intafaced-beta --target /tmp/r`, put the files back, and restore the dump
with `pg-backup.sh restore <dir>` into a fresh server.

**Sized for a room of testers** (#12400): svc-ws starts with 1,000 sockets per address and per hub
(`BETA_WS_SOCKETS` in `beta-host.mjs`): 50 testers on one network, 4 tabs each, at most 2 sockets a tab, and a
reconnect wave that opens them all again before the old ones close (`tooling/beta/beta-sockets.test.mjs`). A desk tab
on the venue opens no socket (2 Dec): it reads its book and candles over HTTP.

## Sign in as a test customer, on the phone

1. Open `https://beta.intafaced.com/`. Cloudflare asks for your email. Enter an invited one, then type the 6-digit code
   Cloudflare mails you. You stay signed in for a week on that browser.
2. Tap **Sign up** and enter the same email you gave Cloudflare (#14902): it is the one real address the beta takes,
   because Cloudflare just proved it is yours. Its code is filled in for you and sent, so the only code you ever type
   is Cloudflare's own, and you never open a mailbox. Then About you: a handle, a password of your choice, a country,
   "No, I am not a US person", and a birth date. Tap **Create account**. Any other address is refused by the beta's
   front, naming the ones it takes (`tooling/beta/beta-front.mjs`, #11217): its code could never reach you, and it
   would never be approved or funded. The same holds for every other call that takes an address (code and password
   sign-in, the password reset, an email change; #11578). A new browser signing in later gets its device code filled
   the same way.
3. **More than one account, or an agent's walk:** a TEST address works as before. Open
   `https://beta-mail.intafaced.com/` in a second tab. The TEST mailbox leads with **Sign up with `<your address>`**, a
   **Copy** button and **Back to the beta**. That address is your token (your login email, with every other character a
   dash, then a short code of it), a dot and `1`, at `local-test.invalid` (or your token, a dot and anything else, for
   example `alice-gmail-com-1a2b3c4d5e.2@local-test.invalid`); the mailbox shows only mail to TEST addresses that start
   with your token, so each person sees only the codes for the accounts they created. Type the code it shows into the
   app; a device code for a new browser is there too.
4. You are on Home, in the kit's look, dark (its values are Volt's until the new palette lands). To unlock the
   rooms that need a verified person, open **Verification**, request
   **Full**, enter any country code, and submit. Within a minute the stack's TEST approvers approve it and 1000 TEST
   USDT reach the account, with nobody in the loop (below). The open app reloads by itself once it is approved and
   once the funds land, so it shows Full and the balance with no sign-out (#11217); then trade.

Everything you see is TEST: prices, balances and limits carry the TEST label, and nothing can move real money.

**Just looking? Turn on the tour** (#14350): open `https://beta.intafaced.com/__tour/on` once, signed in through the
beta login. It sends you to the site; from there click forward with nothing to type. In this browser only, the tour
types into empty fields what a tester would: a fresh TEST address of yours (your token, `.tour` and a time stamp, at
`local-test.invalid`; each browser starts its own, #14409), each mailed code (the sign-up, sign-in and device codes, your own newest only), About you, a
password and the Full verification request. It presses nothing, and every check runs as for anyone. A small chip,
bottom left, shows the address and password in use, **Start over** (signs out and starts again with a new address) and
**Turn off** (or open `/__tour/off`).

**Invited testers are approved and funded automatically** (`tooling/beta/beta-invited.mjs`, #10243). The front passes
each Access-verified viewer's token to the mailbox, and the mailbox records it in `~/.intafaced/beta/invited.json`;
every invited person opens the mailbox for their sign-up code. An Access service token (the automated public walk's)
names no email: the front passes the one walker token `SERVICE_VIEWER` (`tooling/beta/beta-front.mjs`, #11637), so the
walk signs up at that token, a dot and its handle, and reads only that mail. Every 15 seconds `serve` runs one pass: an account whose
address is a recorded token, or the token, a dot and more, at `local-test.invalid` has its pending Full (or Basic)
request approved through the stack's two-person TEST door, and once it holds Full gets 1000 TEST USDC through the real
ledger, once per account (a fixed ledger reference) and for at most 3 accounts per person
(`~/.intafaced/beta/granted.json`; the agents' own invite, whose walks each sign up anew, is not capped, #11104). The same 1000 TEST USDC is kept in that account's TEST partner account, where the
launch model holds a person's money and which Home and Money read (#10632); every pass puts it back after an svc-bank
restart through svc-bank's signed loopback tool door (#12422, #12441), whether or not they are signed in, and the beta starts svc-ops with `LOCAL_STACK_VALUATION_PRICES=test`
(the ops profile's labelled TEST price list, `USDC=1,USDT=1`) so Home and Money value that holding with a TEST total.
Once such an account has made its own embedded wallet (`/wallet/embedded`), the same pass sends 25 TEST USDC to that
wallet on Hyperliquid's TEST network, for the futures desk (`tooling/beta/beta-testnet.mjs`, #10842): it reads the
address through svc-protocol's `protocol.embeddedWallet.status` record as that person, and dispatches
`hl-testnet-send.yml` on main with `gh`, so the funded testnet key stays in CI and never comes to the box. Once per
account and address, for at most 3 accounts per person (`~/.intafaced/beta/testnet-funded.json`, written before each
dispatch), one send at a time; a failed dispatch or run is tried again after 5 minutes, 3 tries in all; a send whose
run id was lost waits 20 minutes, or until the address shows the funds, before it counts as failed, so a crash makes
a tester wait, never a second send. Below 25 free TEST USDC at the funder, nothing is sent and `round.log` says so once.
Any other account, uninvited or made on the box, gets nothing. The pass's lines are in `round.log`. Test, on the box: `node tooling/beta/beta-host.mjs invited-test --checkout ~/.intafaced/beta/checkout
--watch`, run as below.

**Remove a tester** (#12398): `node tooling/beta/beta-host.mjs revoke <their Access email>`. Their token leaves
`invited.json` for good (kept under `revoked`): the front refuses them every request, the mailbox refuses them and never
records them again, no pass approves or funds their accounts or keeps their TEST partner grant, and every live session of
their accounts on the beta stack ends. `revoke` does not touch Cloudflare: removing their seat on the Access invite list is a
separate step, by hand, in the Cloudflare dashboard.

**Sign-up on the beta** takes the mailed code: the front refuses the stack's code-less `auth.register` door, which the dev
stack keeps open for its own tools, and any request whose raw path is not its normal form (a `.` or `..` segment, `%2e`
included, or a backslash), so no path reaches a call the front's address check did not read.

**Approve or fund anyone else (an agent, on the box).** Run these under the user's systemd manager, as the stack runs.
An agent's own shell may not read the stack's processes, and then the tools refuse with "not active".

```sh
B=~/.intafaced/beta
run() { systemd-run --user --quiet --wait --pipe --collect -p WorkingDirectory=$B/checkout \
  --setenv=LOCAL_STACK_SLOT=3 --setenv=LOCAL_STACK_STATE=$B/state /bin/bash -lc "$1"; }
run 'node tooling/scripts/local-test-gates.mjs verify'                        # if a request still waits: TEST operators approve it now
run 'node tooling/scripts/local-test-stack.mjs fund <email> USDT 1000'        # TEST USDT through the real ledger
```

**Passkeys and wallet messages** work on the public name only: the beta starts the stack with
`LOCAL_STACK_PUBLIC_ORIGIN` set to it, so svc-identity's relying party is `beta.intafaced.com`, and the TEST wallet
provider and svc-protocol's wallet messages accept that origin. A sign-in passkey made there does not work on the box's
`localhost` page.

**Known gaps on the public name:** the TEST bank pay-in's return link and the academy's videos point at the box's loopback.

## Check a trading change on the test network, no browser

`node tooling/beta/hl-drive.mjs <setup|status|spot|perp|move-stop|cancel|close|flatten>` on the box (#11060), under the
user's systemd manager so the stack's tools can read its processes:
`systemd-run --user --pipe --wait --quiet -p WorkingDirectory=$PWD node tooling/beta/hl-drive.mjs perp`. It signs in as
its own TEST customer on the beta stack and sends what the desk sends through our doors, signed by a test key kept in
`~/.intafaced/beta/hl-drive/` (mode 600), never printed. Each action prints our door's answer beside the venue's own
record. It refuses any venue but Hyperliquid's test network. `setup` makes the account and key once; fund the printed
address with `hl-testnet-send.yml`. The file's header lists each action's options.

## When it is not up

- **`blocked`: no TEST screening file.** Edge refuses every call until a sanctions screening list is set, and no agent
  invents one. The owner's approved TEST fixture lives in the repository secrets `INTAFACED_SANCTIONS_REGIONS` and
  `INTAFACED_SANCTIONS_LIST_SOURCE`; by his decision (`tooling/ci/ci-review/REVIEW.md`, entry of 2026-11-22) an agent
  dispatches `beta-screening-seal.yml`, which seals them to the box's key `tooling/beta/seal.pub.pem`, downloads the
  artifact and decrypts it, unseen, into `~/.intafaced/beta/state/screening.local.json` (mode 600,
  `{"regions": "...", "source": "..."}`, the same file `docs/LOCAL-TEST-STACK.md` names). The next round starts the
  stack.
- **The owner's vendor keys** (his wallet provider's `TURNKEY_ORGANIZATION_ID`, `TURNKEY_API_PUBLIC_KEY`,
  `TURNKEY_API_PRIVATE_KEY`, and his screening vendor's `OPENSANCTIONS_API_KEY`; his decision is cited in the workflow's
  header) reach the box the same way, unseen: make a fresh RSA-4096 key on the box (`~/.intafaced/beta/seal/seal.key`,
  mode 600) and commit its public half as `tooling/beta/seal.pub.pem`; once that is on main, dispatch
  `beta-screening-seal.yml`, download its artifact, decrypt `key.enc` with that key and `vendors.enc` with the result,
  under `umask 077`, straight into `~/.intafaced/beta/state/vendors.local.json`; then delete the key and the download.
  Show only that each name is set, never a value. No service reads them until a start asks: svc-identity and
  svc-protocol with `LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey`, svc-pay with `LOCAL_STACK_PAY_SCREENER=opensanctions`.
  The beta's wallet provider is one setting, `BETA_WALLET_PROVIDER` in `beta-host.mjs` (#11092): `test` until testers
  are invited, so our own walks spend none of his provider's free signatures, and while it is `test` the TEST mailbox
  refuses every new invitee (403, never recorded, so never approved or funded) and `beta-host.mjs status` says
  `new wallets at the TEST provider; invites refused`. To open the invites: the paid plan first (his), then
  `BETA_WALLET_PROVIDER = 'turnkey'` in one PR, then one walk that passes on it before the first invite. A tester's
  existing wallet keeps signing where it was made. It leaves the
  screening vendor's switch off: with the TEST list, the vendor clears no custodial send.
- **`down`:** the reason names the step; the round's log is `~/.intafaced/beta/round.log`. The next round tries again.
- **`refused`:** the TEST funds check found a route off the machine; the stack stays stopped until a change on main
  removes it.

- **The link shows a Cloudflare error (502 or 1033):** `systemctl --user status intafaced-beta-tunnel.service
intafaced-beta-front.service`; the tunnel's log names its connections (`journalctl --user -u intafaced-beta-tunnel`).

Install once on the box, from the beta checkout: `node ~/.intafaced/beta/checkout/tooling/beta/beta-host.mjs install`.
The beta's units (supervisor and stack, front, tunnel by a drop-in) run at CPU and IO weight 1000, ahead of builders,
and the beta service keeps 2G under memory pressure (`MemoryLow=2G`) and `OOMScoreAdjust=-500` (#11062, #12444); each
round keeps the unit files so (`syncPriority`). `OOMScoreAdjust` takes effect on the supervisor at its next restart and
on stack children as that supervisor restarts them. Check:
`systemctl --user show intafaced-beta.service intafaced-beta-front.service intafaced-beta-tunnel.service -p CPUWeight -p IOWeight -p MemoryLow -p OOMScoreAdjust`.
Stop: `systemctl --user stop intafaced-beta.service`, then `node tooling/beta/beta-host.mjs stop`.
Close the public door alone: `systemctl --user disable --now intafaced-beta-tunnel.service`.
