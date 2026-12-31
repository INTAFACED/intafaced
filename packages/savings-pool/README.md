# savings-pool

Two contracts for the practice chain, and what a wallet signs for them.

- `Savings.sol` moves a person's dollars between their own wallet and their own savings, and nowhere else. They sign once which pool, how much always stays in the wallet, how much may lie in the pool at most, and until when. The shares are theirs, so they can also go to the pool themselves, without us. It belongs to nobody and can't be changed.
- `PracticePool.sol` is **practice only**: a pool by ERC-4626 with one borrower, which is a program of ours. A share is worth more only once interest has arrived and less as soon as a loan is lost, and what is lent out can't be taken out.

Both refuse to be made on any chain but a test one.

`pnpm contract:build` writes `src/artifact.ts`. `pnpm test:forge` runs the contracts' own tests against Circle's real USDC code.
