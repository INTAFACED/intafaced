import { afterAll, beforeAll, expect, it } from 'vitest';
import { readChain } from '../../src/chain/scanner.js';
import type { Address, Hex } from 'viem';
import { createPayout, findPayout, retryReturned, withdraw } from '../../src/domain/payouts.js';
import { sha256 } from '../../src/ids.js';
import type { Sql } from '../../src/store/db.js';
import { retriesView } from '../../src/store/views.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, approvedAgain, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

let sql: Sql;
let stop: () => Promise<void>;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

it('while a payout is being made, looking for it says "not known", and never that there is none', async () => {
  const chain = new SimChain(addressOf(9));
  const app = simApp(sql, chain, addressOf(9), 600);
  const holder = await simFirm(sql, addressOf(1));
  const make = () => {
    const lines = [{ address: addressOf(2), amount: '1', reference: 'one' }];
    return createPayout(app, { holder, keyed: { key: 'k', hash: sha256('k') }, input: { title: 'Sim', list: { lines } } });
  };
  expect(await findPayout(app, holder, 'k')).toBeNull();
  // The node takes its time over the addresses.
  let answer: () => void = () => undefined;
  const slow = new Promise<void>((resolve) => (answer = resolve));
  const real = chain.checkAddresses;
  chain.checkAddresses = async (list) => {
    await slow;
    return real(list);
  };
  const [one, two] = [make(), make()];
  await expect(findPayout(app, holder, 'k')).rejects.toMatchObject({ code: 'payout_desk.not_known' });
  expect(await findPayout(app, holder, 'other')).toBeNull();
  expect(await findPayout(app, { ...holder, firmId: holder.keyId }, 'k')).toBeNull();
  answer();
  expect(await one).toBe(await two);
  expect((await findPayout(app, holder, 'k'))?.id).toBe(await one);

  // One that fails leaves nothing behind.
  chain.checkAddresses = () => Promise.reject(new Error('down'));
  const lines = [{ address: addressOf(2), amount: '1' }];
  await expect(createPayout(app, { holder, keyed: { key: 'x', hash: 'x' }, input: { title: 'Sim', list: { lines } } })).rejects.toThrow();
  expect(await findPayout(app, holder, 'x')).toBeNull();
});

it('everybody who was paid again is found from the first payout: through every retry, also a withdrawn one, oldest first', async () => {
  const chain = new SimChain(addressOf(9));
  const app = simApp(sql, chain, addressOf(9), 600);
  const firm = addressOf(1);
  const holder = await simFirm(sql, firm);
  chain.mine([{ kind: 'move', who: firm, units: 1_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  const [ann, bob] = [
    { address: addressOf(11), amount: '1', reference: 'ann' },
    { address: addressOf(12), amount: '2', reference: 'bob' },
  ];
  /** Paid and final, while the token refuses these people. */
  const pay = async (call: Hex, refused: Address[]) => {
    chain.mine(refused.map((who) => ({ kind: 'block', who })));
    chain.stranger(call, 'pay');
    chain.mine(refused.map((who) => ({ kind: 'unblock', who })));
    chain.pass(FINAL_AFTER + 5);
    await readChain(app);
  };
  const states = async (id: string) =>
    (await retriesView(app, id)).map((r) => [r.id, r.retryOf, r.outcome, r.lines.map((l) => `${l.reference} ${l.state}`).join(', ')]);

  const first = await approved(app, holder, [ann, bob]);
  expect(await states(first.id)).toEqual([]);
  await pay(first.call, [ann.address, bob.address]);
  const second = await retryReturned(app, holder, first.id);
  expect(await states(first.id)).toEqual([[second, first.id, 'open', 'ann listed, bob listed']]);
  await withdraw(app, holder, second);
  const third = await retryReturned(app, holder, first.id);
  await pay((await approvedAgain(app, holder, third)).call, [bob.address]);
  const fourth = await retryReturned(app, holder, third);
  await pay((await approvedAgain(app, holder, fourth)).call, []);
  expect(await states(first.id)).toEqual([
    [second, first.id, 'never', 'ann not_paid, bob not_paid'],
    [third, first.id, 'paid', 'ann paid, bob returned'],
    [fourth, third, 'paid', 'bob paid'],
  ]);
  expect((await retriesView(app, first.id)).every((r) => !('approveUrl' in r) && !('approval' in r))).toBe(true);
  expect(await states(third)).toHaveLength(1);
  // Somebody else's payout is not among them.
  const other = await approved(
    app,
    holder,
    [
      { ...ann, amount: '7', reference: 'other' },
      { address: addressOf(13), amount: '1' },
    ],
    'Another',
  );
  expect(await states(other.id)).toEqual([]);
  expect(await states(first.id)).toHaveLength(3);
});
