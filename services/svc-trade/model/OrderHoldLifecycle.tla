------------------------ MODULE OrderHoldLifecycle ------------------------
\* Models concurrent order hold -> partial fills -> native amend-down -> cancel -> ledger release
\* Code: services/svc-trade/src/spot/trade-service/{holds.ts,hold-release.ts,fills.ts,order-change.ts,fill-booking.ts}
EXTENDS Integers
CONSTANTS H, Q1, Q2, CancelSkipsFillGuard, AmendSkipsBookGuard

ASSUME
  /\ H = 3 /\ Q1 = 1 /\ Q2 = 1
  /\ CancelSkipsFillGuard \in BOOLEAN
  /\ AmendSkipsBookGuard \in BOOLEAN

VARIABLES
  bookQty,
  fill1Matched, fill2Matched,
  fill1Row, fill2Row,
  fill1Paid, fill2Paid,
  amended,
  engCancelled, engLeft,
  holdPot, released,
  status

vars == <<bookQty, fill1Matched, fill2Matched, fill1Row, fill2Row,
          fill1Paid, fill2Paid, amended, engCancelled, engLeft,
          holdPot, released, status>>

Init ==
  /\ bookQty = H
  /\ fill1Matched = FALSE /\ fill2Matched = FALSE
  /\ fill1Row = FALSE /\ fill2Row = FALSE
  /\ fill1Paid = 0 /\ fill2Paid = 0
  /\ amended = FALSE
  /\ engCancelled = FALSE /\ engLeft = 0
  /\ holdPot = H /\ released = 0
  /\ status = "open"

MatchFill1 ==
  /\ ~fill1Matched /\ ~engCancelled /\ bookQty >= Q1
  /\ fill1Matched' = TRUE
  /\ bookQty' = bookQty - Q1
  /\ UNCHANGED <<fill2Matched, fill1Row, fill2Row, fill1Paid, fill2Paid,
                 amended, engCancelled, engLeft, holdPot, released, status>>

MatchFill2 ==
  /\ fill1Matched /\ ~fill2Matched /\ ~engCancelled /\ bookQty >= Q2
  /\ fill2Matched' = TRUE
  /\ bookQty' = bookQty - Q2
  /\ UNCHANGED <<fill1Matched, fill1Row, fill2Row, fill1Paid, fill2Paid,
                 amended, engCancelled, engLeft, holdPot, released, status>>

WriteFill1Row ==
  /\ fill1Matched /\ ~fill1Row
  /\ fill1Row' = TRUE
  /\ UNCHANGED <<bookQty, fill1Matched, fill2Matched, fill2Row, fill1Paid, fill2Paid,
                 amended, engCancelled, engLeft, holdPot, released, status>>

WriteFill2Row ==
  /\ fill2Matched /\ ~fill2Row
  /\ fill2Row' = TRUE
  /\ UNCHANGED <<bookQty, fill1Matched, fill2Matched, fill1Row, fill1Paid, fill2Paid,
                 amended, engCancelled, engLeft, holdPot, released, status>>

PayFill1 ==
  /\ fill1Row /\ fill1Paid = 0 /\ holdPot >= Q1
  /\ holdPot' = holdPot - Q1
  /\ fill1Paid' = 1
  /\ UNCHANGED <<bookQty, fill1Matched, fill2Matched, fill1Row, fill2Row, fill2Paid,
                 amended, engCancelled, engLeft, released, status>>

PayFill2 ==
  /\ fill2Row /\ fill2Paid = 0 /\ holdPot >= Q2
  /\ holdPot' = holdPot - Q2
  /\ fill2Paid' = 1
  /\ UNCHANGED <<bookQty, fill1Matched, fill2Matched, fill1Row, fill2Row, fill1Paid,
                 amended, engCancelled, engLeft, released, status>>

RedeliverFill1 ==
  /\ fill1Paid = 1
  /\ UNCHANGED vars

\* Native amend-down lowers resting book quantity by 1 and releases 1 from holdPot
AmendOrderDown ==
  /\ ~amended /\ ~engCancelled /\ status = "open"
  /\ IF AmendSkipsBookGuard
     THEN /\ holdPot >= 1
          /\ amended' = TRUE
          /\ holdPot' = holdPot - 1
          /\ released' = released + 1
          /\ UNCHANGED bookQty
     ELSE /\ bookQty >= 1 /\ holdPot >= 1
          /\ amended' = TRUE
          /\ bookQty' = bookQty - 1
          /\ holdPot' = holdPot - 1
          /\ released' = released + 1
  /\ UNCHANGED <<fill1Matched, fill2Matched, fill1Row, fill2Row, fill1Paid, fill2Paid,
                 engCancelled, engLeft, status>>

EngineCancel ==
  /\ ~engCancelled /\ bookQty > 0
  /\ engCancelled' = TRUE
  /\ engLeft' = bookQty
  /\ bookQty' = 0
  /\ UNCHANGED <<fill1Matched, fill2Matched, fill1Row, fill2Row, fill1Paid, fill2Paid,
                 amended, holdPot, released, status>>

RecordedFilled == (IF fill1Row THEN Q1 ELSE 0) + (IF fill2Row THEN Q2 ELSE 0)
PaidFilled == fill1Paid * Q1 + fill2Paid * Q2
MatchedTotal == (IF fill1Matched THEN Q1 ELSE 0) + (IF fill2Matched THEN Q2 ELSE 0)
UnpaidFilled == MatchedTotal - PaidFilled
AmendedDrop == IF amended THEN 1 ELSE 0

FinalizeRelease ==
  /\ status = "open"
  /\ engCancelled
  /\ LET engineFilled == H - AmendedDrop - engLeft
         allFillsRecorded == RecordedFilled >= engineFilled
         allFillsPaid == RecordedFilled = PaidFilled
         releaseAmt == H - RecordedFilled - released
     IN IF CancelSkipsFillGuard
        THEN /\ releaseAmt > 0 /\ holdPot >= releaseAmt
             /\ holdPot' = holdPot - releaseAmt
             /\ released' = released + releaseAmt
             /\ status' = "closed"
        ELSE /\ allFillsRecorded /\ allFillsPaid
             /\ releaseAmt <= holdPot
             /\ holdPot' = holdPot - releaseAmt
             /\ released' = released + releaseAmt
             /\ status' = "closed"
  /\ UNCHANGED <<bookQty, fill1Matched, fill2Matched, fill1Row, fill2Row,
                 fill1Paid, fill2Paid, amended, engCancelled, engLeft>>

Done ==
  /\ status = "closed"
  /\ UNCHANGED vars

Next ==
  \/ MatchFill1 \/ MatchFill2
  \/ WriteFill1Row \/ WriteFill2Row
  \/ PayFill1 \/ PayFill2 \/ RedeliverFill1
  \/ AmendOrderDown
  \/ EngineCancel \/ FinalizeRelease \/ Done

Spec == Init /\ [][Next]_vars

Quiet ==
  /\ (~fill1Matched \/ fill1Paid = 1)
  /\ (~fill2Matched \/ fill2Paid = 1)
  /\ (engCancelled => status = "closed")

HoldConservation == holdPot + PaidFilled + released = H
FillPaidAtMostOnce == fill1Paid <= 1 /\ fill2Paid <= 1
NoReleaseAheadOfFill == released <= H - MatchedTotal
HoldCoversBookAndUnpaid == holdPot >= bookQty + UnpaidFilled
NoLeakedHoldWhenClosed == (status = "closed" /\ Quiet) => holdPot = 0
=============================================================================
