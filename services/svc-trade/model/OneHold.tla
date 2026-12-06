---------------------------- MODULE OneHold ----------------------------
\* One resting order M with a hold of H, one fill of Q against it, and every path that closes M's hold or
\* lowers it: the closers, the sweep that pays a fill written but not paid and retries the close it held up,
\* and a quantity-down amend.
\* What it checks: money held for an order is never released while the engine has matched part of that
\* order and that fill is not yet settled (#8560), nor while the engine still rests that part of the order,
\* the hold is conserved, a fill is paid once, an order closes only once its fills are paid (#12402), and once
\* everything has gone quiet every fill is paid and an order the engine took off with a fill written is closed.
\* What it covers, and the commit it was last confirmed at: COVERS.md beside this file.
\* The price is 1: a quantity of q holds q.
EXTENDS Integers
CONSTANTS H, Q, R, Paths, Amend   \* hold, fill qty, redelivery budget, closers in play, an amend in play
Closers == {"user", "mass", "stp", "expiry", "sweep"}
\*   user   a person's cancel                       order-change.ts cancelOrder
\*   mass   "cancel all" on one market               order-change.ts massCancelOrders
\*   stp    a self-trade pull in a submit's answer   fills.ts settleOutcome
\*   expiry an IOC/market remainder or an expiry     ioc-place.ts, gtd-gtt-place.ts, option-place.ts
\*   sweep  the operator's reconcile of a live order reconcile.ts reconcileOrder
ASSUME Q > 0 /\ Q < H /\ R >= 1 /\ Paths \subseteq Closers /\ Amend \in BOOLEAN

Procs == {"S", "FC", "CC", "SW"} \cup Paths \cup (IF Amend THEN {"A"} ELSE {})
                                        \* S the taker's inline settle (fills.ts applySubmitResult);
                                        \* FC the fill consumer (events.ts settleFillEvent);
                                        \* CC the cancel consumer (events.ts releaseOnCancelEvent);
                                        \* SW the sweep (fill-booking.ts sweepUnbookedFills, retryHeldCloses);
                                        \* A a quantity-down amend (order-change.ts amendOrder, applyNativeAmendHold)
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
  qty,          \* trade.orders.qty (an amend lowers it)
  amendRel,     \* trade.orders.amend_released
  amendPosted,  \* the amount booked under order.release:<id>:<version>, the amend's release key
  lock,         \* holder of SELECT ... FOR UPDATE on M's row          (holds.ts finalize, applyNativeAmendHold)
  pc, sumRead, amt, tries,
  aBefore, aCommitted, aRetried  \* the amend's engine remainder and written fills when it listed M; its one retry

vars == <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked,
          status, leftCol, qty, amendRel, amendPosted, lock, pc, sumRead, amt, tries, aBefore, aCommitted, aRetried>>
amendVars == <<qty, amendRel, amendPosted, aBefore, aCommitted, aRetried>>

Start(p) == CASE p \in {"S", "FC", "CC"} -> "wait"
              [] p = "SW" -> "sw_idle"
              [] p = "A" -> "a_list"
              [] OTHER -> "engine_cancel"

Init == /\ book = H /\ printed = FALSE /\ engCancelled = FALSE /\ engLeft = 0
        /\ rows = FALSE /\ pot = H /\ fillPosts = 0 /\ released = 0 /\ booked = FALSE
        /\ status = "open" /\ leftCol = NULL /\ qty = H /\ amendRel = 0 /\ amendPosted = 0 /\ lock = "none"
        /\ pc = [p \in Procs |-> Start(p)] /\ sumRead = [p \in Procs |-> 0]
        /\ amt = [p \in Procs |-> 0] /\ tries = [p \in Procs |-> 0]
        /\ aBefore = 0 /\ aCommitted = 0 /\ aRetried = FALSE

Go(p, l) == pc' = [pc EXCEPT ![p] = l]
\* Where a step that ends a handler goes: the sweep goes back to wait for its next run.
Over(p) == IF p = "SW" THEN "sw_idle" ELSE "done"
Written == IF rows THEN Q ELSE 0

\* ---- the engine (one serial book per market) ----
Match == /\ ~printed /\ ~engCancelled /\ book >= Q
         /\ printed' = TRUE /\ book' = book - Q
         /\ UNCHANGED <<engCancelled, engLeft, rows, pot, fillPosts, released, booked,
                        status, leftCol, lock, pc, sumRead, amt, tries, amendVars>>

\* ---- a handler throws: a consumer is redelivered, the sweep runs again later, a request just fails ----
Throw(p, retryAt) ==
  IF p \in {"FC", "CC"} /\ tries[p] < R
  THEN /\ tries' = [tries EXCEPT ![p] = @ + 1] /\ Go(p, retryAt)
  ELSE /\ UNCHANGED tries
       /\ Go(p, CASE p \in {"FC", "CC"} -> "parked" [] p = "SW" -> "sw_idle" [] OTHER -> "failed")

\* ---- settle: S, FC and the sweep (fills.ts settleFill) ----
SettleStart(p) == /\ p \in {"S", "FC"} /\ pc[p] = "wait" /\ printed /\ Go(p, "row")
                  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                                 booked, status, leftCol, lock, sumRead, amt, tries, amendVars>>
SettleRow(p) == /\ pc[p] = "row" /\ rows' = TRUE /\ Go(p, "post")
                /\ UNCHANGED <<book, printed, engCancelled, engLeft, pot, fillPosts, released,
                               booked, status, leftCol, lock, sumRead, amt, tries, amendVars>>
\* The fill's post: booked already, a no-op under its key; else the ledger posts it, or refuses it for now (a
\* transient refusal: the handler throws; the sweep's later run is not refused again), or refuses it because the hold
\* cannot cover it.
SettlePost(p) ==
  /\ pc[p] = "post"
  /\ \/ /\ fillPosts > 0 /\ Go(p, Over(p)) /\ UNCHANGED <<pot, fillPosts, tries>>
     \/ /\ fillPosts = 0 /\ pot >= Q
        /\ pot' = pot - Q /\ fillPosts' = fillPosts + 1 /\ Go(p, Over(p)) /\ UNCHANGED tries
     \/ /\ fillPosts = 0 /\ (p /= "SW" \/ pot < Q) /\ Throw(p, "row") /\ UNCHANGED <<pot, fillPosts>>
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, released, booked, status, leftCol, lock, sumRead, amt,
                 amendVars>>
Redeliver == /\ pc["FC"] = "done" /\ tries["FC"] < R
             /\ tries' = [tries EXCEPT !["FC"] = @ + 1] /\ Go("FC", "row")
             /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                            booked, status, leftCol, lock, sumRead, amt, amendVars>>
CrashS == /\ pc["S"] \in {"row", "post"} /\ Go("S", "dead")
          /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                         booked, status, leftCol, lock, sumRead, amt, tries, amendVars>>

\* ---- the sweep (fill-booking.ts sweepUnbookedFills): pay a fill written but not paid, through the settle path
\* the bus runs; then retryHeldCloses: close an open order with fills, every one paid, the engine already took off,
\* from its stored engine_left_qty. It runs again on its schedule, however often a run fails. It reads only fills and
\* orders older than POST_IN_FLIGHT_BOUND_SECONDS; the model has no clock, so it runs once every other handler has
\* stopped (Calm): the bus has delivered or given up, and every request has ended. ----
Calm == \A p \in Procs \ {"SW"} : \/ pc[p] \in Ends
                                   \/ (pc[p] = "wait" /\ ~(p \in {"S", "FC"} /\ printed) /\ ~(p = "CC" /\ engCancelled))
SwPay == /\ pc["SW"] = "sw_idle" /\ Calm /\ rows /\ fillPosts = 0 /\ Go("SW", "post")
         /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                        booked, status, leftCol, lock, sumRead, amt, tries, amendVars>>
SwClose == /\ pc["SW"] = "sw_idle" /\ Calm /\ status = "open" /\ leftCol /= NULL /\ rows /\ fillPosts > 0
           /\ Go("SW", "fin_lock")
           /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                          booked, status, leftCol, lock, sumRead, amt, tries, amendVars>>

\* ---- closers: the engine takes M off and reports what was left; the closer keeps it, then finalizes ----
EngineCancel(p) ==
  /\ p \in Paths /\ pc[p] = "engine_cancel"
  /\ IF book > 0 /\ ~engCancelled
     THEN /\ engCancelled' = TRUE /\ engLeft' = book /\ book' = 0 /\ Go(p, "write_left")
     ELSE /\ Go(p, "done") /\ UNCHANGED <<engCancelled, engLeft, book>>   \* a miss never releases
  /\ UNCHANGED <<printed, rows, pot, fillPosts, released, booked, status, leftCol, lock, sumRead, amt, tries,
                 amendVars>>
CCStart == /\ pc["CC"] = "wait" /\ engCancelled /\ Go("CC", "write_left")
           /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                          booked, status, leftCol, lock, sumRead, amt, tries, amendVars>>
WriteLeft(p) == /\ pc[p] = "write_left"
                /\ leftCol' = (IF leftCol = NULL THEN engLeft ELSE leftCol) /\ Go(p, "fin_lock")
                /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                               booked, status, lock, sumRead, amt, tries, amendVars>>

\* The remainder each closer hands finalize: a person's cancel and the sweep read the stored first answer, the
\* others pass the engine's answer or event they hold.
LeftOf(p) == IF p \in {"user", "SW"} THEN leftCol ELSE engLeft
\* Which closers pass it at all. Every one does; a broken variant takes some out.
Evidenced == Closers \cup {"CC", "SW"}

\* A finalize that refuses: the lock goes, the cancel consumer is redelivered, the sweep waits for its next run.
Refuse(p) == /\ lock' = "none"
             /\ IF p = "CC" THEN Throw(p, "write_left") ELSE /\ Go(p, Over(p)) /\ UNCHANGED tries

\* ---- finalize (holds.ts finalize) ----
FinLock(p) == /\ pc[p] = "fin_lock" /\ lock = "none"
              /\ IF status = "open" THEN /\ lock' = p /\ Go(p, "fin_guard")
                 ELSE /\ UNCHANGED lock /\ Go(p, Over(p))
              /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                             booked, status, leftCol, sumRead, amt, tries, amendVars>>
FinGuard(p) ==                     \* refuses while fewer fills are written than the engine matched
  /\ pc[p] = "fin_guard"
  /\ LET engineFilled == qty - LeftOf(p)
     IN IF p \in Evidenced /\ engineFilled > 0 /\ Written < engineFilled
        THEN Refuse(p)
        ELSE /\ Go(p, "fin_paid") /\ UNCHANGED <<lock, tries>>
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol, sumRead,
                 amt, amendVars>>
FinPaid(p) ==                      \* assertFillsPaid: refuses while a written fill is not booked on the ledger
  /\ pc[p] = "fin_paid"
  /\ IF rows /\ fillPosts = 0
     THEN Refuse(p)
     ELSE /\ Go(p, "fin_sum") /\ UNCHANGED <<lock, tries>>
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol, sumRead,
                 amt, amendVars>>
FinSum(p) == /\ pc[p] = "fin_sum" /\ sumRead' = [sumRead EXCEPT ![p] = Written]
             /\ Go(p, "fin_pot")
             /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                            booked, status, leftCol, lock, amt, tries, amendVars>>
\* remainingHold is hold - fills - amend_released (order-holds.ts holdLeft), capped by the hold account.
FinPot(p) == /\ pc[p] = "fin_pot"
             /\ amt' = [amt EXCEPT ![p] = IF booked THEN released
                                          ELSE IF pot < H - sumRead[p] - amendRel THEN pot
                                          ELSE H - sumRead[p] - amendRel]
             /\ Go(p, "fin_post")
             /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                            booked, status, leftCol, lock, sumRead, tries, amendVars>>
FinPost(p) ==
  /\ pc[p] = "fin_post"
  /\ IF amt[p] <= 0 \/ booked THEN /\ Go(p, "fin_status") /\ UNCHANGED <<pot, released, booked, lock, tries>>
     ELSE IF amt[p] <= pot
          THEN /\ pot' = pot - amt[p] /\ released' = amt[p] /\ booked' = TRUE
               /\ Go(p, "fin_status") /\ UNCHANGED <<lock, tries>>
          ELSE /\ lock' = "none" /\ Throw(p, "write_left") /\ UNCHANGED <<pot, released, booked>>
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, fillPosts, status, leftCol, sumRead, amt, amendVars>>
FinStatus(p) == /\ pc[p] = "fin_status" /\ status' = "cancelled" /\ lock' = "none" /\ Go(p, Over(p))
                /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released,
                               booked, leftCol, sumRead, amt, tries, amendVars>>
CrashFin(p) ==
  /\ pc[p] \in {"fin_guard", "fin_paid", "fin_sum", "fin_pot", "fin_post", "fin_status"}
  /\ lock' = "none"
  /\ CASE p = "CC" -> Throw(p, "write_left")
       [] p = "SW" -> /\ Go(p, "sw_idle") /\ UNCHANGED tries
       [] OTHER -> /\ Go(p, "dead") /\ UNCHANGED tries
  /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol, sumRead,
                 amt, amendVars>>

\* ---- a quantity-down amend by one (order-change.ts amendOrder, then applyNativeAmendHold) ----
\* amendOrder: the engine's remainder from listOrders, the fills written (committedBefore), and isAmendAheadOfFill:
\* refuse while fewer fills are written than the engine executed.
AList == /\ pc["A"] = "a_list"
         /\ IF status = "open" /\ ~engCancelled /\ book > 1
               /\ ~(qty - book > 0 /\ Written < qty - book)
            THEN /\ aBefore' = book /\ aCommitted' = Written /\ Go("A", "a_engine")
            ELSE /\ Go("A", "done") /\ UNCHANGED <<aBefore, aCommitted>>
         /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol,
                        qty, amendRel, amendPosted, lock, sumRead, amt, tries, aRetried>>
\* matching.amend with the expected remainder: refused (remaining_mismatch, not found) when the book moved.
AEngine == /\ pc["A"] = "a_engine"
           /\ IF ~engCancelled /\ book = aBefore
              THEN /\ book' = book - 1 /\ Go("A", "a_qty")
              ELSE /\ Go("A", "done") /\ UNCHANGED book
           /\ UNCHANGED <<printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol,
                          amendVars, lock, sumRead, amt, tries>>
\* applyNativeAmendHold's first transaction, under the row lock: refuse while fewer fills are written than the
\* engine executed before the amend (trade.amend_ahead_of_fill); else qty = committedBefore + the new remainder.
AQty == /\ pc["A"] = "a_qty" /\ lock = "none"
        /\ IF status /= "open" THEN /\ Go("A", "done") /\ UNCHANGED qty
           ELSE IF qty - aBefore > 0 /\ Written < qty - aBefore THEN /\ Go("A", "done") /\ UNCHANGED qty
           ELSE /\ qty' = aCommitted + aBefore - 1 /\ Go("A", "a_lock")
        /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol,
                       amendRel, amendPosted, aBefore, aCommitted, aRetried, lock, sumRead, amt, tries>>
\* Its second transaction, under the row lock: release what is left of the hold over what the open quantity needs,
\* under order.release:<id>:<version>; a release already booked under that key is read back, never posted again.
ALock == /\ pc["A"] = "a_lock" /\ lock = "none"
         /\ IF status /= "open" THEN /\ Go("A", "done") /\ UNCHANGED lock
            ELSE /\ lock' = "A" /\ Go("A", "a_post")
         /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol,
                        amendVars, sumRead, amt, tries>>
AmendLeft == H - Written - amendRel                          \* remainingHold
AmendNeeds == IF qty > Written THEN qty - Written ELSE 0     \* holdFor(open qty)
APost == /\ pc["A"] = "a_post"
         /\ IF AmendLeft < AmendNeeds \/ AmendLeft - AmendNeeds <= 0
            THEN /\ lock' = "none" /\ Go("A", "done") /\ UNCHANGED amendPosted
            ELSE IF amendPosted > 0 THEN /\ Go("A", "a_row") /\ UNCHANGED <<amendPosted, lock>>
            ELSE IF AmendLeft - AmendNeeds <= pot
                 THEN /\ amendPosted' = AmendLeft - AmendNeeds /\ Go("A", "a_row") /\ UNCHANGED lock
                 ELSE /\ lock' = "none" /\ Go("A", "done") /\ UNCHANGED amendPosted   \* the ledger refuses
         /\ pot' = pot - (amendPosted' - amendPosted)
         /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, fillPosts, released, booked, status, leftCol,
                        qty, amendRel, aBefore, aCommitted, aRetried, sumRead, amt, tries>>
ARow == /\ pc["A"] = "a_row" /\ amendRel' = amendPosted /\ lock' = "none" /\ Go("A", "done")
        /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol,
                       qty, amendPosted, aBefore, aCommitted, aRetried, sumRead, amt, tries>>
\* It dies after the post, before amend_released is written (the transaction rolls back, the post stays); the
\* person's retry of the same amend (IDEMPOTENT_RETRY) runs applyNativeAmendHold again, once.
ACrash == /\ pc["A"] = "a_row" /\ lock' = "none"
          /\ IF ~aRetried THEN /\ aRetried' = TRUE /\ Go("A", "a_lock") ELSE /\ Go("A", "dead") /\ UNCHANGED aRetried
          /\ UNCHANGED <<book, printed, engCancelled, engLeft, rows, pot, fillPosts, released, booked, status, leftCol,
                         qty, amendRel, amendPosted, aBefore, aCommitted, sumRead, amt, tries>>

Next == \/ Match \/ CrashS \/ Redeliver \/ CCStart \/ SwPay \/ SwClose
        \/ ("A" \in Procs /\ (AList \/ AEngine \/ AQty \/ ALock \/ APost \/ ARow \/ ACrash))
        \/ \E p \in Procs : \/ SettleStart(p) \/ SettleRow(p) \/ SettlePost(p)
                            \/ EngineCancel(p) \/ WriteLeft(p) \/ FinLock(p) \/ FinGuard(p) \/ FinPaid(p)
                            \/ FinSum(p) \/ FinPot(p) \/ FinPost(p) \/ FinStatus(p) \/ CrashFin(p)
Spec == Init /\ [][Next]_vars

\* ---- the rules ----
Released        == released + amendPosted
Conservation    == pot + Released + fillPosts * Q = H
PaysOnce        == fillPosts <= 1
NoReleaseOfOwed == Released <= H - (IF printed THEN Q ELSE 0)
\* Nor while the engine still rests that part of the order: what rests on the book stays held.
NoReleaseOfResting == Released <= H - (IF printed THEN Q ELSE 0) - book
\* finalize closes an order only once every fill written for it is booked (assertFillsPaid).
PaidBeforeClose == status = "cancelled" => (rows => fillPosts = 1)
Quiet == \A p \in Procs : \/ pc[p] \in Ends
                          \/ (pc[p] = "wait" /\ ~ENABLED (SettleStart(p) \/ CCStart))
                          \/ (pc[p] = "sw_idle" /\ ~ENABLED (SwPay \/ SwClose))
EveryFillPaid   == Quiet => (printed => fillPosts = 1)
\* Once all is quiet, an order the engine took off with a fill written is closed: its hold is not left behind.
HeldCloseFinished == Quiet => ((engCancelled /\ rows) => status = "cancelled")
=============================================================================
