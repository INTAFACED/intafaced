# svc-pay

Payments, merchants and custody withdrawals are not in the app (project-state decision PR #5314). Their code waits in git at the tag `before-purge-2026-12-22`. This service moves no money, calls no other service and answers two reads:

- `workItems.list`: the payments part of Home's list of things that wait for the person. It is always empty.
- `withdrawal.tierLimits`: the published withdrawal limits per verified level, for the Verification page. `PAY_WITHDRAWAL_LIMITS=required` says they are in force.

The database schema `pay` and its steps in `drizzle/` stay, because no data is deleted with the code.
