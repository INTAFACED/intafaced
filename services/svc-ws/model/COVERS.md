# WsReconnectGapReplay model

TLC model of private WebSocket fill delivery, NATS redelivery deduplication, reconnect replay, and the `holdUntilSnapshot` + `releaseSnapshot` vs async `#seed` race.

## What it covers

| Step                                           | Code                                                                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `HubPublishFill`                               | `PrivateOrderHub` `publishFill` (`services/svc-ws/src/private/hub.ts`), `subscribePrivateFills` (`services/svc-ws/src/private/source.ts`) |
| `PublishLiveFilledOrder`                       | `PrivateOrderHub` `publish` (`services/svc-ws/src/private/hub.ts`), `subscribePrivateOrders` (`services/svc-ws/src/private/source.ts`)    |
| `ReleaseSnapshot`                              | `PrivateOrderHub` `releaseSnapshot` (`services/svc-ws/src/private/hub.ts`), `attach` (`services/svc-ws/src/private/hub.ts`)               |
| `SeedOrdersResolve`                            | `PrivateOrderHub` `attach` (`services/svc-ws/src/private/hub.ts`), `sendOrdersSnapshot` (`services/svc-ws/src/private/hub.ts`)            |
| `ClientDisconnect`, `ClientReconnectAndReplay` | `sinkFor` (`services/svc-ws/src/private/gateway.ts`), `PRIVATE_STREAM_PATH` (`services/svc-ws/src/private/gateway.ts`)                    |
