# ADR: Sovereign P2P escrow (S-A3)

**Out of the code until person-to-person trading returns** (project-state decision PR #5314, tag `before-purge-2027-01-01`): the contracts, their tests and the calls below are there.

`SovereignEscrow.sol` is separate from custodial P2P escrow (`services/svc-p2p/README.md`); the platform never holds the asset. INTAFACED’s support decides a dispute (owner, 2026-11-09), through `EscrowJudge.sol`, the arbiter every deal names.

Who moves a deal's coins (2026-12-18, replacing the dispute timeout):

| State                             | Seller alone                    | Buyer alone          | Support judge (two signatures) |
| --------------------------------- | ------------------------------- | -------------------- | ------------------------------ |
| Locked, inside the payment window | release to the buyer            | return to the seller | nothing                        |
| Locked, after the window          | release, or take the coins back | return               | nothing                        |
| Paid (only the buyer marks it)    | release                         | return               | nothing                        |
| Disputed (only from Paid)         | release                         | return               | either way                     |

- The payment window starts at `lock` and is the order's own. The contract takes no fee: every deal pays out its whole amount.
- A deal names its order (`orderRef`, the SHA-256 of the order id), and an order names its escrow contract when it is placed, since deal ids start at 1 on every contract. svc-p2p refuses a deal that names another order, sits on another contract, names any judge but the one shown on the order, or carries another window, or too little of its window left.
- No timer pays either side once a deal is paid. A timer that refunds takes coins from a buyer who paid; one that releases pays a buyer who did not.
- The judge is a contract, not a person: `EscrowJudge.sol` fixes its escrow and at least two judges at deployment, and passes a ruling on only when two different judges have signed the same one. It holds no coins, and the escrow lets it pay only the deal's buyer or its seller, and only while the deal is disputed. So no one person, agent or server can move coins alone, and one lost key does not stop rulings when a third judge is named.
- A ruling is made on the ops desk with the evidence open and a second person's approval, as for a ledger dispute. svc-p2p records it; then two judges sign it, each from their own wallet. No INTAFACED service holds a judge's key. The order closes when the chain shows the coins moved, never from the ruling alone, so the two people can still settle it themselves until then.
- Both people see the judge's address before the order is placed and before the coins are locked. svc-protocol opens no deal while `PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS` is blank or names a contract that does not judge that escrow (`protocol.escrow_judge_unset`).
- The limit: two judges who agree outside the desk can rule on any disputed deal, and a judge cannot be replaced without deploying new contracts. Who the judges are and where their keys live is settled with the key work before launch.
- A contract deployed before this change answers other calls and events. The app cannot open a deal on it or read one from it; a new deployment is needed on any network that had one.
