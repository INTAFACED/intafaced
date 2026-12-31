import { expect, it } from 'vitest';
import { abs, formatAmount } from '@intafaced/ledger-client/money';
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

/** As the service reads it: over the wire, where a field that can't be empty breaks the whole answer. */
const overWire = <T>(answer: T): T => {
  const read = decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(answer)))) as T;
  expect(read).toEqual(answer);
  return read;
};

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
  expect((await room())?.why).toMatch(/^Your BTC trade has no auto-sell, so up to \$13,[\d.]+ stays behind it\.$/);
  expect(await send(w, who, exit('stop_loss', 'sell', { amount: '0.25', at: '44500' }))).toMatchObject(ok);
  const before = await money(w, who);
  const denied = await room();
  expect(denied?.allowed).toBe(false);
  expect(denied?.most).toBeLessThan(amount);
  expect((await w.venue.accountSummary(who.account)).value.withdrawable).toBe(denied?.most);
  // Its auto-sell comes after the forced close, so nothing may leave and no amount says how much it needs.
  expect(overWire((await w.venue.accountSummary(who.account)).value).heldBack).toMatchObject([{ what: 'trade', symbol: BTC, upTo: null }]);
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

// Catches: money that left before a fresh start and can't be found after it, so that somebody takes it out once more.
it('still finds what was paid out after its account was put aside', async () => {
  const w = world({ start: '2000', venueId });
  const who = customer('before-fresh');
  const intent = {
    kind: 'withdraw' as const,
    asset: withdrawalAssetOf({}, 'USDC'),
    amount: a('51'),
    destination: who.wallet.address,
    withdrawalKey: key('before'),
  };
  const { prepared, signature } = await signed(w, who, intent);
  expect(await w.venue.submit(prepared, signature)).toMatchObject({ definite: true, accepted: true });
  w.venue.settleWithdrawal(who.account, prepared.nonce, { outcome: 'done', txHash: `0x${'ab'.repeat(32)}` });
  const read = async () => (await w.venue.withdrawal(who.account, prepared.nonce)).value;
  const before = await read();
  expect(before?.amount).toBe(a('51'));
  const { turn } = (await w.venue.practiceRuns(who.account)).value;
  await w.venue.startRun(who.account, { turn, start: a('10000') });
  expect(await money(w, who)).toBe('10000');
  expect(await read()).toEqual(before);
  expect((await w.venue.withdrawal(customer('somebody-else').account, prepared.nonce)).value).toBeNull();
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
  expect((await w.venue.practiceWithdrawal(who.account, limit)).value).toMatchObject({ allowed: false });
  w.live('BTC', { bid: '100000', ask: '100010' });
  expect(await quote()).toBe(limit);
  w.now += 61_000;
  expect(await quote()).toBeUndefined();
  const old = overWire((await w.venue.practiceWithdrawal(who.account, limit)).value);
  expect(old).toMatchObject({ allowed: false, why: 'The BTC price is old.' });
  expect(old).not.toHaveProperty('most');
  expect(overWire((await w.venue.accountSummary(who.account)).value).heldBack).toMatchObject([
    { what: 'unread', words: 'The BTC price is old.' },
  ]);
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

// Catches: money that goes to an account beside the main one from behind an open trade, whose forced close then comes before its auto-sell.
it('lets no more go to an account beside than the open trades can spare, asked before the signature and at the move itself', async () => {
  const w = world({ start: '2000', venueId });
  const who = customer('beside-out');
  const ok = { accepted: true, definite: true };
  w.live('BTC', { bid: '52000', ask: '52000' });
  const opened = await send(w, who, { kind: 'create_sub_account', name: 'idea', subAccountKey: key('idea') });
  if (!opened.definite || !opened.accepted || !opened.venueRef) throw new Error('No account beside');
  const beside = { ...who, account: { ...who.account, subAccount: opened.venueRef } };
  const move = (amount: bigint, direction: 'into_sub_account' | 'out_of_sub_account' = 'into_sub_account') => ({
    kind: 'sub_account_transfer' as const,
    subAccount: opened.venueRef ?? '',
    direction,
    asset: subAccountTransferAssetOf({}, 'USDC'),
    amount,
    moveKey: key('move'),
  });
  const forcedClose = async () => (await w.venue.positions(who.account)).value[0]?.liquidationPrice;
  // Less than paying out costs still moves: between their own accounts nothing is taken.
  expect(await send(w, who, move(a('0.37')))).toMatchObject(ok);
  expect(await send(w, who, move(a('0.37'), 'out_of_sub_account'))).toMatchObject(ok);
  const early = await signed(w, who, move(a('51')));

  expect(await send(w, who, { kind: 'update_leverage', symbol: BTC, leverageBps: 100000, marginMode: 'cross' })).toMatchObject(ok);
  expect(await send(w, who, market('buy', { amount: '0.25', price: '52000' }))).toMatchObject(ok);
  await expect(signed(w, who, move(a('51')))).rejects.toThrow('Your BTC trade has no auto-sell');
  expect(await send(w, who, exit('stop_loss', 'sell', { amount: '0.25', at: '44500' }))).toMatchObject(ok);
  const [before, at] = [await money(w, who), await forcedClose()];
  await expect(signed(w, who, move(a('51')))).rejects.toThrow('can spare up to 0 USDC');
  expect(await w.venue.submit(early.prepared, early.signature)).toMatchObject({
    definite: true,
    accepted: false,
    refusal: { code: 'insufficient_balance' },
  });
  expect([await money(w, who), await money(w, beside), await forcedClose()]).toEqual([before, '0', at]);

  // With a nearer auto-sell the trades can spare some of it, to the cent.
  expect(await send(w, who, market('sell', { amount: '0.15', price: '52000', reduceOnly: true }))).toMatchObject(ok);
  const most = (await w.venue.practiceWithdrawal(who.account, a('100000'))).value?.most ?? a('0');
  expect(most).toBeGreaterThan(a('51'));
  // The exchange itself would let more of it go.
  const { free } = (await w.venue.accountSummary(who.account)).value;
  expect(free).toBeGreaterThan(most);
  await expect(signed(w, who, move(free))).rejects.toThrow(`can spare up to ${formatAmount(most)} USDC`);
  expect(await send(w, who, move(most))).toMatchObject(ok);
  const close = await forcedClose();
  expect(close?.known === false || (close?.known && close.value < a('44500'))).toBe(true);
  expect(await send(w, who, market('sell', { amount: '0.1', price: '52000', reduceOnly: true }))).toMatchObject(ok);
  expect(await send(w, who, move(a('51')))).toMatchObject(ok);
});

// Catches: money taken out of an account beside the main one from behind a trade that is kept there, whose forced close then comes before its auto-sell.
it('lets no more leave an account beside than the trade kept there can spare, and all of it once that is closed', async () => {
  const w = world({ start: '20000', venueId });
  const who = customer('kept-beside');
  const ok = { accepted: true, definite: true };
  w.live('BTC', { bid: '52000', ask: '52000' });
  const opened = await send(w, who, { kind: 'create_sub_account', name: 'idea', subAccountKey: key('idea') });
  if (!opened.definite || !opened.accepted || !opened.venueRef) throw new Error('No account beside');
  const beside = { ...who, account: { ...who.account, subAccount: opened.venueRef } };
  const move = (amount: bigint, direction: 'into_sub_account' | 'out_of_sub_account' = 'out_of_sub_account') => ({
    kind: 'sub_account_transfer' as const,
    subAccount: opened.venueRef ?? '',
    direction,
    asset: subAccountTransferAssetOf({}, 'USDC'),
    amount,
    moveKey: key('move'),
  });
  const forcedClose = async () => (await w.venue.positions(beside.account)).value[0]?.liquidationPrice;
  const isBehind = async () => {
    const close = await forcedClose();
    return close?.known === false || (close?.known === true && close.value < a('44500'));
  };
  expect(await send(w, who, move(a('5000'), 'into_sub_account'))).toMatchObject(ok);
  const early = await signed(w, who, move(a('3500')));
  expect(await send(w, beside, { kind: 'update_leverage', symbol: BTC, leverageBps: 200000, marginMode: 'cross' })).toMatchObject(ok);
  expect(await send(w, beside, market('buy', { amount: '0.25', price: '52000' }))).toMatchObject(ok);
  expect(await send(w, beside, exit('stop_loss', 'sell', { amount: '0.25', at: '44500' }))).toMatchObject(ok);
  expect(await isBehind()).toBe(true);
  // What the exchange itself would let go of its margin.
  const { free, withdrawable } = (await w.venue.accountSummary(beside.account)).value;
  expect(free).toBeGreaterThan(a('3500'));
  const before = [await money(w, who), await money(w, beside)];
  const outcome = await w.venue.submit(early.prepared, early.signature);
  expect(await isBehind()).toBe(true);
  expect(outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'insufficient_balance' } });
  expect([await money(w, who), await money(w, beside)]).toEqual(before);
  const most = withdrawable ?? a('0');
  expect(most).toBeGreaterThan(a('100'));
  expect(most).toBeLessThan(free);
  await expect(signed(w, who, move(most + a('1')))).rejects.toThrow(
    new RegExp(
      `The trades on this account can spare up to ${formatAmount(most)} USDC\\. Your BTC trade needs \\$[\\d,.]+ more behind it, .* For the rest, close what is open there first\\.`,
    ),
  );
  expect(await send(w, who, move(most))).toMatchObject(ok);
  expect(await isBehind()).toBe(true);
  // Nobody can tell while the price is unread, and then nothing leaves from behind an open trade.
  w.now += 61_000;
  expect((await w.venue.accountSummary(beside.account)).value.withdrawable).toBeUndefined();
  await expect(signed(w, who, move(a('0.01')))).rejects.toThrow(
    'is not known right now. The BTC price is old. Close them first, or ask again in a moment.',
  );
  w.live('BTC', { bid: '52000', ask: '52000' });
  expect(await send(w, beside, market('sell', { amount: '0.25', price: '52000', reduceOnly: true }))).toMatchObject(ok);
  // With nothing open all of it goes, also while no price can be read.
  w.now += 61_000;
  expect(await send(w, who, move(a(await money(w, beside))))).toMatchObject(ok);
  expect(await money(w, beside)).toBe('0');
});

/** To the nearest cent, half a cent up: the rounding of `money` in the app (`base/format.ts`). */
const halfUp = (amount: bigint): bigint => ((amount + a('0.005')) / a('0.01')) * a('0.01');

// Catches: "Your BTC trade needs $5,979.84 more behind it" beside "Kept back $5,979.83" (#21518).
it('names the same cent as "Kept back" for every part of a cent, for one trade and for two, also where it refuses', async () => {
  const w = world({ start: '10000', venueId });
  const who = customer('same-cent');
  const ok = { accepted: true, definite: true };
  const sent = async (intent: Parameters<typeof send>[2]) => expect(await send(w, who, intent)).toMatchObject(ok);
  w.live('BTC', { bid: '50000', ask: '50000' });
  w.live('HYPE', { bid: '60', ask: '60' });
  const opened = await send(w, who, { kind: 'create_sub_account', name: 'idea', subAccountKey: key('idea') });
  if (!opened.definite || !opened.accepted || !opened.venueRef) throw new Error('No account beside');
  const subAccount = opened.venueRef;
  const named = (sentence: string | null | undefined, needs: string): bigint => {
    const [, its, dollars] = /Your (.+?) needs? \$([\d,]+\.\d\d) more behind /.exec(sentence ?? '') ?? [];
    expect(its).toBe(needs);
    return a((dollars ?? '').replaceAll(',', ''));
  };
  /** At each price what Money writes as "Kept back" (`have.ts`): what the account is worth, less what may leave and what lies behind the trades. */
  const sameCent = async (needs: string) => {
    const parts = new Set<bigint>();
    for (let price = 50_000; price < 50_100; price += 1) {
      w.live('BTC', { bid: `${price}`, ask: `${price}` });
      const { equity, withdrawable = a('0'), heldBack } = overWire((await w.venue.accountSummary(who.account)).value);
      const behind = (await w.venue.positions(who.account)).value.reduce((sum, { margin }) => sum + margin, a('0'));
      const keptBack = equity - withdrawable - behind;
      parts.add(keptBack % a('0.01'));
      expect(heldBack).toHaveLength(1);
      expect(named(heldBack?.[0]?.words, needs)).toBe(halfUp(keptBack));
      expect(named((await w.venue.practiceWithdrawal(who.account, a('9999'))).value?.why, needs)).toBe(halfUp(keptBack));
    }
    const all = [...parts];
    expect(all.some((part) => part > a('0') && part < a('0.005'))).toBe(true);
    expect(all).toContain(a('0.005'));
    expect(all.some((part) => part > a('0.005'))).toBe(true);
    const move = { kind: 'sub_account_transfer' as const, subAccount, direction: 'into_sub_account' as const, moveKey: key('move') };
    const { free, heldBack } = (await w.venue.accountSummary(who.account)).value;
    await expect(signed(w, who, { ...move, asset: subAccountTransferAssetOf({}, 'USDC'), amount: free })).rejects.toThrow(
      heldBack?.[0]?.words,
    );
  };
  await sent({ kind: 'update_leverage', symbol: BTC, leverageBps: 400000, marginMode: 'cross' });
  await sent(market('buy', { amount: '0.504', price: '50500' }));
  await sent(exit('stop_loss', 'sell', { amount: '0.504', at: '47000' }));
  await sameCent('BTC trade');
  await sent({ kind: 'update_leverage', symbol: 'HYPE-PERP', leverageBps: 50000, marginMode: 'cross' });
  await sent(market('sell', { symbol: 'HYPE-PERP', amount: '20', price: '59' }));
  await sent({ ...exit('stop_loss', 'buy', { symbol: 'HYPE-PERP', amount: '20', at: '63' }), price: a('69.3') });
  await sameCent('2 trades');
});

// Catches: thousands of dollars kept back beside trades that all have their stop, with no word about why.
it('says why less may leave where every trade has its stop, and takes the reason away with the trades', async () => {
  const w = world({ start: '10000', venueId });
  const who = customer('stopped-trades');
  w.live('BTC', { bid: '50000', ask: '50000' });
  w.live('HYPE', { bid: '60', ask: '60' });
  const summary = async () => overWire((await w.venue.accountSummary(who.account)).value);
  const sent = async (intent: Parameters<typeof send>[2]) =>
    expect(await send(w, who, intent)).toMatchObject({ accepted: true, definite: true });
  /** The one reason. Its dollars are what really stays, and the sentence writes them as every screen writes an exact amount. */
  const why = async () => {
    const { free, withdrawable, heldBack = [] } = await summary();
    expect(heldBack).toHaveLength(1);
    const [{ what, symbol, upTo, words }] = heldBack as [(typeof heldBack)[number]];
    const stays = free - (withdrawable ?? a('0'));
    expect(stays).toBeGreaterThan(a('100'));
    expect(upTo).toBe(stays);
    const said = /\$([\d,]+\.\d\d) /.exec(words)?.[1] ?? '';
    expect(a(said.replaceAll(',', ''))).toBe(halfUp(stays));
    return { what, symbol, words: words.replace(said, '…') };
  };
  await sent({ kind: 'update_leverage', symbol: BTC, leverageBps: 100000, marginMode: 'cross' });
  await sent(market('buy', { amount: '0.5', price: '50500' }));
  await sent(exit('stop_loss', 'sell', { amount: '0.5', at: '47000' }));
  expect(await why()).toEqual({
    what: 'trade',
    symbol: BTC,
    words: 'Your BTC trade needs $… more behind it, or the exchange could close it before its auto-sell does.',
  });

  // An auto-close at a price that may be missed keeps its own part. The trade beside it still needs some, and that is said as well.
  await sent({ kind: 'update_leverage', symbol: 'HYPE-PERP', leverageBps: 50000, marginMode: 'cross' });
  await sent(market('sell', { symbol: 'HYPE-PERP', amount: '20', price: '59' }));
  const loose = { ...exit('stop_loss', 'buy', { symbol: 'HYPE-PERP', amount: '20', at: '63' }), price: a('64') };
  await sent(loose);
  expect((await summary()).heldBack).toMatchObject([
    { what: 'trade', symbol: 'HYPE-PERP', words: expect.stringContaining('may never fill') },
    {
      what: 'trade',
      symbol: BTC,
      upTo: null,
      words: 'Your BTC trade needs some of it behind it too, or the exchange could close it before its auto-sell does.',
    },
  ]);
  await sent({ kind: 'cancel_order', symbol: 'HYPE-PERP', clientOrderKey: loose.clientOrderKey });
  await sent({ ...exit('stop_loss', 'buy', { symbol: 'HYPE-PERP', amount: '20', at: '63' }), price: a('69.3') });
  expect(await why()).toEqual({
    what: 'trade',
    symbol: null,
    words: 'Your 2 trades need $… more behind them, or the exchange could close one before its auto-close or auto-sell does.',
  });

  await sent(market('sell', { amount: '0.5', price: '49000', reduceOnly: true }));
  await sent(market('buy', { symbol: 'HYPE-PERP', amount: '20', price: '61', reduceOnly: true }));
  const after = await summary();
  expect(after.withdrawable).toBe(after.free);
  expect(after.heldBack).toBeUndefined();

  // Above 10× the exchange itself lets go less than lies free, and the reason names all that stays.
  await sent({ kind: 'update_leverage', symbol: BTC, leverageBps: 400000, marginMode: 'cross' });
  await sent(market('buy', { amount: '0.5', price: '50500' }));
  await sent(exit('stop_loss', 'sell', { amount: '0.5', at: '49500' }));
  expect(await why()).toEqual({
    what: 'trade',
    symbol: BTC,
    words: 'Your BTC trade needs $… more behind it, or the exchange could close it before its auto-sell does.',
  });
});

// Catches: all the free money of an account held back because one small order waits, or one small trade has no auto-sell, and nobody told why.
it('lets all the free money leave beside a small trade and a waiting order, and holds back what they need by name once they need it', async () => {
  const w = world({ start: '10000', venueId });
  const who = customer('small-trade');
  const ok = { accepted: true, definite: true };
  w.live('BTC', { bid: '50902', ask: '50902' });
  w.live('HYPE', { bid: '60', ask: '60' });
  const summary = async () => overWire((await w.venue.accountSummary(who.account)).value);
  expect(await send(w, who, { kind: 'update_leverage', symbol: BTC, leverageBps: 10000, marginMode: 'cross' })).toMatchObject(ok);
  expect(await send(w, who, { kind: 'update_leverage', symbol: 'HYPE-PERP', leverageBps: 10000, marginMode: 'cross' })).toMatchObject(ok);
  expect(await send(w, who, market('buy', { amount: '0.01172', price: '50902' }))).toMatchObject(ok);
  const stop = exit('stop_loss', 'sell', { amount: '0.01172', at: '49883' });
  expect(await send(w, who, stop)).toMatchObject(ok);
  expect(await send(w, who, order('buy', { symbol: 'HYPE-PERP', amount: '6', price: '50' }))).toMatchObject(ok);
  const before = await summary();
  expect(before.free).toBeGreaterThan(a('9100'));
  expect(before.withdrawable).toBe(before.free);
  expect(before.heldBack).toBeUndefined();

  // Without its auto-sell the trade may lose all it is worth. At 10× the exchange itself would let more go than that leaves.
  expect(await send(w, who, { kind: 'update_leverage', symbol: BTC, leverageBps: 100000, marginMode: 'cross' })).toMatchObject(ok);
  expect(await send(w, who, { kind: 'cancel_order', symbol: BTC, clientOrderKey: stop.clientOrderKey })).toMatchObject(ok);
  const bare = await summary();
  expect(bare.heldBack?.map(({ what, symbol }) => [what, symbol])).toEqual([
    ['trade', BTC],
    ['order', 'HYPE-PERP'],
  ]);
  expect(bare.heldBack?.map(({ words }) => words)).toEqual([
    expect.stringMatching(/^Your BTC trade has no auto-sell, so up to \$60\d\.\d\d stays behind it\.$/),
    'Your waiting HYPE order can open a trade, so up to $303.30 stays behind it.',
  ]);
  const most = bare.withdrawable ?? a('0');
  expect(most).toBeLessThan(bare.free);
  expect(most + (bare.heldBack ?? []).reduce((all, { upTo }) => all + (upTo ?? a('0')), a('0'))).toBeGreaterThan(bare.equity - a('0.05'));
  const take = (amount: bigint) =>
    send(w, who, {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount,
      destination: who.wallet.address,
      withdrawalKey: key('small-out'),
    });
  expect(await take(most + a('0.01'))).toMatchObject({ accepted: false });
  expect(await take(most)).toMatchObject(ok);
  // The worst day: the order fills, and both coins are worth next to nothing. The exchange closes neither by force.
  w.live('HYPE', { bid: '50', ask: '50' });
  w.live('HYPE', { bid: '1', ask: '1' });
  w.live('BTC', { bid: '1', ask: '1' });
  w.venue.tick();
  expect((await w.venue.positions(who.account)).value.map(({ symbol }) => symbol)).toContain(BTC);
  expect((await summary()).equity).toBeGreaterThan(a('0'));
});

// Catches: a trade's own margin held back a second time, without a word, as soon as one order waits in its market.
it.each([
  { trade: 'a long', side: 'buy', stop: false, beside: null },
  { trade: 'a short', side: 'sell', stop: false, beside: null },
  { trade: 'a long with its auto-sell', side: 'buy', stop: true, beside: null },
  { trade: 'a short with its auto-close', side: 'sell', stop: true, beside: null },
  { trade: 'a long beside a shared trade', side: 'buy', stop: false, beside: 'bare' },
  { trade: 'a long beside a shared trade with its auto-sell', side: 'buy', stop: false, beside: 'stopped' },
] as const)('holds the own margin of $trade back once while an order waits in its market', async ({ side, stop, beside }) => {
  const w = world({ start: '10000', venueId });
  const who = customer('own-margin');
  w.live('BTC', { bid: '50000', ask: '50000' });
  w.live('HYPE', { bid: '60', ask: '60' });
  const sent = async (intent: Parameters<typeof send>[2]) =>
    expect(await send(w, who, intent)).toMatchObject({ accepted: true, definite: true });
  const summary = async () => overWire((await w.venue.accountSummary(who.account)).value);
  const long = side === 'buy';
  await sent({ kind: 'update_leverage', symbol: BTC, leverageBps: 10000, marginMode: 'isolated' });
  await sent(market(side, { amount: '0.01', price: '50000' }));
  if (stop) await sent(exit('stop_loss', long ? 'sell' : 'buy', { amount: '0.01', at: long ? '49000' : '51000' }));
  if (beside) {
    await sent({ kind: 'update_leverage', symbol: 'HYPE-PERP', leverageBps: 10000, marginMode: 'cross' });
    await sent(market('buy', { symbol: 'HYPE-PERP', amount: '5', price: '60' }));
    if (beside === 'stopped') await sent(exit('stop_loss', 'sell', { symbol: 'HYPE-PERP', amount: '5', at: '58' }));
  }
  const before = await summary();
  const without = before.withdrawable ?? a('0');
  expect(without).toBeGreaterThan(a(beside ? '9150' : '9480'));
  await sent(order('buy', { amount: '0.005', price: '40000' }));
  const { free, withdrawable, heldBack = [] } = await summary();
  const most = withdrawable ?? a('0');
  if (beside === 'stopped') {
    // What the exchange itself keeps for the order and the shared trade is more than either may lose, so all it lets go may leave.
    expect(heldBack).toEqual([]);
    expect(most).toBe(free);
    expect(without - most).toBe(a('200'));
  } else {
    // All the order may cost with its fee and margin, and nothing beyond that.
    const behind = heldBack.find(({ what }) => what === 'order')?.upTo ?? a('0');
    expect(behind).toBeGreaterThan(a('202'));
    expect(behind).toBeLessThan(a('220'));
    expect(abs(without - most - behind)).toBeLessThanOrEqual(a('0.02'));
  }
  const take = (amount: bigint) =>
    send(w, who, {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount,
      destination: who.wallet.address,
      withdrawalKey: key('own-out'),
    });
  expect(await take(most + a('0.01'))).toMatchObject({ accepted: false });
  expect(await take(most)).toMatchObject({ accepted: true, definite: true });
});
