# Moving an unlocked read-modify-write onto `claimRow`

`node tooling/lint/count-rule.mjs garden/no-unlocked-read-modify-write` lists the sites. Parts split only where the weed item says; inside a part, for each site:

1. **Name the row's other writers.** Every `UPDATE`, `DELETE` or job that moves the same table's row (funding, fills, cancels, ticks, closes). Each is a way the read goes stale.
2. **Test first, red on main.** A Postgres test (`*.pg.test.ts` or a `.money.test.ts` on a real database) runs one of those writers _between_ the read and the write, for example from the ledger fake's `postRecipe` after the first post, and asserts what must hold: the write lands, nothing is posted twice, a replay after a crash posts the same bodies under the same keys. Run it on the old code and show it fail, then ship it with the fix.
3. **Read under the lock.** Move the read into `claimRow` (`packages/db/src/claim.ts`): `lock` reads the row `FOR UPDATE` (`FOR UPDATE OF p` with a join), `decide` re-checks every guard the earlier unlocked list applied and records what it decided (a state move; the amounts the posts carry, when a replay must post the same bodies). Return what the posts need.
4. **Post from the record,** never from a fresh read. A replay reads the record; it never plans again.
5. **Drop compare-and-set on a value read earlier** (`WHERE margin_current = ${read}`): the lock orders the writers, so the write applies its own delta. Keep guards on state (`status = 'open'`), which are the claim.
6. **Proof:** the test from step 2 green, the file's count on main lower, every money, custody and journey test in the folder unchanged and green.
