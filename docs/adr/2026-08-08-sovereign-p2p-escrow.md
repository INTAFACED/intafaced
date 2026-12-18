# ADR: Sovereign P2P escrow (S-A3)

Owner: `@shehzad002`. `SovereignEscrow.sol` is separate from custodial P2P escrow (`2026-08-04-p2p-escrow-and-dispute-law.md`); the platform never holds the asset and is never an eligible arbiter. No platform moderator, and no platform key.

Who moves a deal's coins (2026-12-18, replacing the dispute timeout):

| State                             | Seller alone                    | Buyer alone          | Arbiter named at `open` |
| --------------------------------- | ------------------------------- | -------------------- | ----------------------- |
| Locked, inside the payment window | release to the buyer            | return to the seller | nothing                 |
| Locked, after the window          | release, or take the coins back | return               | nothing                 |
| Paid (only the buyer marks it)    | release                         | return               | nothing                 |
| Disputed (only from Paid)         | release                         | return               | either way              |

- The payment window starts at `lock` and is the order's own. svc-p2p refuses a deal that carries a fee, an arbiter, another window, or a lock older than the order.
- No timer pays either side once a deal is paid. A timer that refunds takes coins from a buyer who paid; one that releases pays a buyer who did not.
- The cost: the app names no arbiter, so if the two never agree the coins stay in the contract, and INTAFACED cannot move them. The app says so before the order is placed and before the seller funds it.
- A contract deployed before this change answers other calls and events. The app cannot open a deal on it or read one from it; a new deployment is needed on any network that had one.
