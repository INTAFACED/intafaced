-------------------- MODULE WithdrawalApprovalStepUp --------------------
\* Models withdrawal request -> fresh step-up auth -> dual approval -> idempotent rail dispatch
\* Code: services/svc-pay/src/{approval-bindings.ts,payout-dispatch.ts,payment-service/payouts.ts},
\*       services/svc-identity/src/auth/pay-step-up-grant.ts
EXTENDS Integers
CONSTANTS AllowStaleStepUpBypass

ASSUME AllowStaleStepUpBypass \in BOOLEAN

Payloads == {"p1", "p2"}

VARIABLES
  status,
  reqPayload,
  stepUpState,
  stepUpPayload,
  approvalState,
  approvedPayload,
  lockHeld,
  dispatched,
  dispatchCount,
  avail, held, paidOut

vars == <<status, reqPayload, stepUpState, stepUpPayload, approvalState,
          approvedPayload, lockHeld, dispatched, dispatchCount, avail, held, paidOut>>

Init ==
  /\ status = "requested"
  /\ reqPayload = "p1"
  /\ stepUpState = "none"
  /\ stepUpPayload = "none"
  /\ approvalState = "pending"
  /\ approvedPayload = "none"
  /\ lockHeld = FALSE
  /\ dispatched = FALSE
  /\ dispatchCount = 0
  /\ avail = 0 /\ held = 1 /\ paidOut = 0

IssueStepUp(p) ==
  /\ p \in Payloads
  /\ status \in {"requested", "approved"}
  /\ stepUpState \in {"none", "expired"}
  /\ stepUpState' = "fresh"
  /\ stepUpPayload' = p
  /\ UNCHANGED <<status, reqPayload, approvalState, approvedPayload, lockHeld,
                 dispatched, dispatchCount, avail, held, paidOut>>

ExpireStepUp ==
  /\ stepUpState = "fresh"
  /\ stepUpState' = "expired"
  /\ UNCHANGED <<status, reqPayload, stepUpPayload, approvalState, approvedPayload,
                 lockHeld, dispatched, dispatchCount, avail, held, paidOut>>

ApproveWithdrawal ==
  /\ status = "requested" /\ approvalState = "pending"
  /\ approvalState' = "approved"
  /\ approvedPayload' = reqPayload
  /\ status' = "approved"
  /\ UNCHANGED <<reqPayload, stepUpState, stepUpPayload, lockHeld,
                 dispatched, dispatchCount, avail, held, paidOut>>

CancelWithdrawal ==
  /\ status \in {"requested", "approved"} /\ ~lockHeld /\ ~dispatched
  /\ status' = "cancelled"
  /\ held' = 0 /\ avail' = 1
  /\ UNCHANGED <<reqPayload, stepUpState, stepUpPayload, approvalState, approvedPayload,
                 lockHeld, dispatched, dispatchCount, paidOut>>

AcquireDispatchLock ==
  /\ status = "approved" /\ ~lockHeld /\ ~dispatched
  /\ lockHeld' = TRUE
  /\ UNCHANGED <<status, reqPayload, stepUpState, stepUpPayload, approvalState,
                 approvedPayload, dispatched, dispatchCount, avail, held, paidOut>>

DispatchWithdrawal ==
  /\ lockHeld /\ status = "approved" /\ ~dispatched
  /\ approvalState = "approved" /\ approvedPayload = reqPayload
  /\ IF AllowStaleStepUpBypass
     THEN stepUpState \in {"fresh", "expired"}
     ELSE (stepUpState = "fresh" /\ stepUpPayload = reqPayload)
  /\ stepUpState' = "consumed"
  /\ dispatched' = TRUE
  /\ dispatchCount' = dispatchCount + 1
  /\ status' = "dispatched"
  /\ lockHeld' = FALSE
  /\ UNCHANGED <<reqPayload, stepUpPayload, approvalState, approvedPayload, avail, held, paidOut>>

RetryDispatchIdempotent ==
  /\ dispatched /\ status = "dispatched"
  /\ UNCHANGED vars

SettleWithdrawal ==
  /\ status = "dispatched" /\ dispatched /\ held = 1
  /\ status' = "settled"
  /\ held' = 0 /\ paidOut' = 1
  /\ UNCHANGED <<reqPayload, stepUpState, stepUpPayload, approvalState, approvedPayload,
                 lockHeld, dispatched, dispatchCount, avail>>

Done ==
  /\ status \in {"settled", "cancelled"}
  /\ UNCHANGED vars

Next ==
  \/ \E p \in Payloads : IssueStepUp(p)
  \/ ExpireStepUp
  \/ ApproveWithdrawal
  \/ CancelWithdrawal
  \/ AcquireDispatchLock
  \/ DispatchWithdrawal
  \/ RetryDispatchIdempotent
  \/ SettleWithdrawal
  \/ Done

Spec == Init /\ [][Next]_vars

NoBypassWithoutFreshStepUp ==
  dispatched => (stepUpState = "consumed" /\ stepUpPayload = reqPayload)
NoDoubleExecute == dispatchCount <= 1
NoDispatchAfterCancel == (status = "cancelled") => ~dispatched
ApprovalMatchesPayload == (approvalState = "approved") => (approvedPayload = reqPayload)
HoldConservation == avail + held + paidOut = 1
=============================================================================
