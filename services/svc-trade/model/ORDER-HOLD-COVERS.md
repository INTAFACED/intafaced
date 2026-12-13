# OrderHoldLifecycle model

TLC model of order hold conservation across concurrent partial fills, native amend-down, cancel, and ledger release.

## What it covers

| Step                                                     | Code                                                                                                                                                                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WriteFill1Row`, `WriteFill2Row`, `PayFill1`, `PayFill2` | `settleFill` (`services/svc-trade/src/spot/trade-service/fills.ts`), `insertFillLeg` (`services/svc-trade/src/spot/trade-service/fills.ts`), `assertFillsPaid` (`services/svc-trade/src/spot/trade-service/fill-booking.ts`)                     |
| `AmendOrderDown`                                         | `amendOrder` (`services/svc-trade/src/spot/trade-service/order-change.ts`), `isAmendAheadOfFill` (`services/svc-trade/src/spot/trade-service/order-change.ts`), `amendReleaseCall` (`services/svc-trade/src/spot/trade-service/hold-release.ts`) |
| `EngineCancel`, `FinalizeRelease`                        | `cancelOrder` (`services/svc-trade/src/spot/trade-service/order-change.ts`), `finalize` (`services/svc-trade/src/spot/trade-service/holds.ts`), `remainingHold` (`services/svc-trade/src/spot/trade-service/holds.ts`)                           |
