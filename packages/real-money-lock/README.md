# @intafaced/real-money-lock

Whether this very build may move real money. It holds no key and signs nothing. Without everything below it says no, with a typed `RealMoneyRefusedError` (`refused.ts` names every reason).

- `APP_ENV` is exactly `prod`, and no beta posture stands beside it.
- The program knows the commit it was built from. The image writes `/app/.built-from` while it is built (`--build-arg BUILT_FROM=<commit>`); no setting can.
- `REAL_MONEY_FOUNDERS` holds the two founders' public addresses. It is the owner's, and blank until the owner fills it in.
- `REAL_MONEY_RELEASE_FILE` is the path of `{ "text": …, "signatures": [ …, … ] }`. Both founders signed exactly that text with their wallet's "sign message". `releaseText` is the one way to write it: the commit, what it allows (`trade`, `send`), the accounts, the largest amount, the largest total in 24 hours, and the end.

## Sign a release

`node packages/real-money-lock/dist/sign.js --file release.json --founder 0x… --commit … --accounts 0x… --allows trade --largest 50 --day 100 --ends 2027-02-01T12:00:00Z` writes it and opens a page on this computer where the first founder signs with their own wallet. The second runs it with `--file` and `--founder` alone. The file holds no secret.

## Ask it

```ts
const lock = await RealMoneyLock.open({ tally: new TallyFile('/app/.data/real-money.sqlite') }); // throws, and the program doesn't start

await lock.check(move); // before something is prepared for a signature: says no early, counts nothing
const counted = await lock.take(move); // right before it goes out: counted on the disk first, or refused
// answered with a definite no, and `counted` is true: await lock.giveBack(move)
// no answer: leave it. It stays counted, because it may have arrived.
```

`move` is `{ purpose: 'trade' | 'send', key, account, usd }`. `key` is what the move is for, the same on every try. `usd` is rounded up; `null` is refused.

- **The release is read anew for every move.** Take the file away and nothing opens any more, without a restart.
- **Closing, cancelling and taking one's own money out never ask the lock.** With `evenIfEnded` a program starts for these after the end; whatever opens is refused as `release_ended`.
- **A service with a database keeps the tally there:** implement `Tally` (`tally.ts` says the four things it must hold). Each program counts its own, and trading and sending are counted apart.
