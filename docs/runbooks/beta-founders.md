# The founders' runbook for the invite-only beta

On a hosted beta the two founders let a tester in, approve their verification and approve a market by hand, in the founder console. (The local stack's TEST operators do the last two themselves; see `docs/runbooks/beta-link.md`.) Every step needs both founders, each signed in with their own second factor: one asks, the other approves, the first runs it. Nobody approves their own request, and identity refuses a founder deciding their own verification.

## 1. Let a tester in

1. In the host's settings for svc-identity keep `REGISTRATION_OPEN=false` and add the address to `REGISTRATION_EMAIL_ALLOWLIST` (comma-separated, any letter case). A value that is not an email address stops identity from starting.
2. Restart svc-identity (`docker compose -f docker-compose.apps.yml up -d svc-identity` on a compose host).
3. The tester signs up with exactly that address; any other gets `identity.registration_closed`.

Local stack: `LOCAL_STACK_IDENTITY_REGISTRATION=closed LOCAL_STACK_IDENTITY_INVITED=<email> node tooling/scripts/local-test-stack.mjs restart identity`.

Exercised by J-identity-01 #1 (`apps/customer/tests/real-app/J-identity-01.pw.mjs`).

## 2. Approve a tester's verification

1. Founder A opens the tester's record (`/accounts/<user id>`, via **Search**), the **Documents** tab, then the case under **Verification cases**.
2. On the case row, **Open**, type `APPROVE VERIFICATION <first 8 characters of the verification id>`, press **Ask a second founder to approve this verification**, and copy the packet to founder B.
3. Founder B pastes the packet on the same case row, checks the summary names the same verification, types the phrase and presses **Approve this request**.
4. Founder A types the phrase and presses **Run the approved request**. The capabilities the owner maps to that level turn on at once; with no mapping the approval grants none.

Exercised by J-identity-20 #6 (`apps/customer/tests/real-app/J-identity-20.pw.mjs`).

## 3. Approve a market

On a host no venue market is listed until two founders list it (`TRADE_USER_VENUE_TEST_LISTINGS` is refused outside dev and test).

1. Founder A, in **Markets** (`/trade-ops/markets`), **List a venue market**: chooses the market and opening time, writes a reason (12 to 500 characters), presses **Ask a second founder to approve**. Note the approval id and payload hash. A blank opening time is refused.
2. Founder B, in **Freezes & approvals** (`/trade-ops/approvals`), enters the id and hash, presses **Approve request** and confirms.
3. Founder A enters the approved request id, presses **Apply the approved change** and confirms **Write change**.

Routing state, routed-order limits and scheduled delisting use the same flow from their own forms.

Exercised by J-cex-spot-16 #1 (and #2, #3, #6, #8 for the other forms), `apps/customer/tests/real-app/J-cex-spot-16.pw.mjs`.
