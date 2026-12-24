# Moving a hand reading of a failed ledger post onto `post-outcome.ts`

`node tooling/lint/count-rule.mjs garden/no-hand-post-outcome` lists the sites. A failed post has one reader,
`packages/ledger-client/src/post-outcome.ts`; a code read off the error by hand is no proof once the client retried,
because an earlier attempt may still commit. Parts split only where the weed item says; inside a part, for each site:

1. **Sort it by what the branch does** with the code, not by how it reads it:
   - **It decides.** It frees, deletes or voids a claim or row, marks it failed or open, posts a release, a
     compensation or a fallback, switches who pays, or skips the work for good. Read it with
     `refusedWith(err, ['ledger.<code>'])` (or `provesPostNotCommitted(err)` to free a claim). When it answers false
     the outcome is unknown: keep the claim, leave the state, rethrow or return the state that retries, and decide
     later from the key (`getTxByKey`) once `POST_IN_FLIGHT_BOUND_SECONDS` have passed since the last attempt.
   - **It only words the reply.** It chooses an error code, a status, a message, a counter or a stored reason, and
     moves nothing. Key a table by the code (`{ 'ledger.insufficient_funds': ... }`, read with
     `err instanceof LedgerError ? TABLE[err.code] : undefined`); object keys are not counted. Its words never say
     nothing was booked unless `refusedWith` answered true.
   - **It reads a door's own answer** (status and body, not a thrown post error), or rebuilds the ledger's error from
     the wire. Codes that aren't in `post-outcome.ts`'s list of definite refusals (`ledger.unauthenticated`,
     `ledger.recipe_required`, `ledger.custody_layer_off`, `ledger.caller_*`) never settle the request as refused; the
     rest go in a table keyed by the code. A reader every service would need moves into `packages/ledger-client`, never
     a second copy.
2. **One helper, not a copy.** A service's own name for a ledger code (`ledgerCode`, a `FROZEN` constant) goes; every
   caller reads `refusedWith` or the table. The rule counts a code given its own name.
3. **Test first, red on main, for each site that decides:** the earlier attempt of the retried post commits. Post the
   call once through the memory ledger (it commits), then make the next `postRecipe` throw the refusal stamped as a
   retried call (`stampPostAttempts(err, 2)`), and assert what must hold: the claim stays, the row is not deleted or
   failed, nothing is released, compensated or posted twice. Show it fail on the old code, then ship it with the fix.
   A words-only site keeps its existing reply tests green.
4. **A hand fake that throws a refusal without an attempt count** now reads as unknown. Where the fake stands for one
   first attempt, stamp it (`stampPostAttempts(err, 1)`) or use the memory ledger, which stamps one; never loosen the
   assertion.
5. **Proof, in the PR:** `node tooling/lint/count-rule.mjs garden/no-hand-post-outcome <your files>` prints `0`; each
   touched package's typecheck, lint and unit tests pass; each step-3 test, its failing line on the base pasted.

**Fences.** No journey test under `apps/customer/tests/real-app/` is edited. No test is skipped or weakened. The rule,
its message and this page change only by their own PR. Reading the code by another route (a cast to `{ code }` then a
`startsWith`, a code built from parts, a renamed class check) is the same finding hidden and fails the part.
