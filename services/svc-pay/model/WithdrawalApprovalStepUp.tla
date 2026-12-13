-------------------- MODULE WithdrawalApprovalStepUp --------------------
\* Models withdrawal request -> fresh payload-bound step-up auth -> dual-control approval
\* (distinct requester & approver, payload hash binding) -> idempotent rail dispatch.
\* Code: services/svc-pay/src/{approval-bindings.ts,action-approval-consume.ts,payout-dispatch.ts},
\*       services/svc-identity/src/auth/pay-step-up-grant.ts
EXTENDS Integers
CONSTANTS AllowStaleStepUpBypass, AllowSelfApproval, AllowPayloadMismatch

ASSUME
  /\ AllowStaleStepUpBypass \in BOOLEAN
  /\ AllowSelfApproval \in BOOLEAN
  /\ AllowPayloadMismatch \in BOOLEAN

Payloads == {"p1", "p2"}
Founders == {"founderA", "founderB"}

VARIABLES
  status,
  reqPayload,
  requester,
  approver,
  stepUpState,
  stepUpPayload,
  approvalState,
  approvedPayload,
  lockHeld,
  dispatched,
  dispatchCount,
  avail, held, paidOut

vars == <<status, reqPayload, requester, approver, stepUpState, stepUpPayload,
          approvalState, approvedPayload, lockHeld, dispatched, dispatchCount,
          avail, held, paidOut>>

Init ==
  /\ status = "requested"
  /\ reqPayload = "p1"
  /\ requester = "founderA"
  /\ approver = "none"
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
  /\ UNCHANGED <<status, reqPayload, requester, approver, approvalState, approvedPayload,
                 lockHeld, dispatched, dispatchCount, avail, held, paidOut>>

ExpireStepUp ==
  /\ stepUpState = "fresh"
  /\ stepUpState' = "expired"
  /\ UNCHANGED <<status, reqPayload, requester, approver, stepUpPayload, approvalState,
                 approvedPayload, lockHeld, dispatched, dispatchCount, avail, held, paidOut>>

ApproveWithdrawal(actor, p) ==
  /\ actor \in Founders /\ p \in Payloads
  /\ status = "requested" /\ approvalState = "pending"
  /\ (AllowSelfApproval \/ actor # requester)
  /\ (AllowPayloadMismatch \/ p = reqPayload)
  /\ approvalState' = "approved"
  /\ approver' = actor
  /\ approvedPayload' = p
  /\ status' = "approved"
  /\ UNCHANGED <<reqPayload, requester, stepUpState, stepUpPayload, lockHeld,
                 dispatched, dispatchCount, avail, held, paidOut>>

CancelWithdrawal ==
  /\ status \in {"requested", "approved"} /\ ~lockHeld /\ ~dispatched
  /\ status' = "cancelled"
  /\ held' = 0 /\ avail' = 1
  /\ UNCHANGED <<reqPayload, requester, approver, stepUpState, stepUpPayload, approvalState,
                 approvedPayload, lockHeld, dispatched, dispatchCount, paidOut>>

AcquireDispatchLock ==
  /\ status = "approved" /\ ~lockHeld /\ ~dispatched
  /\ lockHeld' = TRUE
  /\ UNCHANGED <<status, reqPayload, requester, approver, stepUpState, stepUpPayload,
                 approvalState, approvedPayload, dispatched, dispatchCount, avail, held, paidOut>>

DispatchWithdrawal ==
  /\ lockHeld /\ status = "approved" /\ ~dispatched
  /\ approvalState = "approved"
  /\ (AllowPayloadMismatch \/ approvedPayload = reqPayload)
  /\ IF AllowStaleStepUpBypass
     THEN stepUpState \in {"fresh", "expired"}
     ELSE (stepUpState = "fresh" /\ stepUpPayload = reqPayload)
  /\ stepUpState' = "consumed"
  /\ dispatched' = TRUE
  /\ dispatchCount' = dispatchCount + 1
  /\ status' = "dispatched"
  /\ lockHeld' = FALSE
  /\ UNCHANGED <<reqPayload, requester, approver, stepUpPayload, approvalState,
                 approvedPayload, avail, held, paidOut>>

RetryDispatchIdempotent ==
  /\ dispatched /\ status = "dispatched"
  /\ UNCHANGED vars

SettleWithdrawal ==
  /\ status = "dispatched" /\ dispatched /\ held = 1
  /\ status' = "settled"
  /\ held' = 0 /\ paidOut' = 1
  /\ UNCHANGED <<reqPayload, requester, approver, stepUpState, stepUpPayload, approvalState,
                 approvedPayload, lockHeld, dispatched, dispatchCount, avail>>

Done ==
  /\ status \in {"settled", "cancelled"}
  /\ UNCHANGED vars

Next ==
  \/ \E p \in Payloads : IssueStepUp(p)
  \/ ExpireStepUp
  \/ \E actor \in Founders, p \in Payloads : ApproveWithdrawal(actor, p)
  \/ CancelWithdrawal
  \/ AcquireDispatchLock
  \/ DispatchWithdrawal
  \/ RetryDispatchIdempotent
  \/ SettleWithdrawal
  \/ Done

Spec == Init /\ [][Next]_vars

NoBypassWithoutFreshStepUp ==
  dispatched => (stepUpState = "consumed" /\ stepUpPayload = reqPayload)
DualControlDistinctApprover ==
  (approvalState = "approved") => (approver # requester)
NoDoubleExecute == dispatchCount <= 1
NoDispatchAfterCancel == (status = "cancelled") => ~dispatched
ApprovalMatchesPayload == (approvalState = "approved") => (approvedPayload = reqPayload)
HoldConservation == avail + held + paidOut = 1
=============================================================================
