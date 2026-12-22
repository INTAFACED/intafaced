----------------------- MODULE P2pEscrowLifecycle -----------------------
\* Models P2P escrow state transitions including concurrent seller confirm read/commit
\* racing with openDispute, timeout sweeps, and DB ruling trigger enforcement.
\* Code: services/svc-p2p/src/{p2p-service.ts,state.ts}, services/svc-p2p/drizzle/20261218090000_p2p_contract_support_judge.sql
EXTENDS Integers
CONSTANTS AllowCancelAfterFiatSent, AllowReleaseOverDispute

ASSUME AllowCancelAfterFiatSent \in BOOLEAN /\ AllowReleaseOverDispute \in BOOLEAN

VARIABLES
  status,
  sellerAvail,
  escrowPot,
  buyerAvail,
  fiatSent,
  disputed,
  disputeOpen,
  sellerReadStatus,
  releaseCount,
  refundCount,
  releasedBySellerOverDispute

vars == <<status, sellerAvail, escrowPot, buyerAvail, fiatSent, disputed, disputeOpen,
          sellerReadStatus, releaseCount, refundCount, releasedBySellerOverDispute>>

Init ==
  /\ status = "created"
  /\ sellerAvail = 1
  /\ escrowPot = 0
  /\ buyerAvail = 0
  /\ fiatSent = FALSE
  /\ disputed = FALSE
  /\ disputeOpen = FALSE
  /\ sellerReadStatus = "none"
  /\ releaseCount = 0
  /\ refundCount = 0
  /\ releasedBySellerOverDispute = FALSE

LockEscrow ==
  /\ status = "created" /\ sellerAvail = 1
  /\ status' = "escrowed"
  /\ sellerAvail' = 0
  /\ escrowPot' = 1
  /\ UNCHANGED <<buyerAvail, fiatSent, disputed, disputeOpen, sellerReadStatus,
                 releaseCount, refundCount, releasedBySellerOverDispute>>

VoidUnfunded ==
  /\ status = "created" /\ escrowPot = 0
  /\ status' = "cancelled"
  /\ UNCHANGED <<sellerAvail, escrowPot, buyerAvail, fiatSent, disputed, disputeOpen,
                 sellerReadStatus, releaseCount, refundCount, releasedBySellerOverDispute>>

BuyerMarkFiatSent ==
  /\ status = "escrowed"
  /\ status' = "fiat_sent"
  /\ fiatSent' = TRUE
  /\ UNCHANGED <<sellerAvail, escrowPot, buyerAvail, disputed, disputeOpen, sellerReadStatus,
                 releaseCount, refundCount, releasedBySellerOverDispute>>

CancelBeforePaid ==
  /\ IF AllowCancelAfterFiatSent
     THEN status \in {"escrowed", "fiat_sent"}
     ELSE status = "escrowed"
  /\ escrowPot = 1
  /\ status' = "cancelled"
  /\ escrowPot' = 0
  /\ sellerAvail' = sellerAvail + 1
  /\ refundCount' = refundCount + 1
  /\ UNCHANGED <<buyerAvail, fiatSent, disputed, disputeOpen, sellerReadStatus,
                 releaseCount, releasedBySellerOverDispute>>

\* Step 1 of confirmFiatReceived: unlocked getTrade snapshot before FOR UPDATE lock
SellerConfirmRead ==
  /\ sellerReadStatus = "none"
  /\ status = "fiat_sent"
  /\ sellerReadStatus' = status
  /\ UNCHANGED <<status, sellerAvail, escrowPot, buyerAvail, fiatSent, disputed, disputeOpen,
                 releaseCount, refundCount, releasedBySellerOverDispute>>

\* Step 2 of confirmFiatReceived: recordDecision under FOR UPDATE lock + DB trigger
SellerConfirmCommit ==
  /\ sellerReadStatus = "fiat_sent" /\ escrowPot = 1
  /\ IF status = "disputed"
     THEN IF AllowReleaseOverDispute
          THEN /\ status' = "released"
               /\ escrowPot' = 0
               /\ buyerAvail' = buyerAvail + 1
               /\ releaseCount' = releaseCount + 1
               /\ releasedBySellerOverDispute' = TRUE
               /\ sellerReadStatus' = "done"
          ELSE /\ sellerReadStatus' = "refused"
               /\ UNCHANGED <<status, escrowPot, buyerAvail, releaseCount, releasedBySellerOverDispute>>
     ELSE /\ status = "fiat_sent"
          /\ status' = "released"
          /\ escrowPot' = 0
          /\ buyerAvail' = buyerAvail + 1
          /\ releaseCount' = releaseCount + 1
          /\ sellerReadStatus' = "done"
          /\ UNCHANGED releasedBySellerOverDispute
  /\ UNCHANGED <<sellerAvail, fiatSent, disputed, disputeOpen, refundCount>>

OpenDispute ==
  /\ status \in {"escrowed", "fiat_sent"}
  /\ status' = "disputed"
  /\ disputed' = TRUE
  /\ disputeOpen' = TRUE
  /\ UNCHANGED <<sellerAvail, escrowPot, buyerAvail, fiatSent, sellerReadStatus,
                 releaseCount, refundCount, releasedBySellerOverDispute>>

ModeratorResolveToBuyer ==
  /\ status = "disputed" /\ disputeOpen /\ escrowPot = 1
  /\ status' = "released"
  /\ disputeOpen' = FALSE
  /\ escrowPot' = 0
  /\ buyerAvail' = buyerAvail + 1
  /\ releaseCount' = releaseCount + 1
  /\ UNCHANGED <<sellerAvail, fiatSent, disputed, sellerReadStatus, refundCount, releasedBySellerOverDispute>>

ModeratorResolveToSeller ==
  /\ status = "disputed" /\ disputeOpen /\ escrowPot = 1
  /\ status' = "cancelled"
  /\ disputeOpen' = FALSE
  /\ escrowPot' = 0
  /\ sellerAvail' = sellerAvail + 1
  /\ refundCount' = refundCount + 1
  /\ UNCHANGED <<buyerAvail, fiatSent, disputed, sellerReadStatus, releaseCount, releasedBySellerOverDispute>>

Done ==
  /\ status \in {"released", "cancelled"}
  /\ UNCHANGED vars

Next ==
  \/ LockEscrow \/ VoidUnfunded \/ BuyerMarkFiatSent
  \/ CancelBeforePaid \/ SellerConfirmRead \/ SellerConfirmCommit \/ OpenDispute
  \/ ModeratorResolveToBuyer \/ ModeratorResolveToSeller \/ Done

Spec == Init /\ [][Next]_vars

EscrowConservation == sellerAvail + escrowPot + buyerAvail = 1
NoDoubleReleaseOrRefund == releaseCount + refundCount <= 1
NoFundsStrandedAtTerminal == status \in {"released", "cancelled"} => escrowPot = 0
NoCancelAfterFiatSent == (status = "cancelled") => (~fiatSent \/ disputed)
DisputedTradeOnlyModeratorResolves == ~releasedBySellerOverDispute /\ (status \in {"released", "cancelled"} => ~disputeOpen)
=============================================================================
