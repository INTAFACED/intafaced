---------------------------- MODULE OneHold ----------------------------
\* One resting order M with a hold of H, one fill of Q against it, every path that closes M's hold, and (when D > 0)
\* one native amend that lowers M's quantity by D and releases that part of the hold while M stays open (#13650).
\* The sweep (fill-booking.ts) pays a fill the bus gave up on and retries a close a refusal held open (#12402).
\* What it checks: money held for an order is never released while the engine has matched part of that
\* order and that fill is not yet settled (#8560), the hold always covers what is owed and what is still on the
\* book, the hold is conserved, a fill is paid once, and once all is quiet every fill is paid and an order the
\* engine took off with a fill written is closed.
\* What it covers, and the commit it was last confirmed at: COVERS.md beside this file.
EXTENDS Integers
CONSTANTS H, Q, R, Paths, D   \* hold, fill qty, redelivery budget, closers in play, the amend's drop (0: no amend)
Closers == {"user", "mass", "stp", "expiry", "sweep"}
\*   user   a person's cancel                       order-change.ts cancelOrder
\*   mass   "cancel all" on one market               order-change.ts massCancelOrders
\*   stp    a self-trade pull in a submit's answer   fills.ts settleOutcome
\*   expiry an IOC/market remainder or an expiry     ioc-place.ts, gtd-gtt-place.ts, option-place.ts
\*   sweep  the operator's reconcile of a live order reconcile.ts reconcileOrder
ASSUME Q > 0 /\ Q < H /\ R >= 1 /\ Paths \subseteq Closers /\ D \in Nat /\ D < H

Procs == {"S", "FC", "CC", "SW"} \cup Paths \cup (IF D > 0 THEN {"A"} ELSE {})
                                        \* S the taker's inline settle (fills.ts applySubmitResult);
                                        \* FC the fill consumer (events.ts settleFillEvent);
                                        \* CC the cancel consumer (events.ts releaseOnCancelEvent);
                                        \* SW the sweep (fill-booking.ts sweepUnbookedFills, retryHeldCloses);
                                        \* A a person's native amend (order-change.ts amendOrder)
NULL == -1
Ends == {"done", "dead", "failed", "parked"}

VARIABLES
  book,         \* M's remaining qty on the engine book
  printed,      \* the engine printed the fill against M
  engCancelled, engLeft,  \* the engine took M off, and the remainder it reported
  rows,         \* M's maker leg row in trade.fills                    (fills.ts insertFillLeg)
  pot,          \* balance of M's order-hold account at the ledger
  fillPosts,    \* tradeFill movements under key trade.fill:<id>
  released, booked,       \* order.release:<id>:0 amount, and whether that key is booked (holds.ts finalize)
  status,       \* trade.orders.status
  leftCol,      \* trade.orders.engine_left_qty, NULL = -1
  lock,         \* holder of SELECT ... FOR UPDATE on M's row          (holds.ts finalize)
  pc, sumRead, amt, tries,
  qty,          \* trade.orders.qty, which the amend lowers
  aPosted,      \* the amend's release at the ledger, key order.release:<id>:<v>  (order-change.ts applyNativeAmendHold)
  aCol,         \* trade.orders.amend_released, written in the release's transaction
  aBefore, aCommitted, aTarget, \* what the amend read: the engine's remaining, the fills written, the new remaining
  aRetried      \* the person retried the amend once after it died (IDEMPOTENT_RETRY)

vars == <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked,
          status, leftCol, lock, pc, sumRead, amt, tries, qty, aPosted, aCol, aBefore, aCommitted, aTarget, aRetried>>
avars == <<qty, aPosted, aCol, aBefore, aCommitted, aTarget, aRetried>>

Start(p) == CASE p \in {"S", "FC", "CC"} -> "wait"
              [] p = "SW" -> "sw_idle"
              [] p = "A" -> "a_list"
              [] OTHER -> "engine_cancel"

Init == /\ book = H /\ printed = FALSE /\ engCancelled = FALSE /\ engLeft = 0
        /\ rows = FALSE /\ pot = H /\ fillPosts = 0 /\ released = 0 /\ booked = FALSE
        /\ status = "open" /\ leftCol = NULL /\ lock = "none"
        /\ pc = [p \in Procs |-> Start(p)] /\ sumRead = [p \in Procs |-> 0]
        /\ amt = [p \in Procs |-> 0] /\ tries = [p \in Procs |-> 0]
        /\ qty = H /\ aPosted = 0 /\ aCol = 0 /\ aBefore = 0 /\ aCommitted = 0 /\ aTarget = 0 /\ aRetried = FALSE

Go(p, l) == pc' = [pc EXCEPT ![p] = l]
\* Where a handler goes when it ends: the sweep waits for its next run.
Over(p) == IF p = "SW" THEN "sw_idle" ELSE "done"

\* ---- the engine (one serial book per market) ----
Match == /\ ~printed /\ ~engCancelled /\ book >= Q
         /\ printed' = TRUE /\ book' = book - Q
         /\ UNCHANGED <<engCancelled, engLeft, rows, pot, fillPosts, released, booked,
                        status, leftCol, lock, pc, sumRead, amt, tries>>

\* ---- a handler throws: a consumer is redelivered, the sweep runs again later, a request just fails ----
Throw(p, retryAt) ==
  IF p \in {"FC", "CC"} /\ tries[p] < R
  THEN /\ tries' = [tries EXCEPT ![p] = @ + 1] /\ Go(p, retryAt)
  ELSE /\ UNCHANGED tries
       /\ Go(p, CASE p \in {"FC", "CC"} -> "parked" [] p = "SW" -> "sw_idle" [] OTHER -> "failed")

\* ---- settle: S, FC and the sweep (fills.ts settleFill) ----
SettleStart(p) == /\ p \in {"S", "FC"} /\ pc[p] = "wait" /\ printed /\ Go(p, "row")
                  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                                 booked, status, leftCol, lock, sumRead, amt, tries>>
SettleRow(p) == /\ pc[p] = "row" /\ rows' = TRUE /\ Go(p, "post")
                /\ UNCHANGED <<book, printed, engCancelled, engLeft, pot, fillPosts, released,
                               booked, status, leftCol, lock, sumRead, amt, tries>>
\* The fill's post: booked already, a no-op under its key; else the ledger posts it, or refuses it for now (a
\* transient refusal: the handler throws; the sweep's own post is not refused again), or refuses it because the hold
\* cannot cover it.
SettlePost(p) ==
  /\ pc[p] = "post"
  /\ \/ /\ fillPosts > 0 /\ Go(p, Over(p)) /\ UNCHANGED <<pot, fillPosts, tries>>
     \/ /\ fillPosts = 0 /\ pot >= Q
        /\ pot' = pot - Q /\ fillPosts' = fillPosts + 1 /\ Go(p, Over(p)) /\ UNCHANGED tries
     \/ /\ fillPosts = 0 /\ (p /= "SW" \/ pot < Q) /\ Throw(p, "row") /\ UNCHANGED <<pot, fillPosts>>
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, released, booked, status, leftCol, lock, sumRead, amt>>
Redeliver == /\ pc["FC"] = "done" /\ tries["FC"] < R
             /\ tries' = [tries EXCEPT !["FC"] = @ + 1] /\ Go("FC", "row")
             /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                            booked, status, leftCol, lock, sumRead, amt>>
CrashS == /\ pc["S"] \in {"row", "post"} /\ Go("S", "dead")
          /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                         booked, status, leftCol, lock, sumRead, amt, tries>>

\* ---- the sweep (fill-booking.ts sweepUnbookedFills): pay a fill written but not paid, through the settle path
\* the bus runs (settleFillEvent); then retryHeldCloses: finalize an open order the engine already took off, every
\* fill paid, from its stored engine_left_qty. It runs again on its schedule, however often a run fails. It reads
\* only fills and orders older than POST_IN_FLIGHT_BOUND_SECONDS; the model has no clock, so it runs once every
\* other handler has stopped (Calm): the bus has delivered or given up, and every request has ended. ----
Calm == \A p \in Procs \ {"SW"} : \/ pc[p] \in Ends
                                   \/ (pc[p] = "wait" /\ ~(p \in {"S", "FC"} /\ printed) /\ ~(p = "CC" /\ engCancelled))
SwPay == /\ pc["SW"] = "sw_idle" /\ Calm /\ rows /\ fillPosts = 0 /\ Go("SW", "post")
         /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                        booked, status, leftCol, lock, sumRead, amt, tries>>
SwClose == /\ pc["SW"] = "sw_idle" /\ Calm /\ status = "open" /\ leftCol /= NULL /\ rows /\ fillPosts > 0
           /\ Go("SW", "fin_lock")
           /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                          booked, status, leftCol, lock, sumRead, amt, tries>>

\* ---- closers: the engine takes M off and reports what was left; the closer keeps it, then finalizes ----
EngineCancel(p) ==
  /\ p \in Paths /\ pc[p] = "engine_cancel"
  /\ IF book > 0 /\ ~engCancelled
     THEN /\ engCancelled' = TRUE /\ engLeft' = book /\ book' = 0 /\ Go(p, "write_left")
     ELSE /\ Go(p, "done") /\ UNCHANGED <<engCancelled, engLeft, book>>   \* a miss never releases
  /\ UNCHANGED <<printed, rows, pot, fillPosts, released, booked, status, leftCol, lock, sumRead, amt, tries>>
CCStart == /\ pc["CC"] = "wait" /\ engCancelled /\ Go("CC", "write_left")
           /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                          booked, status, leftCol, lock, sumRead, amt, tries>>
WriteLeft(p) == /\ pc[p] = "write_left"
                /\ leftCol' = (IF leftCol = NULL THEN engLeft ELSE leftCol) /\ Go(p, "fin_lock")
                /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                               booked, status, lock, sumRead, amt, tries>>

\* The remainder each closer hands finalize: a person's cancel and the sweep read the stored first answer, the
\* others pass the engine's answer or event they hold.
LeftOf(p) == IF p \in {"user", "SW"} THEN leftCol ELSE engLeft
\* Which closers pass it at all. Every one does; a broken variant takes some out.
Evidenced == Closers \cup {"CC", "SW"}

\* ---- finalize (holds.ts finalize) ----
FinLock(p) == /\ pc[p] = "fin_lock" /\ lock = "none"
              /\ IF status = "open" THEN /\ lock' = p /\ Go(p, "fin_guard")
                 ELSE /\ UNCHANGED lock /\ Go(p, Over(p))
              /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                             booked, status, leftCol, sumRead, amt, tries>>
\* A fill written but not yet paid by the ledger (fill-booking.ts assertFillsPaid, #12402).
Unpaid == rows /\ fillPosts = 0
FinGuard(p) ==                     \* refuses while fewer fills are written than the engine matched, or one is unpaid
  /\ pc[p] = "fin_guard"
  /\ LET engineFilled == qty - LeftOf(p)
         recorded     == IF rows THEN Q ELSE 0
     IN IF (p \in Evidenced /\ engineFilled > 0 /\ recorded < engineFilled) \/ Unpaid
        THEN /\ lock' = "none"
             /\ IF p = "CC" THEN Throw(p, "write_left") ELSE /\ Go(p, Over(p)) /\ UNCHANGED tries
        ELSE /\ Go(p, "fin_sum") /\ UNCHANGED <<lock, tries>>
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol, sumRead, amt>>
FinSum(p) == /\ pc[p] = "fin_sum" /\ sumRead' = [sumRead EXCEPT ![p] = IF rows THEN Q ELSE 0]
             /\ Go(p, "fin_pot")
             /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                            booked, status, leftCol, lock, amt, tries>>
FinPot(p) == /\ pc[p] = "fin_pot"
             /\ amt' = [amt EXCEPT ![p] = IF booked THEN released
                                          ELSE IF pot < H - sumRead[p] - aCol THEN pot ELSE H - sumRead[p] - aCol]
             /\ Go(p, "fin_post")
             /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                            booked, status, leftCol, lock, sumRead, tries>>
FinPost(p) ==
  /\ pc[p] = "fin_post"
  /\ IF amt[p] = 0 \/ booked THEN /\ Go(p, "fin_status") /\ UNCHANGED <<pot, released, booked, lock, tries>>
     ELSE IF amt[p] <= pot
          THEN /\ pot' = pot - amt[p] /\ released' = amt[p] /\ booked' = TRUE
               /\ Go(p, "fin_status") /\ UNCHANGED <<lock, tries>>
          ELSE /\ lock' = "none" /\ Throw(p, "write_left") /\ UNCHANGED <<pot, released, booked>>
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, fillPosts, status, leftCol, sumRead, amt>>
FinStatus(p) == /\ pc[p] = "fin_status" /\ status' = "cancelled" /\ lock' = "none" /\ Go(p, Over(p))
                /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                               booked, leftCol, sumRead, amt, tries>>
CrashFin(p) ==
  /\ pc[p] \in {"fin_guard", "fin_sum", "fin_pot", "fin_post", "fin_status"}
  /\ lock' = "none"
  /\ CASE p = "CC" -> Throw(p, "write_left")
       [] p = "SW" -> /\ Go(p, "sw_idle") /\ UNCHANGED tries
       [] OTHER -> /\ Go(p, "dead") /\ UNCHANGED tries
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol, sumRead, amt>>

\* ---- a native amend that lowers M's quantity by D (order-change.ts amendOrder, then applyNativeAmendHold) ----
\* Every amend step leaves the rest of the model as it is, but for what it names.
others == <<printed, engCancelled, engLeft, rows, fillPosts, released, booked, status, leftCol, sumRead, tries,
            aRetried>>
\* listOrders: M must still rest on the book; its remaining is the amend's expected remaining.
AList == /\ pc["A"] = "a_list"
         /\ IF status = "open" /\ ~engCancelled /\ book > D
            THEN /\ aBefore' = book /\ Go("A", "a_read") ELSE /\ Go("A", "done") /\ UNCHANGED aBefore
         /\ UNCHANGED <<book, pot, lock, amt, qty, aPosted, aCol, aCommitted, aTarget>> /\ UNCHANGED others
\* committedFillQty, then isAmendAheadOfFill: the engine executed qty - remaining; fewer written refuses.
AheadOfFill(committed) == qty - aBefore > 0 /\ committed < qty - aBefore
ARead == /\ pc["A"] = "a_read"
         /\ aCommitted' = (IF rows THEN Q ELSE 0) /\ aTarget' = aBefore - D
         /\ IF AheadOfFill(aCommitted') THEN Go("A", "done") ELSE Go("A", "a_engine")
         /\ UNCHANGED <<book, pot, lock, amt, qty, aPosted, aCol, aBefore>> /\ UNCHANGED others
\* matching.amend with expectedRemaining: the engine takes it only if nothing matched since the list.
AEngine == /\ pc["A"] = "a_engine"
           /\ IF ~engCancelled /\ book = aBefore THEN /\ book' = aTarget /\ Go("A", "a_tx1")
              ELSE /\ Go("A", "done") /\ UNCHANGED book
           /\ UNCHANGED <<pot, lock, amt, avars>> /\ UNCHANGED others
\* The first transaction, whole under the row lock: the fill check again, then qty = committedBefore + new remaining.
ATx1 == /\ pc["A"] = "a_tx1" /\ lock = "none"
        /\ IF status /= "open" THEN /\ Go("A", "done") /\ UNCHANGED qty
           ELSE IF AheadOfFill(IF rows THEN Q ELSE 0) THEN /\ Go("A", "failed") /\ UNCHANGED qty
           ELSE /\ qty' = aCommitted + aTarget /\ Go("A", "a_lock")
        /\ UNCHANGED <<book, pot, lock, amt, aPosted, aCol, aBefore, aCommitted, aTarget>> /\ UNCHANGED others
\* The second transaction: lock, release (hold - fills - amend_released) - hold for (qty - fills), record it.
ALock == /\ pc["A"] = "a_lock" /\ lock = "none"
         /\ IF status = "open" THEN /\ lock' = "A" /\ Go("A", "a_sum") ELSE /\ UNCHANGED lock /\ Go("A", "done")
         /\ UNCHANGED <<book, pot, amt, avars>> /\ UNCHANGED others
ASum == /\ pc["A"] = "a_sum"
        /\ LET committed == IF rows THEN Q ELSE 0
               required  == IF qty > committed THEN qty - committed ELSE 0
               leftover  == H - committed - aCol
           IN IF leftover < required
              THEN /\ lock' = "none" /\ Go("A", "failed") /\ UNCHANGED amt
              ELSE /\ amt' = [amt EXCEPT !["A"] = leftover - required] /\ Go("A", "a_post") /\ UNCHANGED lock
        /\ UNCHANGED <<book, pot, avars>> /\ UNCHANGED others
APost == /\ pc["A"] = "a_post"
         /\ IF amt["A"] <= 0 THEN /\ lock' = "none" /\ Go("A", "done") /\ UNCHANGED <<pot, aPosted>>
            ELSE IF aPosted > 0 THEN /\ Go("A", "a_col") /\ UNCHANGED <<lock, pot, aPosted>>
            ELSE IF amt["A"] <= pot THEN /\ pot' = pot - amt["A"] /\ aPosted' = amt["A"] /\ Go("A", "a_col") /\ UNCHANGED lock
            ELSE /\ lock' = "none" /\ Go("A", "failed") /\ UNCHANGED <<pot, aPosted>>
         /\ UNCHANGED <<book, amt, qty, aCol, aBefore, aCommitted, aTarget>> /\ UNCHANGED others
ACol == /\ pc["A"] = "a_col" /\ aCol' = aPosted /\ lock' = "none" /\ Go("A", "done")
        /\ UNCHANGED <<book, pot, amt, qty, aPosted, aBefore, aCommitted, aTarget>> /\ UNCHANGED others
\* A crash inside the second transaction rolls back amend_released; a release already posted stays at the ledger.
\* The person may retry the same amend once (a_retry); after that the amend is dead.
CrashA == /\ pc["A"] \in {"a_sum", "a_post", "a_col"} /\ lock' = "none"
          /\ IF aRetried THEN Go("A", "dead") ELSE Go("A", "a_retry")
          /\ UNCHANGED <<book, pot, amt, avars>> /\ UNCHANGED others
\* The retry: amendOrder lists M again; with the engine's remaining already the amend's target and no fill ahead,
\* it is IDEMPOTENT_RETRY and runs applyNativeAmendHold again: its first transaction is skipped (engine_version
\* is already the amend's), its second releases under the same key, and a release already booked there is read
\* back (bookedAmendReleasesThrough) into amend_released, never posted again (APost's aPosted > 0 branch).
ARetry == /\ pc["A"] = "a_retry" /\ aRetried' = TRUE
          /\ IF status = "open" /\ ~engCancelled /\ book = aTarget /\ ~AheadOfFill(IF rows THEN Q ELSE 0)
             THEN Go("A", "a_lock") ELSE Go("A", "done")
          /\ UNCHANGED <<book, pot, lock, amt, qty, aPosted, aCol, aBefore, aCommitted, aTarget>>
          /\ UNCHANGED <<printed, engCancelled, engLeft, rows, fillPosts, released, booked, status, leftCol, sumRead, tries>>
AmendNext == AList \/ ARead \/ AEngine \/ ATx1 \/ ALock \/ ASum \/ APost \/ ACol \/ CrashA \/ ARetry

Next == \/ /\ \/ Match \/ CrashS \/ Redeliver \/ CCStart \/ SwPay \/ SwClose
              \/ \E p \in Procs : \/ SettleStart(p) \/ SettleRow(p) \/ SettlePost(p)
                                  \/ EngineCancel(p) \/ WriteLeft(p) \/ FinLock(p) \/ FinGuard(p)
                                  \/ FinSum(p) \/ FinPot(p) \/ FinPost(p) \/ FinStatus(p) \/ CrashFin(p)
           /\ UNCHANGED avars
        \/ ("A" \in Procs /\ AmendNext)
Spec == Init /\ [][Next]_vars

\* ---- the rules ----
Owed            == IF printed /\ fillPosts = 0 THEN Q ELSE 0
Conservation    == pot + released + aPosted + fillPosts * Q = H
PaysOnce        == fillPosts <= 1
NoReleaseOfOwed == released + aPosted <= H - (IF printed THEN Q ELSE 0)
HoldCoversBook  == pot >= book + Owed
Quiet == \A p \in Procs : \/ pc[p] \in Ends
                          \/ (pc[p] = "wait" /\ ~ENABLED (SettleStart(p) \/ CCStart))
                          \/ (pc[p] = "sw_idle" /\ ~ENABLED (SwPay \/ SwClose))
EveryFillPaid   == Quiet => (printed => fillPosts = 1)
\* Once all is quiet, an order the engine took off with a fill written is closed: its hold is not left behind.
HeldCloseFinished == Quiet => ((engCancelled /\ rows) => status = "cancelled")
=============================================================================
