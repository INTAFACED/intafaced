# ADR: who may be named in a refusal

Accepted 2026-08-04, owner decision; settled. Custody (OWNER 226): the bank-space transfer example applies when the custodial layer is on.

> **A refusal may only describe objects the caller was already entitled to see; otherwise it says `NOT_FOUND` and names nothing. An authorisation check on one side of a two-sided operation is not an authorisation check.**

- Owner or admin scope holder (read audited) gets the specific refusal; anyone else gets `NOT_FOUND` with no name, asset or status ("absent" and "not yours" byte-identical, test-pinned; `FORBIDDEN` is a disclosure). Status code, shape and timing are identical on both paths.
- An operation naming two objects authorises both or documents the exemption in a code comment (`svc-bank` `transfers.create` checks only the from side; a failed transfer to a stranger's space says `NOT_FOUND`).
- Error mappers never pass `err.message` through; unmapped errors are generic, detail goes to the log with a correlation id.
- Owner only: any change to who may see what; whether admin reads are audited; removing cross-user transfer.
