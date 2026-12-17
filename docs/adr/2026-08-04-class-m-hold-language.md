# ADR: when a hold binds — Class M merge authority

Accepted 2026-08-04, owner decision (D-S-16); settled.

Agents may merge Class M on green + self-audit + adversarial review, except four carve-outs that stay the owner's every time: moving value to an external counterparty; granting or widening a scope; adding or changing a ledger recipe; touching a posture gate, kill-switch or custody scan.

> **A hold binds when it is written where the work is, names what it covers, and says what lifts it. Otherwise it does not bind and an agent may proceed.**

- Where the work is: tracker row, `CODEOWNERS`, the file's header, or the PR (a coordination document alone does not bind, except the carve-outs). Covers: answerable from a diff by someone not there. Lifts: a condition, decision or person.
- Not holds: a row with no `status`; a generated view's marker; a stale session-board claim; a law-document instruction overtaken by code (report and proceed). Another agent's open PR: do not edit the same files.
- Bind absolutely: the carve-outs; Class X (real money, go-live, live keys); Shehzad's chain work (consume, never implement); §13 sockets; the invent ban. Chain work means protocol, INTACHAIN, bridge and launch contracts. A socket is never closed by inventing the missing counterparty; where no law exists, agents research and propose, never decide.
- A hold believed satisfied or stale is reported with evidence and lifted, not worked around.
- Owner only: the carve-outs and Class X; adding a binding hold or changing this rule.
