import { expect, it } from 'vitest';
import { withdrawalAssetOf } from '@intafaced/venue-contracts';
import { a, BTC, exit, key, market, money, person, send, signed, world } from './practice.testkit.js';

it('rechecks a signed withdrawal on the same state as the debit and lets it through after the position closes', async () => {
  const w = world({ start: '2000' });
  const who = person('money-out');
  const amount = a('51');
  const withdraw = () => ({
    kind: 'withdraw' as const,
    asset: withdrawalAssetOf({}, 'USDC'),
    amount,
    destination: who.wallet.address,
    withdrawalKey: key('out'),
  });
  const room = async () => (await w.venue.practiceWithdrawal(who.account, amount)).value;
  const ok = { accepted: true, definite: true };
  w.live('BTC', { bid: '50000', ask: '50000' });
  expect(await send(w, who, market('buy', { amount: '0.1', price: '50000' }))).toMatchObject(ok);
  w.live('BTC', { bid: '52000', ask: '52000' });
  expect(await send(w, who, market('sell', { amount: '0.1', price: '52000', reduceOnly: true }))).toMatchObject(ok);
  expect(await room()).toMatchObject({ allowed: true });
  const ready = await signed(w, who, withdraw());
  expect(await send(w, who, { kind: 'update_leverage', symbol: BTC, leverageBps: 100000, marginMode: 'cross' })).toMatchObject(ok);
  expect(await send(w, who, market('buy', { amount: '0.25', price: '52000' }))).toMatchObject(ok);
  expect(await send(w, who, exit('stop_loss', 'sell', { amount: '0.25', at: '44500' }))).toMatchObject(ok);
  const before = await money(w, who);
  const denied = await room();
  expect(denied?.allowed).toBe(false);
  expect(denied?.most).toBeLessThan(amount);
  expect(await w.venue.submit(ready.prepared, ready.signature)).toMatchObject({
    definite: true,
    accepted: false,
    refusal: { code: 'insufficient_balance' },
  });
  expect(await money(w, who)).toBe(before);
  expect(await send(w, who, market('sell', { amount: '0.25', price: '52000', reduceOnly: true }))).toMatchObject(ok);
  expect(await room()).toMatchObject({ allowed: true });
  expect(await send(w, who, withdraw())).toMatchObject(ok);
});
