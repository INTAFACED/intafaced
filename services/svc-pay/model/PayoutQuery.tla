---------------------------- MODULE PayoutQuery ----------------------------
\* One merchant payout on a chain: the payer sends it, and a reconciler that finds it dispatched with no answer asks the
\* chain about its key and gives the held money back, settles it, or leaves the hold. Source: services/svc-pay/src/
\* payment-service/payouts.ts (`payoutSettlement`, `reconcileDispatchedPayout`), rails/crypto-native.ts (`payout`,
\* `queryPayout`), rails/evm-chain.ts (`send`, `lookupSend`, `sendDepth`), rails/durable-broadcast.ts and
\* rails/broadcast-store.ts. Every step names the code (COVERS.md).
\*
\* Both take the payout's session lock (`withPayoutLock`). The payer's body runs on the lock's own connection, so a
\* dropped connection frees the lock without the payer noticing while it is inside the rail call (`LoseLock`, only when
\* CanLose). The payer can also die at any step and be started again once (a retry of the payout).
\*
\* Fixed (#8604): `not_sent` closes the key. The status query takes the key's claim itself (the same INSERT ... ON
\* CONFLICT DO NOTHING the send uses): won, nothing was or ever will be sent under it and the answer is `not_sent`;
\* lost, a send holds it and the answer is `unknown` until it has a hash. A send that finds the key closed sends nothing.
\*
\* TakesPending (#8828, with Fixed): the query also takes a claim that has no signed bytes yet, so a send that claimed the
\* key and died (or whose signer threw) before journalling them no longer strands the hold. A send still signing then
\* fails at putSigned, which needs the pending claim, and broadcasts nothing.
\*
\* The chain (#10183): a broadcast transaction waits in the pool, then is mined and either moves the value or reverts. Until
\* its receipt is at the rail's depth (`minConfirmations`, `final`) a reorg can put it back in the pool, where the same
\* signed bytes are mined again and may come out the other way. A journalled hash is read by its receipt: moved is
\* `sent` once final (#14191), reverted is `reverted` once final, either is `unknown` before; no receipt is `unknown`.
\*
\* CanSwitch (#12895): the payer's chain can go watch-only (no signer, custody off) and later get its signer back. With
\* no signer a send closes the key first: closed, it refuses (`pay.signer_unset`); signed bytes or a hash already
\* journalled, it throws and the hold waits for the signer.
EXTENDS Integers
CONSTANTS CanLose, Fixed, TakesPending, CanSwitch
NULL == "none"

VARIABLES
  claimed,    \* pay.crypto_broadcasts row for the key exists (__pending__ or more)
  closed,     \* Fixed: the key was claimed by a not_sent answer or a send with no signer
  signed,     \* signed bytes journalled (putSigned)
  signs,      \* how many transactions were signed for the key
  sent,       \* the transaction left for the chain (eth_sendRawTransaction)
  hashed,     \* the hash journalled (put)
  chain,      \* the transaction on the chain: "none", "pool", "moved" (mined, value moved), "reverted" (mined, reverted)
  final,      \* its receipt is at the rail's depth: no reorg undoes it
  dispatched, \* pay.payout_outcomes 'dispatched' marker committed
  reversals,  \* reverse posts that moved the held money back
  failed,     \* settlement marked failed (reversed)
  settled,    \* the settle posted, the settlement paid_out
  signer,     \* the payer's chain: "on", "off" (watch-only), "back" (the signer returned)
  fresh,      \* the payer's own call committed the dispatched marker (payoutSettlement's ~priorDispatched)
  seen,       \* what the reconciler read when it last answered `unknown`
  lock,       \* who holds the payout lock
  ppc, rpc, restarts

chainVars == <<claimed, closed, signed, signs, sent, hashed, chain, final>>
book == <<dispatched, reversals, failed, settled>>
vars == <<chainVars, book, signer, fresh, seen, lock, ppc, rpc, restarts>>
\* What the reconciler's answer is made from: the same view gives the same answer.
View == <<claimed, closed, signed, hashed, chain, final>>

Init == /\ claimed = FALSE /\ closed = FALSE /\ signed = FALSE /\ signs = 0 /\ sent = FALSE /\ hashed = FALSE
        /\ chain = "none" /\ final = FALSE
        /\ dispatched = FALSE /\ reversals = 0 /\ failed = FALSE /\ settled = FALSE
        /\ signer = "on" /\ fresh = FALSE /\ seen = NULL /\ lock = NULL /\ ppc = "idle" /\ rpc = "idle" /\ restarts = 1

Free(p) == lock' = IF lock = p THEN NULL ELSE lock
Step(from, to) == ppc = from /\ ppc' = to

\* ---- the chain and the deployment ----
\* Mined: the transaction moves the value or reverts. A reorg before the rail's depth puts it back in the pool.
Mine == /\ chain = "pool" /\ chain' \in {"moved", "reverted"}
        /\ UNCHANGED <<claimed, closed, signed, signs, sent, hashed, final, book, signer, fresh, seen, lock, ppc, rpc, restarts>>
Reorg == /\ chain \in {"moved", "reverted"} /\ ~final /\ chain' = "pool"
         /\ UNCHANGED <<claimed, closed, signed, signs, sent, hashed, final, book, signer, fresh, seen, lock, ppc, rpc, restarts>>
Deepen == /\ chain \in {"moved", "reverted"} /\ ~final /\ final' = TRUE
          /\ UNCHANGED <<claimed, closed, signed, signs, sent, hashed, chain, book, signer, fresh, seen, lock, ppc, rpc, restarts>>
\* The chain goes watch-only (the custody layer off, no signer configured), and later gets its signer back.
SignerOff == /\ CanSwitch /\ signer = "on" /\ signer' = "off"
             /\ UNCHANGED <<chainVars, book, fresh, seen, lock, ppc, rpc, restarts>>
SignerBack == /\ signer = "off" /\ signer' = "back"
              /\ UNCHANGED <<chainVars, book, fresh, seen, lock, ppc, rpc, restarts>>

\* The lock's connection drops: Postgres frees it; the payer, inside the rail call, carries on.
LoseLock == /\ CanLose /\ lock = "payer" /\ ppc \in {"claim", "sign", "putSigned", "broadcast", "put", "wait"} /\ lock' = NULL
            /\ UNCHANGED <<chainVars, book, signer, fresh, seen, ppc, rpc, restarts>>

\* ---- the payer (payoutSettlement, then adapter.payout -> chain.send -> runDurableBroadcast) ----
PLock == /\ ppc = "idle" /\ lock = NULL /\ ~failed /\ ~settled /\ ~hashed /\ lock' = "payer" /\ ppc' = "mark"
         /\ UNCHANGED <<chainVars, book, signer, fresh, seen, rpc, restarts>>
\* The hold is posted and the 'dispatched' marker committed before the rail is asked. A settlement already failed stops.
PMark == /\ ppc = "mark"
         /\ IF failed THEN (ppc' = "idle" /\ Free("payer") /\ UNCHANGED <<dispatched, fresh>>)
            ELSE (dispatched' = TRUE /\ fresh' = ~dispatched /\ ppc' = "claim" /\ UNCHANGED lock)
         /\ UNCHANGED <<chainVars, reversals, failed, settled, signer, seen, rpc, restarts>>
\* With a signer, store.claim: `mine` for a fresh key; a closed key sends nothing; `done` with a hash (wait for its
\* receipt); `resume` with signed bytes; a key pending with neither stalls and throws.
\* With no signer, send closes the key first: signed bytes or a hash held, it throws (the hold stays); else the key is
\* closed and the send refuses.
PClaim == /\ ppc = "claim"
          /\ IF signer = "off"
             THEN IF hashed \/ signed THEN (ppc' = "end" /\ UNCHANGED <<claimed, closed>>)
                  ELSE (ppc' = "refused" /\ claimed' = TRUE /\ closed' = TRUE)
             ELSE /\ UNCHANGED closed
                  /\ IF ~claimed THEN (claimed' = TRUE /\ ppc' = "sign")
                     ELSE IF closed THEN (ppc' = "end" /\ UNCHANGED claimed)
                     ELSE IF hashed THEN (ppc' = "wait" /\ UNCHANGED claimed)
                     ELSE IF signed THEN (ppc' = "broadcast" /\ UNCHANGED claimed)
                     ELSE (ppc' = "end" /\ UNCHANGED claimed)                     \* claim stalled while pending: it throws
          /\ UNCHANGED <<signed, signs, sent, hashed, chain, final, book, signer, fresh, seen, lock, rpc, restarts>>
\* The rail refused (railFailure): on the payer's own fresh dispatch the hold goes back (keyed) and the settlement fails;
\* after an earlier dispatch a refusal is not proof nothing left, so it throws and the hold stays.
PRefused == /\ ppc = "refused" /\ ppc' = "end"
            /\ IF fresh THEN (reversals' = (IF reversals = 0 THEN 1 ELSE reversals) /\ failed' = TRUE)
               ELSE UNCHANGED <<reversals, failed>>
            /\ UNCHANGED <<chainVars, dispatched, settled, signer, fresh, seen, lock, rpc, restarts>>
PSign == /\ Step("sign", "putSigned") /\ signs' = signs + 1
         /\ UNCHANGED <<claimed, closed, signed, sent, hashed, chain, final, book, signer, fresh, seen, lock, rpc, restarts>>
\* putSigned needs the pending claim: a key a query closed refuses, and the send ends with nothing journalled.
PPutSigned == /\ ppc = "putSigned"
              /\ IF closed THEN (ppc' = "end" /\ UNCHANGED signed) ELSE (ppc' = "broadcast" /\ signed' = TRUE)
              /\ UNCHANGED <<claimed, closed, signs, sent, hashed, chain, final, book, signer, fresh, seen, lock, rpc, restarts>>
\* The same signed bytes broadcast again change nothing on the chain.
PBroadcast == /\ Step("broadcast", "put") /\ sent' = TRUE /\ chain' = (IF chain = "none" THEN "pool" ELSE chain)
              /\ UNCHANGED <<claimed, closed, signed, signs, hashed, final, book, signer, fresh, seen, lock, rpc, restarts>>
PPut == /\ Step("put", "wait") /\ hashed' = TRUE
        /\ UNCHANGED <<claimed, closed, signed, signs, sent, chain, final, book, signer, fresh, seen, lock, rpc, restarts>>
\* waitForTransactionReceipt at the rail's depth: moved, the payout settles; reverted, EvmSendRevertedError (the hold stays).
PWait == /\ ppc = "wait" /\ final /\ chain \in {"moved", "reverted"} /\ ppc' = "end"
         /\ IF chain = "moved" THEN settled' = TRUE ELSE UNCHANGED settled
         /\ UNCHANGED <<chainVars, dispatched, reversals, failed, signer, fresh, seen, lock, rpc, restarts>>
PEnd == /\ Step("end", "idle") /\ Free("payer") /\ restarts' = 0
        /\ UNCHANGED <<chainVars, book, signer, fresh, seen, rpc>>
\* The payer dies at any step; the lock goes with its connection. A retry may start it again.
PCrash == /\ ppc \notin {"idle", "dead"}
          /\ ppc' = (IF restarts > 0 THEN "idle" ELSE "dead")
          /\ restarts' = (IF restarts > 0 THEN restarts - 1 ELSE 0)
          /\ Free("payer")
          /\ UNCHANGED <<chainVars, book, signer, fresh, seen, rpc>>
\* A later retry of the payout, after the payer ran out of retries: it resumes journalled signed bytes (claim answers
\* `resume`; with no signer it throws until the signer is back). Without signed bytes, or with the key closed, a retry
\* only stalls or ends on the claim, as above, so it is not modelled.
PRetry == /\ ppc = "dead" /\ signed /\ ~hashed /\ ~closed /\ ~failed /\ ~settled /\ ppc' = "idle"
          /\ UNCHANGED <<chainVars, book, signer, fresh, seen, lock, rpc, restarts>>

\* ---- the reconciler (reconcileDispatchedPayout, run again by the scheduled reconcile) ----
\* After an `unknown` it runs again only once something it reads has changed: the same view gives the same answer.
RLock == /\ rpc \in {"idle", "wait"} /\ (rpc = "wait" => seen # View)
         /\ lock = NULL /\ dispatched /\ ~failed /\ ~settled /\ lock' = "reconciler" /\ rpc' = "query"
         /\ UNCHANGED <<chainVars, book, signer, fresh, seen, ppc, restarts>>
\* queryPayout. A journalled hash is read by its receipt (sendDepth): moved -> sent and reverted -> reverted, each once
\* final, unknown before (#14191); no receipt -> unknown. lookupSend: signed bytes -> unknown; else not_sent. Fixed: a not_sent answer
\* closes the key in the same step; without TakesPending a key a send has claimed -> unknown, with it the claim is
\* taken and the answer is not_sent.
Answer == IF hashed THEN (IF chain = "moved" /\ final THEN "sent" ELSE IF chain = "reverted" /\ final THEN "reverted" ELSE "unknown")
          ELSE IF signed THEN "unknown"
          ELSE IF Fixed /\ ~TakesPending /\ claimed /\ ~closed THEN "unknown" ELSE "not_sent"
\* not_sent or reverted: post the reverse (keyed: once) and mark the settlement failed. sent: settle. unknown: the hold
\* stays until the view changes.
RQuery == /\ rpc = "query" /\ Free("reconciler")
          /\ CASE Answer \in {"not_sent", "reverted"} ->
                    /\ reversals' = (IF reversals = 0 THEN 1 ELSE reversals) /\ failed' = TRUE /\ rpc' = "done"
                    /\ closed' = (closed \/ (Fixed /\ Answer = "not_sent"))
                    /\ claimed' = (claimed \/ (Fixed /\ Answer = "not_sent"))
                    /\ UNCHANGED <<settled, seen>>
               [] Answer = "sent" -> settled' = TRUE /\ rpc' = "done" /\ UNCHANGED <<reversals, failed, closed, claimed, seen>>
               [] OTHER -> rpc' = "wait" /\ seen' = View /\ UNCHANGED <<reversals, failed, settled, closed, claimed>>
          /\ UNCHANGED <<signed, signs, sent, hashed, chain, final, dispatched, signer, fresh, ppc, restarts>>

\* The end: both have stopped and the held money has its answer: settled, given back (failed), or never held. It
\* changes nothing, so the deadlock check fails any other state with no step out: a payout frozen with its hold stuck.
Done == /\ ppc \in {"idle", "dead"} /\ rpc \in {"idle", "wait", "done"} /\ (settled \/ failed \/ ~dispatched)
        /\ UNCHANGED vars

Next == \/ Mine \/ Reorg \/ Deepen \/ SignerOff \/ SignerBack \/ LoseLock
        \/ PLock \/ PMark \/ PClaim \/ PRefused \/ PSign \/ PPutSigned \/ PBroadcast \/ PPut \/ PWait \/ PEnd \/ PCrash
        \/ PRetry \/ RLock \/ RQuery \/ Done
Spec == Init /\ [][Next]_vars

\* ---- the rules ----
\* THE PROMISE: a payout's value never both moves on the chain and comes back. (Before #10183: never both sent and
\* given back. A broadcast that reverted moved nothing, and the code now gives its hold back.)
NeverPaidTwice == ~(chain = "moved" /\ reversals > 0)
\* The money goes back once, and one transaction is signed for the key.
ReversedOnce == reversals <= 1
SignedOnce == signs <= 1
\* A payout settled as paid out moved its value on the chain, once its transaction is final.
PaidOutMoved == (settled /\ final) => chain = "moved"
=============================================================================
