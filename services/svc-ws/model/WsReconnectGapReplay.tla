---------------------- MODULE WsReconnectGapReplay ----------------------
\* Models private WS fill stream, NATS JetStream redelivery, disconnect/reconnect,
\* snapshot + watermark + gap replay, and server-side fillId deduplication.
\* Code: services/svc-ws/src/private/{hub.ts,source.ts,book.ts,gateway.ts}
EXTENDS Integers, Sequences
CONSTANTS MaxSeq, DedupFillId

ASSUME MaxSeq = 2 /\ DedupFillId \in BOOLEAN

SeqRange == 1..MaxSeq

VARIABLES
  engineSeq,
  busPending,
  hubSeen,
  conn,
  clientWatermark,
  clientDelivered,
  redeliveries

vars == <<engineSeq, busPending, hubSeen, conn, clientWatermark, clientDelivered, redeliveries>>

Init ==
  /\ engineSeq = 0
  /\ busPending = {}
  /\ hubSeen = {}
  /\ conn = "live"
  /\ clientWatermark = 0
  /\ clientDelivered = [s \in SeqRange |-> 0]
  /\ redeliveries = 0

EngineEmitFill ==
  /\ engineSeq < MaxSeq
  /\ engineSeq' = engineSeq + 1
  /\ busPending' = busPending \cup {engineSeq + 1}
  /\ UNCHANGED <<hubSeen, conn, clientWatermark, clientDelivered, redeliveries>>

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
  /\ UNCHANGED <<engineSeq, conn, redeliveries>>

NatsRedeliverFill(s) ==
  /\ s \in 1..engineSeq
  /\ redeliveries < 1
  /\ redeliveries' = redeliveries + 1
  /\ busPending' = busPending \cup {s}
  /\ UNCHANGED <<engineSeq, hubSeen, conn, clientWatermark, clientDelivered>>

ClientDisconnect ==
  /\ conn = "live"
  /\ conn' = "disconnected"
  /\ UNCHANGED <<engineSeq, busPending, hubSeen, clientWatermark, clientDelivered, redeliveries>>

ClientReconnectAndReplay ==
  /\ conn = "disconnected"
  /\ conn' = "live"
  /\ clientWatermark' = engineSeq
  /\ clientDelivered' = [s \in SeqRange |->
       IF s <= engineSeq /\ clientDelivered[s] = 0 THEN 1 ELSE clientDelivered[s]]
  /\ UNCHANGED <<engineSeq, busPending, hubSeen, redeliveries>>

Done ==
  /\ engineSeq = MaxSeq /\ busPending = {} /\ conn = "live"
  /\ UNCHANGED vars

Next ==
  \/ EngineEmitFill
  \/ \E s \in SeqRange : HubPublishFill(s)
  \/ \E s \in SeqRange : NatsRedeliverFill(s)
  \/ ClientDisconnect
  \/ ClientReconnectAndReplay
  \/ Done

Spec == Init /\ [][Next]_vars

Quiet == engineSeq = MaxSeq /\ busPending = {} /\ conn = "live"
NoDuplicateFillEvents == \A s \in SeqRange : clientDelivered[s] <= 1
NoLostFillEvents == Quiet => (\A s \in SeqRange : clientDelivered[s] >= 1)
DeliveredOnlyEmitted == \A s \in SeqRange : (s > engineSeq) => clientDelivered[s] = 0
=============================================================================
