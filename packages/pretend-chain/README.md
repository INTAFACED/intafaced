# pretend-chain

A network in memory, for tests. Behind its one address stand several nodes: one is right, one is late, one stands still, one is on a branch that the network has left. It speaks the JSON-RPC that viem asks, and has Circle's USDC on it. Nothing in the product may import it.

## In ten lines

```ts
import { anyMix, Provider, Usdc, World } from '@intafaced/pretend-chain';

const world = new World({ chainId: 84532, speed: 'brisk', seed }); // 'base', 'ethereum', 'arbitrum' for their real pace
const usdc = new Usdc(world, TOKEN); // usdc.give(wallet, 5_000_000n), usdc.pay(...), usdc.block(...)
const provider = new Provider(world, { ...anyMix(seed), seed }); // or ORDINARY, RARE, CALM, or nodes of your own
const url = await provider.listen(); // over HTTP: give it to your service as its RPC address
const client = createPublicClient({
  transport: custom({ request: provider.request }, { retryCount: 0 }),
  cacheTime: 0,
}); // or in-process
await world.blocks(3); // `pass(seconds)`, `jump(seconds)` without the blocks between
await world.replace({ blocks: 2, keep: 0.5, leftGrows: true }); // blocks are replaced; one node stays with the old ones
provider.calm = true; // the end of a run: only sound nodes answer, all must come right
usdc.movements(); // the judge: what really moved, by which signature, final or not
console.log(provider.told()); // when a test fails: which node said what
```

`world` knows the truth. Only the test may ask it; the service asks the provider.

## One fault on purpose

This is how the payout desk's fault was shown: one node is on a dead branch, and it is asked for logs and for the contract's word.

```ts
const provider = new Provider(world, {
  nodes: [
    { name: 'fine', kind: 'fine' },
    { name: 'left', kind: 'left' },
  ],
});
await world.replace({ blocks: 1, leftGrows: true });
world.send({ from: STRANGER, to: DESK, data: approvedCall });
await world.blocks(1);
provider.aim = ({ method }) => ({
  node: method === 'eth_getLogs' || method === 'eth_call' ? 'left' : 'fine',
});
```

`aim` can also give a `fault`: `error`, `cut`, `dropped`, `lost`, `null`, `noLogs`, `halfLogs`. `onQuestion` runs before an answer, so blocks can be replaced in the middle of a reading. `node(name).stop()` makes one stand still from now on. What else a node can do is in `src/node.ts`, what else the address can do in `src/provider.ts`.

## A contract of your own

`world.add(contract)`. A contract says what it starts with, how that is copied, and what a call does. `call.call(TOKEN, data)` calls the token as your contract; `throw new Reverted('its words')` undoes everything.

## The same run again

What becomes of a question follows from the seed, the question and how often it was asked before, never from the time. Two things can still differ: a limit counted in real seconds (`limits.clock: 'world'` avoids that), and a service that makes random keys or ids, because its questions are then other ones. `provider.fates()` gives what happened; `again` in the options plays it once more.

## Does it find anything?

Measured on 25 December 2026, before it came into this repository, on two versions of our own services with a known fault. The tests were red there, as they should be.

- Checkout: a buyer is charged twice. The story takes 2 to 4 seconds.
- Payout desk: a payout that was paid for good is called expired. The story takes 1 to 2 seconds.
- Both are stories that name the bad node. By chance alone, 60 random seeds do not find the payout desk's fault yet, and checkout's random run with chance alone stops at an answer that its test doesn't expect. So write the stories you know, and don't rely on the mixes only.
- With one sound node the random runs of both find nothing (30 seeds of checkout, 60 of the payout desk).

## Where it is kinder than the real thing

Compared on 23 December 2026 with publicnode.com on Base and Ethereum Sepolia (`REAL=1 npx vitest run`, reads only): fields of blocks, receipts and logs, the token's refusals, and the words for blocks that are not there. The sound node gave the same, apart from an empty `data` in one refusal. What is missing:

- **Gas.** Nobody runs out of it, gas has one price, everybody has enough ether, and an estimate is a rough number.
- **Base's extra fields**, `l1Fee` among them. A cost worked out from a receipt is too low.
- **Websockets, filters and subscriptions.** Only questions and answers.
- **Proofs.** The hashes of state, receipts and transactions in a block are zeros. Parent hashes and bloom filters are right.
- **Transactions without a signature.** `world.send` takes any sender. What the service sends itself is checked.
- **The pool** keeps everything for ever, and all sound nodes have the same one.
- **The token** has no minting, `permit`, roles or upgrade. Contracts of yours are written a second time in TypeScript, so they need a test of their own against the real one.
- **Limits** are a simple allowance per second. Real addresses differ and don't say how they count.
- **Our clock** is not in here. A feature sets it itself, against `world.seconds`.
