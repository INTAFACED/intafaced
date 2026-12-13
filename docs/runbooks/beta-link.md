# The beta link

The Customer app on the latest `main`, always on, TEST funds only, for the owner's beta walk (#9346). Link `https://beta.intafaced.com/`, TEST mailbox `https://beta-mail.intafaced.com/`, join host `https://join.intafaced.com/` (project-state decision PR #4539, 7 Dec 2026). Commands run on the box: `node tooling/beta/beta-host.mjs <command>` (`status`, `testers`, `move`, `back`, `keep`, `revoke`, `backup`).

- `revoke <email>` (#12398) does not touch Cloudflare: remove their Access seat by hand in the dashboard.
- `keep <sha> <until>` pins a launch candidate for at most 30 hours (#11065); `back` holds until main moves past.
- A failed install, launch, TEST funds check or ready check goes back to the last commit that came up, and that commit is refused, even on demand, until main moves past it (#11029).
- While testers are on, a move restarts the stack, so main moves once a day at the first round after 20:00 UTC (`BETA_MOVE_AT=HH:MM`) or on demand.
- Only the launch desk runs (`LOCAL_STACK_PROFILE=launch-desk`); other services read `off`.
- The stack listens on loopback only; the only way in is a Cloudflare Tunnel behind Cloudflare Access. The front rewrites `Origin` only when it is exactly `https://beta.intafaced.com`, and refuses the code-less `auth.register` door and any non-normal raw path.
- **Cloudflare side:** the zone, tunnel, Access apps and invite list are set by the owner's agents with his Cloudflare key, which lives outside this repository. Bypass apps open exactly three public descriptor paths: `/apex-deployment.json`, `/customer-deployment.json`, `/invitation-deployment.json` (project-state decision PRs #4539, #4543); every other path stays behind the login.
- **TEST funds only:** after every round `beta-host.mjs check` fails the stack when any process address names a host other than this machine.
- **Nightly backup** (#12400): `tooling/beta/beta-backup.mjs` after 19:17 UTC; `~/.intafaced/beta/backup.env` (mode 600) names the restic repository; without it the copy stays on the box and `status` warns. To restore the box: `restic restore latest --tag intafaced-beta --target /tmp/r`, put the state files back, then `pg-backup.sh restore <dir>` into a fresh server.
- **Invited testers are approved and funded automatically** (`tooling/beta/beta-invited.mjs`, #10243): 1000 TEST USDC once per account, at most 3 accounts per person (the agents' own invite is not capped, #11104). Hyperliquid TEST sends (`beta-testnet.mjs`, #10842) go through `hl-testnet-send.yml` so the funded key stays in CI, once per account and address; a crash must never cause a second send. To approve or fund anyone else, run the tools under `systemd-run --user --wait --pipe` (WorkingDirectory the checkout, `LOCAL_STACK_SLOT=3`, `LOCAL_STACK_STATE`); an agent's own shell cannot read the stack's processes and they refuse "not active". Passkeys work on the public name only, not the box's `localhost`.

## When it is not up

- **`blocked`: no TEST screening file.** Edge refuses every call until a sanctions list is set, and no agent invents one. By his decision (`tooling/ci/ci-review/REVIEW.md`, entry of 2026-11-22) an agent dispatches `beta-screening-seal.yml`, which seals the owner's approved TEST fixture (repository secrets `INTAFACED_SANCTIONS_REGIONS`, `INTAFACED_SANCTIONS_LIST_SOURCE`) to `tooling/beta/seal.pub.pem`; decrypt it, unseen, into `~/.intafaced/beta/state/screening.local.json` (mode 600).
- **The owner's vendor keys** (`TURNKEY_ORGANIZATION_ID`, `TURNKEY_API_PUBLIC_KEY`, `TURNKEY_API_PRIVATE_KEY`, `OPENSANCTIONS_API_KEY`; his decision is cited in the workflow's header) reach the box the same way, into `~/.intafaced/beta/state/vendors.local.json`; delete the key and the download after. Show only that each name is set, never a value.
- **Wallet provider** (`BETA_WALLET_PROVIDER`, #11092) is `test` until testers are invited, and the TEST mailbox then refuses every new invitee. To open invites: his paid plan first, then `'turnkey'` in one PR, then one passing walk before the first invite.
- **`refused`:** the TEST funds check found a route off the machine; stays stopped until a change on main removes it.
