# WithdrawalApprovalStepUp model

TLC model of withdrawal approval, distinct-founder dual control, payload hash binding, fresh step-up grant consumption, and idempotent dispatch.

## What it covers

| Step                                            | Code                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IssueStepUp`, `ExpireStepUp`                   | `fetchPayStepUpGrant` (`services/svc-identity/src/auth/pay-step-up-grant.ts`)                                                                                                                                                                                                                                 |
| `ApproveWithdrawal`                             | `payActionPayloadHash` (`services/svc-pay/src/action-approval-consume.ts`), `payActionApprovalDigest` (`services/svc-pay/src/action-approval-consume.ts`), `readApprovalIds` (`services/svc-pay/src/action-approval-consume.ts`), `withdrawalLimitChangeFields` (`services/svc-pay/src/approval-bindings.ts`) |
| `DispatchWithdrawal`, `RetryDispatchIdempotent` | `dispatchedMarker` (`services/svc-pay/src/payout-dispatch.ts`), `readDispatchedKey` (`services/svc-pay/src/payout-dispatch.ts`), `payoutRailKey` (`services/svc-pay/src/payout-dispatch.ts`)                                                                                                                  |
