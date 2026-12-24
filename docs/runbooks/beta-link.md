# The beta link

The Customer app on main's newest version that passed everything, always on, TEST funds only, for the owner and the testers he invites. Link `https://beta.intafaced.com/`, TEST mailbox `https://beta-mail.intafaced.com/`, join host `https://join.intafaced.com/` (project-state decision PR #4539, 7 Dec 2026). Commands run on the box: `node tooling/beta/beta-host.mjs <command>` (`status`, `testers`, `move`, `back`, `revoke`, `backup`).

- The beta moves to main's newest version that passed everything: Real-app journeys and CI both ended in success on it (`JUDGES` in `beta-host.mjs`; Nino, 22 Dec 2026, project-state#5207). A version that broke something waits for the one that puts it right. `back` asks the same of the version it names. It takes the build that version's walks ran on from GitHub, and the two pages that `beta-host.mjs fronts` built there on the beta's own settings. When it can't take one of them, `round.log` says why and it builds that part itself.
- `revoke <email>` (#12398) does not touch Cloudflare: remove their Access seat by hand in the dashboard.
- Nobody can pin the beta: a walk that a move interrupts runs again. `back` holds the version before a bad one until main moves past.
- A failed install, launch, TEST funds check or ready check goes back to the last commit that came up, and that commit is refused, even on demand, until main moves past it (#11029).
- A move doesn't close the beta. The new version is built, then loaded, beside the one that serves. Then `local-test-stack.mjs switch` stops every part that changed, together, and lets the new ones in. The front holds what the app asks meanwhile (`~/.intafaced/beta/pause`), for seconds, and sends it once. The slow checks run with the beta open. It closes only when a switch fails, or when the start settings or the TEST chain are new.
- Only the launch desk runs (`LOCAL_STACK_PROFILE=launch-desk`); other services read `off`.
- The stack listens on loopback only; the only way in is a Cloudflare Tunnel behind Cloudflare Access. The front rewrites `Origin` only when it is exactly `https://beta.intafaced.com`, and refuses the code-less `auth.register` door and any non-normal raw path.
- **Cloudflare side:** the zone, tunnel, Access apps and invite list are set by the owner's agents with his Cloudflare key, which lives outside this repository. Bypass apps open exactly three public descriptor paths: `/apex-deployment.json`, `/customer-deployment.json`, `/invitation-deployment.json` (project-state decision PRs #4539, #4543); every other path stays behind the login.
- **TEST funds only:** after every round `beta-host.mjs check` fails the stack when any process address names a host other than this machine.
- **Nightly backup** (#12400): `tooling/beta/beta-backup.mjs` after 19:17 UTC restores each copy as a test. project-state's `machine/t3/backup.sh` then takes the newest one off the box, encrypted, into iCloud and writes `~/.intafaced/beta/off-box.json`; `status` warns when that copy is over 50 hours old. To restore the box: on the Mac, `restic dump latest --tag box box.tar | tar -xf - .intafaced/beta/backups` with the repository and key of project-state's `machine/README.md`, put the state files back, then `pg-backup.sh restore <dir>` into a fresh server. A `~/.intafaced/beta/backup.env` (mode 600) that names a restic repository adds a second copy there.
- **Invited testers are approved and funded automatically** (`tooling/beta/beta-invited.mjs`, #10243): 1000 TEST USDC once per account, at most 3 accounts per person (the agents' own invite is not capped, #11104). Hyperliquid TEST sends (`beta-testnet.mjs`, #10842) go through `hl-testnet-send.yml` so the funded key stays in CI, once per account and address; a crash must never cause a second send. To approve or fund anyone else, run the tools under `systemd-run --user --wait --pipe` (WorkingDirectory the checkout, `LOCAL_STACK_SLOT=3`, `LOCAL_STACK_STATE`); an agent's own shell cannot read the stack's processes and they refuse "not active". Passkeys work on the public name only, not the box's `localhost`.

## Try a change before it is merged

`node ~/.intafaced/beta/checkout/tooling/beta/beta-try.mjs <branch>` on the box, for any pushed branch of this repository (or no branch, in its worktree). About a minute and a half later it prints one line with a link, `https://beta.intafaced.com/?try=<name>`. Whoever opens it, laptop or phone, uses that build of the screens with their own sign-in, on the beta's services, prices and TEST money. A yellow tab on the left edge says so and leads back.

- The version the beta runs is put under the branch, so the preview is what the merge will show. When the two conflict it shows the branch alone, and the line says so.
- **A change in a service works only after the merge,** and the line names the service. Of the last 60 feature changes to 24 December 2026, 17 touched one; of the 34 small ones (15 files or fewer), 3 did.
- `/walk-away` stays the beta's own, because it reads the real exchange. Everything else goes out under the beta's own security headers.
- The same branch keeps its link; a new build reloads the open page by itself. A preview ends after two days, and only the newest eight are kept.
- A branch that doesn't build prints why and changes nothing. Previews are built one at a time.
- What crashes in a preview is not reported as a fault of the beta. A service still logs the calls a preview makes.

## When it is not up

- **`blocked`: no TEST screening file.** Edge refuses every call until a sanctions list is set, and no agent invents one. By his decision (`tooling/ci/ci-review/owner-decisions.json`, `2026-11-22-beta-sanctions-fixture`) an agent dispatches `beta-screening-seal.yml`, which seals the owner's approved TEST fixture (repository secrets `INTAFACED_SANCTIONS_REGIONS`, `INTAFACED_SANCTIONS_LIST_SOURCE`) to `tooling/beta/seal.pub.pem`; decrypt it, unseen, into `~/.intafaced/beta/state/screening.local.json` (mode 600).
- **The owner's vendor keys** (`TURNKEY_ORGANIZATION_ID`, `TURNKEY_API_PUBLIC_KEY`, `TURNKEY_API_PRIVATE_KEY`, `OPENSANCTIONS_API_KEY`; his decision is cited in the workflow's header) reach the box the same way, into `~/.intafaced/beta/state/vendors.local.json`; delete the key and the download after. Show only that each name is set, never a value.
- **Wallet provider** (`BETA_WALLET_PROVIDER`): the owner's own Turnkey account, so testers can be invited. Set to `test`, the TEST mailbox refuses every new invitee.
- **Outside venue** (`BETA_USER_VENUE`): Hyperliquid's test network. Orders go there from the tester's own wallet; our own order book doesn't run.
- **`refused`:** the TEST funds check found a route off the machine; stays stopped until a change on main removes it.
