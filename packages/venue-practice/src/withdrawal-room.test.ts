import { expect, it } from 'vitest';
import {
  decodeVenueWire,
  encodeVenueWire,
  PRACTICE_VENUE_ID as venueId,
  subAccountTransferAssetOf,
  withdrawalAssetOf,
} from '@intafaced/venue-contracts';
import { a, BTC, exit, key, market, money, order, person, send, signed, world } from './practice.testkit.js';

function customer(name: string) {
  const who = person(name);
  return { ...who, account: { ...who.account, venueId } };
}

it('rechecks a signed withdrawal on the same state as the debit and lets it through after the position closes', async () => {
  const w = world({ start: '2000', venueId });
  const who = customer('money-out');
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
  expect((await w.venue.accountSummary(who.account)).value.withdrawable).toBe(a('0'));
  expect((await room())?.why).toBe('BTC has no auto-sell.');
  expect(await send(w, who, exit('stop_loss', 'sell', { amount: '0.25', at: '44500' }))).toMatchObject(ok);
  const before = await money(w, who);
  const denied = await room();
  expect(denied?.allowed).toBe(false);
  expect(denied?.most).toBeLessThan(amount);
  expect((await w.venue.accountSummary(who.account)).value.withdrawable).toBe(denied?.most);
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

it('keeps an approved session and a funded strategy separate from what can leave the main account', async () => {
  const w = world({ venueId, start: '2000' });
  const who = customer('session');
  const ok = { definite: true, accepted: true };
  const agentAddress = person('session-key').wallet.address;
  expect(
    await send(w, who, { kind: 'approve_agent', agentAddress, agentName: 'desk', validUntil: new Date(w.now + 86_400_000) }),
  ).toMatchObject(ok);
  const opened = await send(w, who, { kind: 'create_sub_account', name: 'strategy', subAccountKey: key('strategy') });
  if (!opened.definite || !opened.accepted || !opened.venueRef) throw new Error('No strategy account');
  expect(
    await send(w, who, {
      kind: 'sub_account_transfer',
      subAccount: opened.venueRef,
      amount: a('1000'),
      asset: subAccountTransferAssetOf({}, 'USDC'),
      direction: 'into_sub_account',
      moveKey: key('fund'),
    }),
  ).toMatchObject(ok);
  expect((await w.venue.accountSummary(who.account)).value.withdrawable).toBe(a('1000'));
  expect(
    await send(w, who, {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount: a('1000'),
      destination: who.wallet.address,
      withdrawalKey: key('session-out'),
    }),
  ).toMatchObject(ok);
  expect(await money(w, who)).toBe('0');
  expect(await money(w, { ...who, account: { ...who.account, subAccount: opened.venueRef } })).toBe('1000');
});

it('reserves the unpaid funding hour and allows the rest down to the last millionth', async () => {
  const w = world({ venueId });
  const who = customer('funding');
  const price = '100000';
  const tick = () => {
    w.book('BTC', { bid: price, ask: price });
    w.venue.onPrices({
      coin: 'BTC',
      mark: price,
      oracle: price,
      funding: '0.0001',
      dayOpen: null,
      openInterest: null,
      dayBaseVolume: null,
      dayVolume: null,
    });
  };
  tick();
  expect(await send(w, who, market('buy', { amount: '0.1', price }))).toMatchObject({ accepted: true });
  const hour = Date.parse('2026-12-22T11:00:00Z');
  w.now = hour - 60;
  tick();
  w.now = hour;
  w.venue.tick();
  await w.venue.settleFunding();
  expect(await send(w, who, market('sell', { amount: '0.1', price, reduceOnly: true }))).toMatchObject({ accepted: true });
  const all = a(await money(w, who)) - a('1');
  expect((await w.venue.accountSummary(who.account)).value.withdrawable).toBe(all);
  const take = (amount: bigint) =>
    send(w, who, {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount,
      destination: who.wallet.address,
      withdrawalKey: key('funding-out'),
    });
  expect(await take(all + a('0.000001'))).toMatchObject({ accepted: false });
  expect(await take(all)).toMatchObject({ accepted: true });
  expect(await money(w, who)).toBe('1');
});

it('quotes a protected trade down to a payable amount and stops quoting when its prices expire', async () => {
  const w = world({ venueId });
  const who = customer('protected');
  w.live('BTC', { bid: '100000', ask: '100010' });
  expect(await send(w, who, market('buy', { amount: '0.05', price: '101000' }))).toMatchObject({ accepted: true });
  expect(await send(w, who, exit('stop_loss', 'sell', { amount: '0.05', at: '96000' }))).toMatchObject({ accepted: true });
  const quote = async () => (await w.venue.accountSummary(who.account)).value.withdrawable;
  const limit = await quote();
  expect(limit).toBeGreaterThan(a('1'));
  if (limit === undefined) throw new Error('No withdrawal quote');
  expect((await w.venue.practiceWithdrawal(who.account, limit + a('0.01'))).value?.allowed).toBe(false);
  expect((await w.venue.practiceWithdrawal(who.account, limit)).value?.allowed).toBe(true);
  w.book('BTC', { bid: '100000', ask: '100010', size: '0.001' });
  expect(await quote()).toBeUndefined();
  expect((await w.venue.practiceWithdrawal(who.account, limit)).value).toBeNull();
  w.live('BTC', { bid: '100000', ask: '100010' });
  expect(await quote()).toBe(limit);
  w.now += 61_000;
  expect(await quote()).toBeUndefined();
  expect((await w.venue.practiceWithdrawal(who.account, limit)).value).toBeNull();
  w.live('BTC', { bid: '100000', ask: '100010' });
  const take = (amount: bigint) =>
    send(w, who, {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount,
      destination: who.wallet.address,
      withdrawalKey: key('protected-out'),
    });
  expect(await take(limit + a('0.01'))).toMatchObject({ accepted: false });
  expect(await take(limit)).toMatchObject({ accepted: true });
});

it('carries an approval across the service wire with a resting coin purchase', async () => {
  const w = world({ venueId });
  const who = customer('coin-order');
  w.live('BTC', { bid: '100000', ask: '100010' });
  expect(await send(w, who, order('buy', { symbol: 'BTC-USDC', amount: '0.01', price: '95000' }))).toMatchObject({ accepted: true });
  const room = await w.venue.practiceWithdrawal(who.account, a('51'));
  expect(room.value?.allowed).toBe(true);
  expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(room))))).toEqual(room);
  expect((await w.venue.accountSummary(who.account)).value.withdrawable).toBeLessThan(a('10000'));
});
