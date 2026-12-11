# ADR: Reconciliation proves a snapshot; an unfinished proof never freezes posting

Holds at launch for INTAFACED's own book (OWNER 226). Policy `LEDGER-RECONCILE-NO-FREEZE-ON-INCOMPLETE`, svc-ledger, D-128.

- The proof reads one REPEATABLE READ snapshot on its own connection and takes no posting lock; posts continue while it runs. A proof that held `chain_tip` for its scan stalled posting.
- Balance anchors are written after the proof in a short READ COMMITTED transaction (REPEATABLE READ fails on foreign keys when live posts update accounts). An error after a proof returned `ok` is incomplete, never a mismatch; the anchors and the `ok` record roll back together.
- One advisory lock spans proof and snapshot write; a competing run skips and the operator gets `ledger.reconcile_in_progress`.
- Only a completed mismatch freezes at once, with the mismatch record, freeze and outbox event in one transaction; if recording fails the freeze is still attempted. A timeout or any error that did not prove the book wrong is incomplete: it freezes only as `reconcile_unproven` after N consecutive incomplete runs (default 3), and the streak survives restart and operator thaw.
- A successful proof never thaws an existing freeze; the operator recovery procedure is required. Fatal logs are not a page: no alert subscriber is wired, so operators watch logs and metrics.
- Rejected: freezing on the first incomplete run, or holding the whole proof under the posting lock.
