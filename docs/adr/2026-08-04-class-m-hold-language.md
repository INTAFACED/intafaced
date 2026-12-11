# ADR: when a hold binds — Class M merge authority

**Accepted 2026-08-04, owner decision (D-S-16).** Settled; implement, do not re-litigate.

Agents may merge Class M on green + self-audit + adversarial review, except four carve-outs that stay the owner's, every time: anything that moves value to an external counterparty; grants or widens a scope; adds or changes a ledger recipe; touches a posture gate, kill-switch or custody scan.

> **A hold binds when it is written where the work is, names what it covers, and says what lifts it. A hold failing any of those does not bind, and an agent may proceed.**

- Where the work is: the tracker row, `CODEOWNERS`, the file's own header, or the PR. A hold only in a coordination document does not bind (except the four carve-outs).
- Names what it covers: a path, module, tracker row or capability, answerable from a diff by someone who was not there.
- Says what lifts it: a condition, a decision or a person.

Not a hold: a tracker row with no `status` (unstarted); a generated view's marker (the row is the authority); a stale session-board claim; a law-document instruction overtaken by the code (report it and proceed). Another agent's open PR is a separate, stricter dual-edit rule: do not edit the same files.

Binds absolutely: the four carve-outs; Class X (real money, go-live, live keys; distinct from §13); Shehzad's chain work (protocol, INTACHAIN, bridge, launch contracts: consume, never implement); §13 sockets (never closed by inventing the counterparty); the invent ban (where no law exists, research and propose, do not decide).

A hold believed satisfied or stale is reported with evidence and lifted, not worked around or silently obeyed.

## Owner only

The four carve-outs and Class X, every time; adding a new binding hold or changing this rule.
