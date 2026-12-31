# svc-get-paid

Somebody asks for money with a link: once, by an invoice, or every month for a place in a group. Whoever pays needs no account. It answers under `/api/get-paid` of `svc-edge` (port 4064), and what stands under `/v1/open/` there is open to anybody.

- **Money** never lies with us. Whoever pays signs exact payments (EIP-3009) out of their own wallet, one for each month, and this service only sends them. It can send nothing that wasn't signed, nothing twice, and nothing before its day.
- **The judge** (`src/judge.ts`) says what everything is, out of what was signed, what the network shows and where somebody stands at the door. It has no database and no clock, so a restart, a new block and one that is taken back are the same thing to it.
- **The watch** (`src/watch.ts`) reads the network and sends what is due. What it sends is written down first, and the last word is in the same statement: not stopped, not dead, still the same price, and in the group.
- **The doorman** (`src/doorman.ts`) lets in whoever the judge says may be in, and takes out whoever may not. It asks the chat itself where somebody stands and never puts anybody out while the network can't be seen. A chat is one adapter (`src/chat/`).
- **Charged once you are in.** The first payment of a membership waits until the doorman sees them inside. A month that can't be paid keeps them in for the grace, and whoever is out is never charged for it later: that payment is dead before the door shuts.

- **From an exchange** (`src/address.ts`). An exchange can only send. So the buyer's page makes a wallet for one purchase and signs with it while it is empty; we hold the signature, never the key. Once the money is there it goes like any other payment, and what is left only that page can send on. Until it is there the purchase is nobody's sale and keeps nobody from paying.
- **Promised once** (`src/promises.ts`). The wallet that the app gave somebody pays people and savings too, so before anything new from it is sent, `svc-money` is asked whether its dollars are promised already. Signed and without an answer, a purchase says that it waits, lets nobody in, and is asked about again. A no throws the signature away and says why; a refund waits for its money instead. Each question says when it was signed: what somebody signed before they stopped payments never goes once they pay again. That money goes back is said before the wallet signs it (`goesBack`), so it uses nothing of what they may pay in a day; one that is never signed keeps its room for a day, and another beside it counts like a payment. While `svc-money` is away nobody signs anything new from such a wallet, and whoever pays from one that nobody here knows buys as ever. The price can fall while a question is open: the old amount is asked to its end first, because what was signed for it can still leave, and then the lower one. What the wallet of an account pays for is paid from that account and stands there. Without `GET_PAID_MONEY_URL` the service doesn't start.
- **How a leader trades** (`src/trading.ts`). Their trading wallet signs once that it is theirs (`tradingData`), naming them, so nobody shows somebody else's. `svc-trader-record` then reads all of it from the exchange, from the first day on, and only a record that passed every check stands on the page of what they sell, a loss as a loss. It is read again every week; one older than two weeks is on no page, and taking it off deletes what was read. `GET_PAID_RECORD_URL` blank: nobody shows any.
- **Frozen.** Right before anything of somebody with an account goes out, `svc-identity` is asked whether their account is frozen, and when that last ended. What was due by then never goes by itself, also not once the account is open again: whoever got in may have signed it. A month waits for a new yes for as long as they stay in without it, and that yes says itself that they want it now (`payNow`), because the same signature still fits. A first payment is bought again, and what was to go back is given back again. While nobody answers it stays here, and goes once somebody does. What comes to them and what they take back goes in any case.

## Practice

`GET_PAID_PRACTICE=on` works only on Anvil on this machine. Then there are free dollars, months of one minute, and a town (`test/practice-town/`) that plays the chat with its doorman and the people who buy. The service speaks to it as it would to the real one: another address and another key in the settings, and it is the real one.

## Settings

All of them stand in `src/env.ts`, each with what it does when it is blank. Without a key nothing goes out, and every page says so.

## Tests

`pnpm test` runs a real Postgres, a real Anvil, the service and the town. Each story in `test/getting-paid.test.ts` is one thing that must never go wrong.
