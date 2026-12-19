# The founders' runbook for the invite-only beta

On a hosted beta the two founders let a tester in, approve verification and approve a market by hand. Every step needs both founders, each with their own second factor; nobody approves their own request.

## 1. Let a tester in

Keep `REGISTRATION_OPEN=false` and add the address to `REGISTRATION_EMAIL_ALLOWLIST`, then restart svc-identity; any other address gets `identity.registration_closed`. Exercised by J-identity-01 #1.

## 2. Approve a tester's verification

Founder A asks, in the tester's record under **Documents**, **Verification cases**, with `APPROVE VERIFICATION <first 8 characters of the verification id>`; founder B approves; founder A runs it. The capabilities the owner maps to that level turn on; with no mapping the approval grants none. Exercised by J-identity-20 #6.

## 3. Approve a market

No venue market is listed until two founders list it (`TRADE_USER_VENUE_TEST_LISTINGS` is refused outside dev and test). In `/trade-ops/markets` A asks, in `/trade-ops/approvals` B approves with the approval id and payload hash, and A applies it. Exercised by J-cex-spot-16 #1.
