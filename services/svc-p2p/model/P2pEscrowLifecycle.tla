----------------------- MODULE P2pEscrowLifecycle -----------------------
\* Models P2P escrow state transitions: created -> escrowed -> fiat_sent -> released | disputed -> released/cancelled
\* Code: services/svc-p2p/src/p2p-service.ts (ensureEscrowed, advanceToEscrowed, markFiatSent, releaseForSeller, cancelTrade)
EXTENDS Integers
CONSTANTS AllowCancelAfterFiatSent

ASSUME AllowCancelAfterFiatSent \in BOOLEAN

VARIABLES
  status,
  sellerAvail,
  escrowPot,
  buyerAvail,
  fiatSent,
  disputed,
  releaseCount,
  refundCount

vars == <<status, sellerAvail, escrowPot, buyerAvail, fiatSent, disputed, releaseCount, refundCount>>

Init ==
  /\ status = "created"
  /\ sellerAvail = 1
  /\ escrowPot = 0
  /\ buyerAvail = 0
  /\ fiatSent = FALSE
  /\ disputed = FALSE
  /\ releaseCount = 0
  /\ refundCount = 0

LockEscrow ==
  /\ status = "created" /\ sellerAvail = 1
  /\ status' = "escrowed"
  /\ sellerAvail' = 0
  /\ escrowPot' = 1
  /\ UNCHANGED <<buyerAvail, fiatSent, disputed, releaseCount, refundCount>>

VoidUnfunded ==
  /\ status = "created" /\ escrowPot = 0
  /\ status' = "cancelled"
  /\ UNCHANGED <<sellerAvail, escrowPot, buyerAvail, fiatSent, disputed, releaseCount, refundCount>>

BuyerMarkFiatSent ==
  /\ status = "escrowed"
  /\ status' = "fiat_sent"
  /\ fiatSent' = TRUE
  /\ UNCHANGED <<sellerAvail, escrowPot, buyerAvail, disputed, releaseCount, refundCount>>

CancelBeforePaid ==
  /\ IF AllowCancelAfterFiatSent
     THEN status \in {"escrowed", "fiat_sent"}
     ELSE status = "escrowed"
  /\ escrowPot = 1
  /\ status' = "cancelled"
  /\ escrowPot' = 0
  /\ sellerAvail' = sellerAvail + 1
  /\ refundCount' = refundCount + 1
  /\ UNCHANGED <<buyerAvail, fiatSent, disputed, releaseCount>>

SellerReleaseEscrow ==
  /\ status = "fiat_sent" /\ escrowPot = 1
  /\ status' = "released"
  /\ escrowPot' = 0
  /\ buyerAvail' = buyerAvail + 1
  /\ releaseCount' = releaseCount + 1
  /\ UNCHANGED <<sellerAvail, fiatSent, disputed, refundCount>>

OpenDispute ==
  /\ status \in {"escrowed", "fiat_sent"}
  /\ status' = "disputed"
  /\ disputed' = TRUE
  /\ UNCHANGED <<sellerAvail, escrowPot, buyerAvail, fiatSent, releaseCount, refundCount>>

ModeratorResolveToBuyer ==
  /\ status = "disputed" /\ escrowPot = 1
  /\ status' = "released"
  /\ escrowPot' = 0
  /\ buyerAvail' = buyerAvail + 1
  /\ releaseCount' = releaseCount + 1
  /\ UNCHANGED <<sellerAvail, fiatSent, disputed, refundCount>>

ModeratorResolveToSeller ==
  /\ status = "disputed" /\ escrowPot = 1
  /\ status' = "cancelled"
  /\ escrowPot' = 0
  /\ sellerAvail' = sellerAvail + 1
  /\ refundCount' = refundCount + 1
  /\ UNCHANGED <<buyerAvail, fiatSent, disputed, releaseCount>>

Done ==
  /\ status \in {"released", "cancelled"}
  /\ UNCHANGED vars

Next ==
  \/ LockEscrow \/ VoidUnfunded \/ BuyerMarkFiatSent
  \/ CancelBeforePaid \/ SellerReleaseEscrow \/ OpenDispute
  \/ ModeratorResolveToBuyer \/ ModeratorResolveToSeller \/ Done

Spec == Init /\ [][Next]_vars

EscrowConservation == sellerAvail + escrowPot + buyerAvail = 1
NoDoubleReleaseOrRefund == releaseCount + refundCount <= 1
NoFundsStrandedAtTerminal == status \in {"released", "cancelled"} => escrowPot = 0
NoCancelAfterFiatSent == (status = "cancelled") => (~fiatSent \/ disputed)
=============================================================================
