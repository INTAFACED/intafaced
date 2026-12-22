# ADR: who may be named in a refusal

Accepted 2026-08-04, owner decision; settled.

> **A refusal may only describe objects the caller was already entitled to see; otherwise it says `NOT_FOUND` and names nothing. An authorisation check on one side of a two-sided operation is not an authorisation check.**

- An owner, or an admin scope holder whose read is audited, gets the specific refusal. Anyone else gets `NOT_FOUND` with no name, asset or status: "absent" and "not yours" are byte-identical, and `FORBIDDEN` is a disclosure.
- An operation naming two objects authorises both, or a code comment documents the exemption.
- Error mappers never pass an internal error message through. An unmapped error is generic; the detail goes to the log with a correlation id.
- Owner only: any change to who may see what; whether admin reads are audited; removing cross-user transfer.
