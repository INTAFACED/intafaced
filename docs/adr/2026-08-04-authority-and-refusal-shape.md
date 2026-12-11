# ADR: who may be named in a refusal

**Accepted 2026-08-04, owner decision.** Settled; implement, do not re-litigate. Custody (OWNER 226): the bank-space transfer example applies when the custodial layer is switched on; the rules hold at launch.

> **A refusal may only describe objects the caller was already entitled to see. Where it cannot, it says `NOT_FOUND` and names nothing.**
>
> **An authorisation check on one side of a two-sided operation is not an authorisation check.**

| Caller's relationship to the object | Refusal may say                                                                                                                               |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Owns it                             | Everything: name, failed precondition, help                                                                                                   |
| Holds an admin scope covering it    | Everything, and the read is audited                                                                                                           |
| Neither                             | `NOT_FOUND` and nothing else: no name, asset or status, and "absent" and "not yours" indistinguishable (a `FORBIDDEN` is itself a disclosure) |

- An operation naming two objects authorises both, or carries a written reason at the call site for exempting one. `svc-bank` `transfers.create` checks only the from side because cross-user transfer is the product; that reason belongs in a code comment. A failed transfer to a stranger's space must say `NOT_FOUND`.
- An error mapper must not pass `err.message` through verbatim; unmapped errors get a generic message and the detail goes to the log with a correlation id.
- Absent and not-yours responses must be byte-identical (same code, shape, status) and a test pins it. Owners still get the specific message, also pinned by test.

## Owner only

Any change to who may see what (the table); whether an admin read is audited and where; removing cross-user transfer.
