# ADR: when a bank vertical may say Done, and when it is a §13 socket

**Accepted 2026-08-04, owner decision (D-S-09).** Settled; implement, do not re-litigate. Custody (OWNER 226): the loans, earn, cards and ramps parts apply when the custodial layer is switched on.

> **A bank vertical is a §13 socket only when the missing piece is a counterparty the platform cannot become.** Test: could this platform, with unlimited engineering time and no third party's signature, produce it? If yes, it is work.

An index price and order-book depth are not sockets (we own `svc-trade`). An issuing BIN and money-transmission permission are.

## Verdicts

| Vertical                 | Verdict                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `bank.loans`             | Done; reference implementation. Gaps (`PriceSource` adapter, book-walking venue) are disclosed ports |
| `bank.earn`              | May claim Done; yield pays from `houseFees`                                                          |
| `bank.cards` ledger half | Buildable today from the loans template (`CardIssuerAdapter` + `card-sim`)                           |
| `bank.cards` live rail   | §13 forever; lands on `socket.live-issuer`                                                           |
| `bank.ramps` crypto leg  | Buildable today over `crypto-native`                                                                 |
| `bank.ramps` fiat leg    | §13 forever; lands on `socket.psp-partners`                                                          |
| `bank.sovereign-card`    | Not agent-completable; the JIT contract is Shehzad's protocol board                                  |
| `margin`                 | Not a vertical, do not create the row; perp margin is `trade.futures`                                |

Three distinct things: a §13 socket (a counterparty we cannot become; remedy is a commercial relationship), a Class X gate (working code a human must decide to point at real money; not a socket), and unbuilt (only time missing; most often mislabelled §13).

## Bar (from `bank.loans`)

- Seize, sell and repay is one posting, because a lock cannot close the window it releases.
- A missing counterparty is a refusal (`bank.no_liquidation_counterparty`), never a default.
- A loss that cannot be named cannot be absorbed: `loanBadDebt` fails when the insurance fund is empty.
- Gaps are disclosed in code.

## Tracker corrections

1. `bank.earn` gets `status: 'done'` on the evidence on main.
2. Strike "Class X issuer keys" from the `bank.earn` note (copied from `bank.cards`).
3. `bank.cards` and `bank.ramps` split into a ledger half that can reach Done and a rail half pointing at its socket row.
4. `socket.live-issuer` gets a one-sentence reason: a card-scheme sponsor and issuing BIN are a commercial relationship, not code.

## Marks vocabulary (futures reuse it verbatim)

Binding: `MarkQuality` (`'mid' | 'last' | 'index'`), the four-field `MarkPolicy`, gates `acceptableForMarking` / `acceptableForLiquidation`, codes `bank.mark_unusable` and `bank.mark_invalid`.

- Warnings tolerate a stale mark; seizures do not.
- `last` is not a liquidation basis (`liquidationQualities: ['index', 'mid']`).
- A missing mark is omitted from the map, never zero.
- The deviation breaker is integer-only and rounds up; no floats.

## Done bar

Every value movement is a `packages/ledger-client` recipe; amounts are decimal strings on the wire and scaled bigint in memory; every refusal has a named code; a socket-dependent half is split out and named; empty renders empty; the tracker row states the residual.

## Owner only

Any live rail (card programme, sponsor bank, PSP contract); Class X; the `bank.sovereign-card` on-chain half (Shehzad's board); changing the §13 test.
