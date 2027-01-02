# savings-pool

Three contracts for the practice chain, and what a wallet signs for them.

- `Savings.sol` moves a person's dollars between their own wallet and their own savings. They sign once which pool, how much always stays in the wallet, how much may lie in the pool at most, and until when. One number stands for one plan. The shares are theirs, so they can also go to the pool themselves, without us. It belongs to nobody and can't be changed.
  - Nothing goes in while the dollars trade below $0.99 or above $1.01, or nobody has said for a day what they trade at. What comes out never waits for a price.
  - `payWith` pays somebody out of wallet and savings in one go, by the payment's own signature. Anybody may hand it in, and it does both or neither.
- `PracticePool.sol` is **practice only**: a pool by ERC-4626 with one borrower, which is a program of ours. A share is worth more only once interest has arrived and less as soon as a loan is lost, and what is lent out can't be taken out.
- `PracticePrice.sol` is **practice only** too: what a dollar trades at, in the words of a real price feed.

All refuse to be made on any chain but a test one.

The address of a contract follows from its code. What somebody signed for the contract before this one stays good there: `firstSavingsPlace`, whose code is kept in `src/first.ts`. So a change here adds a new place beside the old ones and never takes one away.

`pnpm contract:build` writes `src/artifact.ts`. `pnpm test:forge` runs the contracts' own tests against Circle's real USDC code.
