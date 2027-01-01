# ADR: the launch money model

At launch INTAFACED holds no customer money. The ledger refuses every post that touches a customer account (`ledger.custody_layer_off`), and no switch turns that off. The custodial layer and our own order book have left the code and wait in git at the tag `before-purge-2026-12-22` (project-state decision PR #5488), so every customer order goes to an outside venue.

1. The ledger records only INTAFACED's own money: income earned, amounts owed to us and by us, where our own funds sit.
2. A customer's figure is never posted. Balances, margin, positions, fills, holds and fees belong to the chain, venue or partner holding the money; read from that source and shown with its name and as-of time. Unknown or stale is shown as such, never zero.
3. A customer's money moves only by an instruction the customer signs or the partner carries out for them. One intent, one key, stored before sending, sent once; an indefinite answer is read back by its key, never re-sent blind.
4. Every post is caused by one outside fact or one decision of ours; its idempotency key identifies that fact for our account (venue, venue account, the venue's own globally unique id). How a key is made never changes once posts exist under it: a changed key posts history a second time.
5. Income is posted when earned and again when collected, as two posts.
6. Nothing is posted to make two figures agree: a difference with an outside record is a break row for a person; a correction is an approved, linked reversing post.
7. A reconciliation states how many records it compared and through what time. Nothing compared is "nothing to compare", never "matched"; an unreadable source is "unknown".

This ADR is read first for the launch build; earlier ADRs saying customer balances live on our ledger describe the custodial layer. Rules independent of custody stay: money only through `packages/ledger-client` recipes, no money in a `number`, business keys, append-only entries, lookup before retry. Only `treasury` accounts may go below zero. Bringing custody back is not decided here: it adds customer accounts, custodial recipes and a holdings reconciliation and changes none of the rules above.

Four decisions about our own order book and futures (marks and risk, the dark feed, matched traders, the fill key) left with that code: `git show before-purge-2026-12-22:docs/adr/` lists them.
