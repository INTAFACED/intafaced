---------------------- MODULE WsReconnectGapReplay ----------------------
\* Models private WS fill stream, NATS JetStream redelivery, disconnect/reconnect,
\* snapshot + watermark + gap replay, server-side fillId deduplication, AND
\* holdUntilSnapshot + releaseSnapshot racing with async cold order seed (#seed).
\* Code: services/svc-ws/src/private/{hub.ts,source.ts,book.ts,gateway.ts}
EXTENDS Integers, Sequences
CONSTANTS MaxSeq, DedupFillId, ReleaseNotesLiveDuringSeed

ASSUME MaxSeq = 2 /\ DedupFillId \in BOOLEAN /\ ReleaseNotesLiveDuringSeed \in BOOLEAN

SeqRange == 1..MaxSeq

VARIABLES
  engineSeq,
  busPending,
  hubSeen,
  conn,
  clientWatermark,
  clientDelivered,
  redeliveries,
  hydrated,
  seedInFlight,
  pendingLiveOrder,
  liveDuringSeedNoted,
  lastWireOrderState

vars == <<engineSeq, busPending, hubSeen, conn, clientWatermark, clientDelivered, redeliveries,
          hydrated, seedInFlight, pendingLiveOrder, liveDuringSeedNoted, lastWireOrderState>>

Init ==
  /\ engineSeq = 0
  /\ busPending = {}
  /\ hubSeen = {}
  /\ conn = "live"
  /\ clientWatermark = 0
  /\ clientDelivered = [s \in SeqRange |-> 0]
  /\ redeliveries = 0
  /\ hydrated = FALSE
  /\ seedInFlight = TRUE
  /\ pendingLiveOrder = "none"
  /\ liveDuringSeedNoted = FALSE
  /\ lastWireOrderState = "none"

EngineEmitFill ==
  /\ engineSeq < MaxSeq
  /\ engineSeq' = engineSeq + 1
  /\ busPending' = busPending \cup {engineSeq + 1}
  /\ UNCHANGED <<hubSeen, conn, clientWatermark, clientDelivered, redeliveries,
                 hydrated, seedInFlight, pendingLiveOrder, liveDuringSeedNoted, lastWireOrderState>>

HubPublishFill(s) ==
  /\ s \in busPending
  /\ IF DedupFillId /\ s \in hubSeen
     THEN /\ busPending' = busPending \ {s}
          /\ UNCHANGED <<hubSeen, clientWatermark, clientDelivered>>
     ELSE /\ hubSeen' = hubSeen \cup {s}
          /\ busPending' = busPending \ {s}
          /\ IF conn = "live" /\ s > clientWatermark
             THEN clientDelivered' = [clientDelivered EXCEPT ![s] = @ + 1]
             ELSE UNCHANGED clientDelivered
          /\ UNCHANGED clientWatermark
  /\ UNCHANGED <<engineSeq, conn, redeliveries,
                 hydrated, seedInFlight, pendingLiveOrder, liveDuringSeedNoted, lastWireOrderState>>

NatsRedeliverFill(s) ==
  /\ s \in 1..engineSeq
  /\ redeliveries < 1
  /\ redeliveries' = redeliveries + 1
  /\ busPending' = busPending \cup {s}
  /\ UNCHANGED <<engineSeq, hubSeen, conn, clientWatermark, clientDelivered,
                 hydrated, seedInFlight, pendingLiveOrder, liveDuringSeedNoted, lastWireOrderState>>

ClientDisconnect ==
  /\ conn = "live"
  /\ conn' = "disconnected"
  /\ UNCHANGED <<engineSeq, busPending, hubSeen, clientWatermark, clientDelivered, redeliveries,
                 hydrated, seedInFlight, pendingLiveOrder, liveDuringSeedNoted, lastWireOrderState>>

ClientReconnectAndReplay ==
  /\ conn = "disconnected"
  /\ conn' = "live"
  /\ clientWatermark' = engineSeq
  /\ clientDelivered' = [s \in SeqRange |->
       IF s <= engineSeq /\ clientDelivered[s] = 0 THEN 1 ELSE clientDelivered[s]]
  /\ UNCHANGED <<engineSeq, busPending, hubSeen, redeliveries,
                 hydrated, seedInFlight, pendingLiveOrder, liveDuringSeedNoted, lastWireOrderState>>

\* Live terminal order update arrives while sub is attached (queued if !hydrated, written immediately if hydrated)
PublishLiveFilledOrder ==
  /\ conn = "live"
  /\ pendingLiveOrder = "none"
  /\ lastWireOrderState # "filled"
  /\ IF ~hydrated
     THEN /\ pendingLiveOrder' = "filled"
          /\ UNCHANGED <<liveDuringSeedNoted, lastWireOrderState>>
     ELSE /\ lastWireOrderState' = "filled"
          /\ liveDuringSeedNoted' = (liveDuringSeedNoted \/ seedInFlight)
          /\ UNCHANGED pendingLiveOrder
  /\ UNCHANGED <<engineSeq, busPending, hubSeen, conn, clientWatermark, clientDelivered, redeliveries,
                 hydrated, seedInFlight>>

\* releaseSnapshot flushes queued live frames; must record liveDuringSeed when seed is still in flight
ReleaseSnapshot ==
  /\ conn = "live"
  /\ ~hydrated
  /\ hydrated' = TRUE
  /\ IF pendingLiveOrder = "filled"
     THEN /\ lastWireOrderState' = "filled"
          /\ pendingLiveOrder' = "none"
          /\ liveDuringSeedNoted' = IF ReleaseNotesLiveDuringSeed /\ seedInFlight THEN TRUE ELSE liveDuringSeedNoted
     ELSE UNCHANGED <<lastWireOrderState, pendingLiveOrder, liveDuringSeedNoted>>
  /\ UNCHANGED <<engineSeq, busPending, hubSeen, conn, clientWatermark, clientDelivered, redeliveries, seedInFlight>>

\* Async cold seed resolves with older pre-fill "open" state; must skip if liveDuringSeed noted
SeedOrdersResolve ==
  /\ conn = "live"
  /\ seedInFlight
  /\ seedInFlight' = FALSE
  /\ IF liveDuringSeedNoted
     THEN UNCHANGED lastWireOrderState
     ELSE lastWireOrderState' = IF lastWireOrderState = "filled" THEN "regressed_to_open" ELSE "open"
  /\ UNCHANGED <<engineSeq, busPending, hubSeen, conn, clientWatermark, clientDelivered, redeliveries,
                 hydrated, pendingLiveOrder, liveDuringSeedNoted>>

Done ==
  /\ engineSeq = MaxSeq /\ busPending = {} /\ conn = "live" /\ hydrated /\ ~seedInFlight
  /\ UNCHANGED vars

Next ==
  \/ EngineEmitFill
  \/ \E s \in SeqRange : HubPublishFill(s)
  \/ \E s \in SeqRange : NatsRedeliverFill(s)
  \/ ClientDisconnect
  \/ ClientReconnectAndReplay
  \/ PublishLiveFilledOrder
  \/ ReleaseSnapshot
  \/ SeedOrdersResolve
  \/ Done

Spec == Init /\ [][Next]_vars

Quiet == engineSeq = MaxSeq /\ busPending = {} /\ conn = "live"
NoDuplicateFillEvents == \A s \in SeqRange : clientDelivered[s] <= 1
NoLostFillEvents == Quiet => (\A s \in SeqRange : clientDelivered[s] >= 1)
DeliveredOnlyEmitted == \A s \in SeqRange : (s > engineSeq) => clientDelivered[s] = 0
NoStaleSeedAfterLive == lastWireOrderState # "regressed_to_open"
=============================================================================
