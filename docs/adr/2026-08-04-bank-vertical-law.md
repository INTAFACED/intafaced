# ADR: when a bank vertical may say Done, and when it is a §13 socket

Accepted 2026-08-04, owner decision (D-S-09); settled. Custody (OWNER 226): loans, earn, cards and ramps parts apply when the custodial layer is on.

> **A bank vertical is a §13 socket only when the missing piece is a counterparty the platform cannot become.** Test: could this platform, with unlimited engineering time and no third party's signature, produce it? If yes, it is work.

Index price and book depth are not sockets (we own `svc-trade`); an issuing BIN and money-transmission permission are. A Class X gate (working code a human must decide to point at real money) is not a socket; unbuilt is not a socket.

- `bank.loans` Done, reference implementation (gaps disclosed ports). `bank.earn` may claim Done (yield pays from `houseFees`). `bank.cards` ledger half and `bank.ramps` crypto leg are buildable now; live card rail (`socket.live-issuer`) and fiat leg (`socket.psp-partners`) are §13 forever. `bank.sovereign-card` is Shehzad's protocol board. `margin` is not a vertical; perp margin is `trade.futures`.
- Bar: seize, sell and repay is one posting; a missing counterparty refuses (`bank.no_liquidation_counterparty`); `loanBadDebt` fails when the insurance fund is empty; gaps disclosed in code. A vertical doing only three of the four may not claim its half of Done.
- Tracker corrections: (1) `bank.earn` gets `status: 'done'`; (2) strike "Class X issuer keys" from its note; (3) split `bank.cards` and `bank.ramps` into ledger half and rail half pointing at its socket row; (4) `socket.live-issuer` gets a one-sentence reason (card-scheme sponsor and BIN are commercial, not code).
- Futures reuse verbatim: `MarkQuality`, four-field `MarkPolicy`, `acceptableForMarking` / `acceptableForLiquidation`, `bank.mark_unusable` / `bank.mark_invalid`. Warnings tolerate stale marks, seizures do not; `last` is no liquidation basis; a missing mark is omitted, never zero; the deviation breaker is integer-only, rounds up.
- Done bar: every value movement a `packages/ledger-client` recipe; socket-dependent half split out and named; tracker row states the residual.
- Owner only: any live rail (card programme, sponsor bank, PSP contract); Class X; `bank.sovereign-card` on-chain half; changing the §13 test.
