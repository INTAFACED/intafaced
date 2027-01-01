import { DatabaseSync } from 'node:sqlite';
import { MarketReader } from '@intafaced/market-reader';
import { describe, expect, it, vi } from 'vitest';
import { add, div, mul, sub, ZERO } from '@intafaced/ledger-client/money';
import {
  decodeVenueWire,
  encodeVenueWire,
  fillResultOf,
  readFillPages,
  withdrawalAssetOf,
  type AsOf,
  type PlaceUserOrderIntent,
  type UserVenueDepositRoute,
  type VenueLegOutcome,
  type VenueMarksUpdate,
  type VenueRefusal,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { payPendingWithdrawals, type WithdrawalPayer } from '@intafaced/venue-sim';
import { bookFill, moneyIn, newAccount, riskOf } from './account.js';
import { feeOn } from './fees.js';
import { practiceMarket } from './market.js';
import {
  a,
  BTC,
  COINS,
  exit,
  f,
  fillsOf,
  key,
  market,
  money,
  openOf,
  order,
  person,
  positionOf,
  send,
  signed,
  world as worldIn,
  type Person,
  type World,
} from './practice.testkit.js';
import type { RealHistory } from './engine.js';
import { freshFiles } from './fresh-file.testkit.js';
import { recordedOnce } from './recorded-once.testkit.js';
import { PracticeStore } from './store.js';

recordedOnce();
const freshFile = freshFiles();
/** A world on a file of its own. */
const world = (over: Parameters<typeof worldIn>[0] = {}): World => worldIn({ path: freshFile(), ...over });
const ann = person('ann');
const ben = person('ben');

const legs = (outcome: VenueSubmitOutcome): readonly VenueLegOutcome[] =>
  outcome.definite && outcome.accepted ? (outcome.legs ?? []) : [];
const taken = (outcome: VenueSubmitOutcome): boolean => outcome.definite && outcome.accepted;
const refusal = (outcome: VenueSubmitOutcome) => (outcome.definite && !outcome.accepted ? outcome.refusal.code : null);
const codeOf = async (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => 'taken',
    (e: { refusal?: { code: string } }) => e.refusal?.code ?? e,
  );

const btc = (): World => {
  const w = world();
  w.live('BTC', { bid: '100000', ask: '100010' });
  return w;
};

const leverage = (w: World, who: Person, x: number, marginMode: 'cross' | 'isolated' = 'cross', symbol = BTC) =>
  send(w, who, { kind: 'update_leverage', symbol, leverageBps: x * 10_000, marginMode });

describe('an account', () => {
  // Catches: two empty position lists hiding a trade from the daily limit between reads.
  it('reports a changed practice revision after an entire round trip, including across a restart', async () => {
    const w = btc();
    const read = () => w.venue.positions(ann.account, { fresh: true });
    const before = await read();
    expect(before.value).toEqual([]);
    expect(before.practiceRevision).toBeDefined();
    expect((await read()).practiceRevision).toBe(before.practiceRevision);
    expect(taken(await send(w, ann, market('buy', { amount: '0.05', price: '101000' })))).toBe(true);
    expect(taken(await send(w, ann, market('sell', { amount: '0.05', price: '99000', reduceOnly: true })))).toBe(true);
    const after = await read();
    expect(after.value).toEqual([]);
    expect(after.practiceRevision).toBeGreaterThan(before.practiceRevision!);
    w.restart();
    expect((await read()).practiceRevision).toBe(after.practiceRevision);
    expect(await w.venue.positions(ann.account)).not.toHaveProperty('practiceRevision');
    w.close();
  });

  // Catches: a second start of 10,000 after a restart, or a second account for the same wallet written in capitals.
  it('gets its practice money once, and is the same account after a restart', async () => {
    const w = btc();
    expect(await money(w, ann)).toBe('10000');
    expect(taken(await send(w, ann, market('buy', { amount: '0.1', price: '101000' })))).toBe(true);
    await send(w, ann, order('buy', { amount: '0.05', price: '99000' }));
    const before = {
      money: await money(w, ann),
      position: await positionOf(w, ann),
      open: await openOf(w, ann),
      fills: await fillsOf(w, ann),
    };
    w.restart();
    w.live('BTC', { bid: '100000', ask: '100010' });
    const capitals = { ...ann.account, owner: `0x${ann.account.owner.slice(2).toUpperCase()}` };
    expect(f((await w.venue.balances(capitals)).value[0]!.total)).toBe(before.money);
    expect({
      money: await money(w, ann),
      position: await positionOf(w, ann),
      open: await openOf(w, ann),
      fills: await fillsOf(w, ann),
    }).toEqual(before);
  });

  // Catches: a retry or a double click that trades twice, also after a restart. The second copy hears only that it was used, as at Hyperliquid.
  it('does one signed action once, however often it arrives', async () => {
    const w = btc();
    const { prepared, signature } = await signed(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const [first, second] = await Promise.all([w.venue.submit(prepared, signature), w.venue.submit(prepared, signature)]);
    const used = { definite: false, reason: 'already_submitted' };
    expect([taken(first), second]).toEqual([true, used]);
    w.restart();
    w.live('BTC', { bid: '100000', ask: '100010' });
    expect(await w.venue.submit(prepared, signature)).toEqual(used);
    expect(f((await positionOf(w, ann))!.size)).toBe('0.1');
    expect(await fillsOf(w, ann)).toHaveLength(1);
  });

  // Catches: an order that fills after its owner was told it could no longer land, or whose time limit somebody moved on the way.
  it('takes nothing after the instant its owner signed it to land by', async () => {
    const w = btc();
    const landBy = new Date(w.now + 60_000);
    const inTime = await signed(w, ann, market('buy', { amount: '0.1', price: '101000' }), { signer: ann, landBy });
    const late = await signed(w, ann, market('buy', { amount: '0.1', price: '101000' }), { signer: ann, landBy });
    expect(taken(await w.venue.submit(inTime.prepared, inTime.signature))).toBe(true);
    const moved = { ...late.prepared, signedExpiryMs: landBy.getTime() + 60_000 };
    expect(await codeOf(w.venue.submit(moved, late.signature))).toBe('signature_mismatch');
    w.now = landBy.getTime();
    w.live('BTC', { bid: '100000', ask: '100010' });
    expect(refusal(await w.venue.submit(late.prepared, late.signature))).toBe('venue_rejected');
    expect(f((await positionOf(w, ann))!.size)).toBe('0.1');
    expect(await codeOf(w.venue.prepare(ann.account, ann.signer, market('buy', { amount: '0.1', price: '101000' }), landBy))).toBe(
      'venue_rejected',
    );
  });

  // Catches: an order placed for a person by somebody who only knows their address.
  it('moves only by its own wallet or a session that wallet approved', async () => {
    const w = btc();
    const { prepared } = await signed(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const forged = await ben.wallet.signTypedData(prepared.typedData as Parameters<typeof ben.wallet.signTypedData>[0]);
    expect(await codeOf(w.venue.submit(prepared, { digest: prepared.digest, signature: forged, signedBy: ann.wallet.address }))).toBe(
      'signature_mismatch',
    );
    const changed = { ...prepared, intent: market('buy', { amount: '0.5', price: '101000' }) };
    const mine = await ann.wallet.signTypedData(prepared.typedData as Parameters<typeof ann.wallet.signTypedData>[0]);
    expect(await codeOf(w.venue.submit(changed, { digest: prepared.digest, signature: mine, signedBy: ann.wallet.address }))).toBe(
      'signature_mismatch',
    );

    const session = person('session');
    expect(await codeOf(send(w, ann, market('buy', { amount: '0.1', price: '101000' }), { signer: session }))).toBe(
      'signer_not_authorised',
    );
    const approve = {
      kind: 'approve_agent',
      agentAddress: session.wallet.address,
      agentName: 'desk',
      validUntil: new Date(w.now + 86_400_000),
    } as const;
    expect(taken(await send(w, ann, approve))).toBe(true);
    const late = await signed(w, ann, market('buy', { amount: '0.1', price: '101000' }), { signer: session });
    expect(taken(await send(w, ann, market('buy', { amount: '0.1', price: '101000' }), { signer: session }))).toBe(true);
    await send(w, ann, { kind: 'revoke_agent', agentAddress: session.wallet.address });
    expect(refusal(await w.venue.submit(late.prepared, late.signature))).toBe('signer_not_authorised');
    expect(await codeOf(send(w, ann, approve))).toBe('venue_rejected');
  });

  // Catches: play dollars that leave the account twice or never come back when the chain can't pay them, and a stop in between losing one.
  it('pays practice dollars out to a wallet once, and gives them back when they cannot be paid', async () => {
    const w = btc();
    const out = (amount: string) => ({
      kind: 'withdraw' as const,
      asset: withdrawalAssetOf({}, 'USDC'),
      amount: a(amount),
      destination: ann.wallet.address,
      withdrawalKey: key('withdraw'),
    });
    expect(taken(await send(w, ann, out('4000')))).toBe(true);
    expect(await money(w, ann)).toBe('6000');
    expect(refusal(await send(w, ann, out('6000.5')))).toBe('insufficient_balance');
    w.restart();
    w.now += 1_000;
    const [first] = w.venue.pendingWithdrawals();
    expect(f(first!.arrives), 'the fee is taken out of what arrives').toBe('3999');
    expect(w.venue.settleWithdrawal(first!.account, first!.nonce, { outcome: 'done', txHash: `0x${'AB'.repeat(32)}` })).toBe(true);
    expect((await w.venue.withdrawal(ann.account, first!.nonce)).value).toMatchObject({ status: 'done', txHash: `0x${'ab'.repeat(32)}` });
    expect(taken(await send(w, ann, out('1000')))).toBe(true);
    const [second] = w.venue.pendingWithdrawals();
    expect(w.venue.settleWithdrawal(second!.account, second!.nonce, { outcome: 'failed' })).toBe(true);
    expect(await money(w, ann)).toBe('6000');
    // Catches: a list of what left that hides the fee in the amount, so the person reads that 4,000 arrived where 3,999 did.
    expect((await w.venue.departures(ann.account)).value.map((d) => [f(d.amount), f(d.accountFee ?? a('0'))])).toEqual([['3999', '1']]);
  });

  // Catches: the second of two people who withdraw in the same second being paid from dollars that already belong to the first, which bounces.
  it('pays two withdrawals of the same second, one after the other', async () => {
    const w = btc();
    const bob = person('bob');
    for (const [who, amount] of [
      [ann, '100'],
      [bob, '20'],
    ] as const)
      expect(
        taken(
          await send(w, who, {
            kind: 'withdraw',
            asset: withdrawalAssetOf({}, 'USDC'),
            amount: a(amount),
            destination: who.wallet.address,
            withdrawalKey: key('withdraw'),
          }),
        ),
      ).toBe(true);
    let holds = 0n;
    const sent: { units: bigint; paid: boolean | null }[] = [];
    const nextBlock = () => {
      for (const one of sent.filter((x) => x.paid === null)) {
        one.paid = one.units <= holds;
        if (one.paid) holds -= one.units;
      }
    };
    const payer: WithdrawalPayer = {
      head: async () => 0n,
      holds: async () => holds,
      make: async (units) => void (holds += units),
      send: async (_to, units) => `0x${(sent.push({ units, paid: null }) - 1).toString(16).padStart(64, '0')}`,
      receipt: async (hash) => sent[Number(BigInt(hash))]!.paid,
      find: async () => [],
    };
    const route = { asset: 'USDC', tokenDecimals: 6 } as UserVenueDepositRoute;
    const paid = new Map();
    const failed: string[] = [];
    for (let round = 0; round < 4; round += 1) {
      w.now += 5_000;
      failed.push(...(await payPendingWithdrawals(w.venue, route, payer, paid, new Date(w.now), 0)).failed);
      nextBlock();
    }
    expect([failed, sent.map((x) => [x.units, x.paid])]).toEqual([
      [],
      [
        [99_000_000n, true],
        [19_000_000n, true],
      ],
    ]);
    expect(w.venue.pendingWithdrawals()).toEqual([]);
  });

  // Catches: a screen that can't tell how much may leave and so lets nothing go, or an amount named that the exchange then refuses.
  it('says how much may leave while a trade stands: all of that goes, and not a cent more', async () => {
    const w = btc();
    expect(taken(await send(w, ann, market('buy', { amount: '0.05', price: '101000' })))).toBe(true);
    const may = (await w.venue.accountSummary(ann.account)).value.withdrawable!;
    expect(may > a('0') && may < a('10000')).toBe(true);
    const out = (amount: ReturnType<typeof a>) => ({
      kind: 'withdraw' as const,
      asset: withdrawalAssetOf({}, 'USDC'),
      amount,
      destination: ann.wallet.address,
      withdrawalKey: key('withdraw'),
    });
    expect(refusal(await send(w, ann, out(may + a('0.01'))))).toBe('insufficient_balance');
    expect(taken(await send(w, ann, out(may)))).toBe(true);
    expect((await w.venue.accountSummary(ann.account)).value.withdrawable).toBe(a('0'));
  });

  // Catches: money that leaves here and buys a coin, which the real exchange keeps behind a trade with a high leverage.
  it('keeps a tenth of an open trade’s value back, for what leaves and for a coin, and lets another trade use it', async () => {
    const w = btc();
    expect(taken(await leverage(w, ann, 40))).toBe(true);
    expect(taken(await send(w, ann, market('buy', { amount: '0.5', price: '101000' })))).toBe(true);
    const { free, withdrawable } = (await w.venue.accountSummary(ann.account)).value;
    const [{ value }] = (await w.venue.positions(ann.account)).value.map((p) => ({ value: mul(p.size, p.markPrice) })) as [
      { value: bigint },
    ];
    // A fortieth stands behind the trade, and a tenth of its value stays.
    expect(sub(free, withdrawable!)).toBe(sub(div(value, a('10')), div(value, a('40'))));
    const dollars = (await w.venue.balances(ann.account)).value.find((b) => b.asset === 'USDC')!;
    expect([dollars.free, sub(dollars.total, dollars.locked)]).toEqual([withdrawable, withdrawable]);
    w.live('BTC', { bid: '99900', ask: '100000' });
    const costs = (amount: string) => market('buy', { amount, price: '100000', symbol: 'BTC-USDC' });
    expect(withdrawable! < a('5000') && free > a('5000'), 'the coin costs more than may leave and less than is free').toBe(true);
    expect(refusal(await send(w, ann, costs('0.05')))).toBe('insufficient_balance');
    expect(taken(await send(w, ann, costs('0.02')))).toBe(true);
  });

  // Catches: a deposit counted while it is still on its way, never credited, or credited again after a restart.
  it('counts a deposit that takes days on the day it arrives, once', async () => {
    const w = btc();
    const due = { ref: 'slow:1', amount: a('2500'), due: new Date(w.now + 3 * 86_400_000) };
    w.venue.expectDeposit(ann.wallet.address, due);
    w.venue.expectDeposit(ann.wallet.address, due);
    const seen = async () =>
      (await w.venue.deposits(ann.account)).value.map(
        (d) => `${f(d.amount)} ${d.status}${d.arrivesAt ? ` until ${d.arrivesAt.getTime() - due.due.getTime()}` : ''}`,
      );
    w.venue.tick();
    expect([await money(w, ann), await seen()]).toEqual(['10000', ['2500 confirming until 0']]);
    w.now += 3 * 86_400_000;
    w.restart();
    w.venue.tick();
    w.venue.tick();
    expect([await money(w, ann), await seen()]).toEqual(['12500', ['2500 credited']]);
  });

  // Catches: a coin shown at a price nobody asked, its fee taken twice or in the wrong coin, or more sold than is owned.
  it('buys a coin on the real book of its future and sells it again, with the fee where the exchange takes it', async () => {
    const w = btc();
    w.live('BTC', { bid: '99900', ask: '100000' });
    const coin = { symbol: 'BTC-USDC' };
    expect(taken(await send(w, ann, market('buy', { amount: '0.05', price: '101000', ...coin })))).toBe(true);
    const held = async () => (await w.venue.balances(ann.account)).value.map((b) => `${f(b.total)} ${b.asset}`);
    expect(await held()).toEqual(['5000 USDC', '0.049965 BTC']);
    expect(refusal(await send(w, ann, market('sell', { amount: '0.05', price: '99000', ...coin })))).toBe('insufficient_balance');
    expect(refusal(await send(w, ann, market('buy', { amount: '0.06', price: '101000', ...coin })))).toBe('insufficient_balance');
    w.live('BTC', { bid: '110000', ask: '110100' });
    expect(taken(await send(w, ann, market('sell', { amount: '0.04', price: '100000', ...coin })))).toBe(true);
    // 0.04 x 110,000 = 4,400, less 0.07%
    expect(await held()).toEqual(['9396.92 USDC', '0.009965 BTC']);
    const made = (await w.venue.accountHistory(ann.account, 'all')).value.pnl;
    expect(made.known && f(made.value.at(-1)!.value), 'a coin is no futures profit').toBe('0');
  });

  // Catches: the same dollars or the same coin promised to two orders, a wait that fills at another price or takes the fee of one that didn't
  // wait, a coin order that a restart or a liquidation of a future forgets, and one that a cancel leaves holding something.
  it('lets a coin order wait at its price, and holds what it needs until it fills or is cancelled', async () => {
    const w = btc();
    w.live('BTC', { bid: '99900', ask: '100000' });
    const coin = { symbol: 'BTC-USDC' };
    const held = async () =>
      (await w.venue.balances(ann.account)).value.map((b) => `${f(b.free)} + ${f(b.locked)} = ${f(b.total)} ${b.asset}`);
    const waits = async () =>
      (await openOf(w, ann)).map((o) => `${o.side} ${f(o.remaining)} at ${f(o.price)} holds ${f(o.locked)} ${o.lockedAsset}`);
    const buy = order('buy', { amount: '0.06', price: '90000', ...coin });
    expect(taken(await send(w, ann, buy))).toBe(true);
    expect([await waits(), await held()]).toEqual([['buy 0.06 at 90000 holds 5400 USDC'], ['4600 + 5400 = 10000 USDC']]);
    // 5,400 are promised already, for a coin and for a future alike.
    expect(refusal(await send(w, ann, order('buy', { amount: '0.06', price: '90000', ...coin })))).toBe('insufficient_balance');
    expect(refusal(await send(w, ann, market('buy', { amount: '0.05', price: '101000', ...coin })))).toBe('insufficient_balance');
    expect(await codeOf(send(w, ann, exit('stop_loss', 'sell', { amount: '0.01', at: '90000', ...coin, reduceOnly: false })))).toBe(
      'not_offered',
    );
    expect(refusal(await send(w, ann, order('buy', { amount: '0.01', price: '100000', timeInForce: 'ALO', ...coin })))).toBe(
      'venue_rejected',
    );
    w.restart();
    w.now += 1_000;
    // The real market trades 0.02 through the price: that much fills, at the order's own price, for the fee of one that waited (0.04%).
    w.live('BTC', { bid: '90010', ask: '90020' });
    w.trade('BTC', { px: '89990', sz: '0.02', takerSide: 'sell' });
    expect((await fillsOf(w, ann)).map((x) => [x.symbol, x.role, f(x.price), f(x.amount), f(x.venueFee), x.feeAsset])).toEqual([
      ['BTC-USDC', 'maker', '90000', '0.02', '0.000008', 'BTC'],
    ]);
    expect(await held()).toEqual(['4600 + 3600 = 8200 USDC', '0.019992 + 0 = 0.019992 BTC']);
    expect(await positionOf(w, ann)).toBeNull();
    expect(taken(await send(w, ann, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: buy.clientOrderKey }))).toBe(true);
    // A coin that waits to be sold can't be sold a second time.
    expect(taken(await send(w, ann, order('sell', { amount: '0.015', price: '95000', ...coin })))).toBe(true);
    expect(await held()).toEqual(['8200 + 0 = 8200 USDC', '0.004992 + 0.015 = 0.019992 BTC']);
    expect(refusal(await send(w, ann, market('sell', { amount: '0.01', price: '80000', ...coin })))).toBe('insufficient_balance');
    // The best buyer reaches it: 0.015 x 95,000 = 1,425, less 0.04%.
    w.live('BTC', { bid: '95000', ask: '95010' });
    expect([await waits(), await held()]).toEqual([[], ['9624.43 + 0 = 9624.43 USDC', '0.004992 + 0 = 0.004992 BTC']]);
  });

  // Catches: a small rest of a coin that nobody can sell here although the exchange takes it, or a small part that is taken here only.
  it('sells the last of a coin however little it is worth, and a small part of more than that never', async () => {
    const w = btc();
    const coin = { symbol: 'BTC-USDC' };
    const says = async (asked: ReturnType<typeof market>) => refusal(await send(w, ann, asked)) ?? 'taken';
    const small = 'order_below_venue_min';
    expect(await says(market('buy', { amount: '0.0002', price: '101000', ...coin }))).toBe('taken');
    // 0.00019986 is left after the fee, so 0.00019 of it can be sold: 19 dollars, and 9.50 at half the price.
    w.live('BTC', { bid: '50000', ask: '50010' });
    const last = (price: string, amount = '0.00019') => order('sell', { amount, price, ...coin });
    expect(await says(market('sell', { amount: '0.00018', price: '49000', ...coin }))).toBe(small);
    const waits = last('51000');
    expect(await says(waits)).toBe('taken');
    expect(await says(last('51000', '0.00001')), 'what another order holds is still had').not.toBe('taken');
    expect(taken(await send(w, ann, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: waits.clientOrderKey }))).toBe(true);
    expect(await says(market('sell', { amount: '0.00019', price: '49000', ...coin }))).toBe('taken');
    const left = (await w.venue.balances(ann.account)).value.find((b) => b.asset === 'BTC')!;
    expect(f(left.total)).toBe('0.00000986');
  });

  // Catches: a coin bought with dollars that an open position had come to stand on, or a sale taken away with them.
  it('takes a coin that waits to be bought off when a future is liquidated, and leaves one that waits to be sold', async () => {
    const w = btc();
    const coin = { symbol: 'BTC-USDC' };
    await send(w, ann, market('buy', { amount: '0.01', price: '101000', ...coin }));
    await leverage(w, ann, 40);
    await send(w, ann, market('buy', { amount: '1', price: '101000' }));
    await send(w, ann, order('buy', { amount: '0.01', price: '50000', ...coin }));
    await send(w, ann, order('sell', { amount: '0.005', price: '150000', ...coin }));
    w.live('BTC', { bid: '80000', ask: '80010' });
    expect(await positionOf(w, ann)).toBeNull();
    expect((await openOf(w, ann)).map((o) => [o.side, o.symbol])).toEqual([['sell', 'BTC-USDC']]);
    expect(await money(w, ann)).toBe('0');
    w.live('BTC', { bid: '150000', ask: '150010' });
    expect(await money(w, ann)).toBe('749.7');
  });

  // Catches: a file whose sum was changed by a fault being served as if it were right.
  it('stops the venue when an account in the file does not add up', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    w.restart();
    w.close();
    const db = new DatabaseSync(w.path);
    db.exec("UPDATE entries SET amount = '1' WHERE kind = 'fill'");
    db.close();
    expect(() => world({ path: w.path })).toThrow(/does not add up/);
  });
});

describe('an order', () => {
  // Catches: a fill at the asked price instead of the real book's prices, or a fee on the wrong value.
  it('to take fills level by level from the real book, with the fee of its tier', async () => {
    const w = btc();
    w.venue.onBook({
      coin: 'BTC',
      timeMs: ++w.now,
      bids: [{ px: '100000', sz: '1' }],
      asks: [
        { px: '100010', sz: '0.05' },
        { px: '100020', sz: '3' },
      ],
    });
    expect(taken(await send(w, ann, market('buy', { amount: '0.15', price: '101000' })))).toBe(true);
    const fills = await fillsOf(w, ann);
    expect(fills.map((x) => [f(x.price), f(x.amount), f(x.venueFee)])).toEqual([
      ['100010', '0.05', '2.250225'],
      ['100020', '0.1', '4.5009'],
    ]);
    expect(await money(w, ann)).toBe('9993.248875');
    // The same book cannot be bought from twice by the same person.
    await send(w, ann, market('buy', { amount: '0.05', price: '101000' }));
    expect(f((await fillsOf(w, ann)).at(-1)!.price)).toBe('100020');
  });

  // Catches: a list of trades or orders that is kept from an earlier read, and shows less than what the account did since.
  it('shows in the lists of trades and orders at once, which are read out only when the account has changed', async () => {
    const w = btc();
    const read = async () => {
      const [fills, orders] = await Promise.all([w.venue.fills(ann.account, new Date(0)), w.venue.orderHistory(ann.account)]);
      return { fills: fills.value, orders: orders.value };
    };
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    await send(w, ann, order('buy', { amount: '0.05', price: '99000' }));
    const first = await read();
    const again = await read();
    expect([again.fills === first.fills, again.orders === first.orders]).toEqual([true, true]);
    const from = first.fills[0]!.filledAt.getTime() + 1;
    expect((await w.venue.fills(ann.account, new Date(from))).value).toEqual([]);
    w.now += 1_000;
    await send(w, ann, market('sell', { amount: '0.04', price: '99000' }));
    const then = await read();
    expect([first.fills.length, then.fills.length, then.orders.length]).toEqual([1, 2, first.orders.length + 1]);
    expect((await w.venue.fills(ann.account, new Date(from))).value.map((x) => f(x.amount))).toEqual(['0.04']);
  });

  // Catches: an order the live book can hold that is filled from the book in wide steps, where a level is many prices joined at one that nobody
  // may have offered.
  it('never meets the book in wide steps while the nearest steps hold it', async () => {
    const w = btc();
    w.live('BTC', { bid: '100000', ask: '100010' });
    w.wide.set('BTC 3', { coin: 'BTC', timeMs: w.now, bids: [{ px: '99000', sz: '400' }], asks: [{ px: '100500', sz: '300' }] });
    const seen = await w.venue.wideBook(BTC, 3);
    expect(seen.value).toEqual({
      symbol: BTC,
      bids: [{ price: a('99000'), amount: a('400') }],
      asks: [{ price: a('100500'), amount: a('300') }],
    });
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    expect((await fillsOf(w, ann)).map((x) => f(x.price))).toEqual(['100010']);
    expect(await codeOf(w.venue.wideBook(BTC, 4))).toBe('venue_down');
    w.venue.onAway(['BTC'], 'the line dropped');
    expect(await codeOf(w.venue.wideBook(BTC, 3))).toBe('feed_stale');
  });

  /** Ann holds 90 BTC, and the live book shows buyers for 40 of them, down to 99,985. Behind it: steps of 10 dollars, then of 100. */
  const holding90 = async (wideBook?: RealHistory['wideBook']) => {
    const w = world({ start: '10000000', ...(wideBook ? { history: { wideBook } } : {}) });
    w.live('BTC', { bid: '100000', ask: '100010' });
    await send(w, ann, market('buy', { amount: '90', price: '101000' }));
    const down = (by: number, sizes: readonly string[]) => sizes.map((sz, i) => ({ px: String(100_000 - i * by), sz }));
    const asks = [{ px: '100010', sz: '100' }];
    w.now += 1;
    w.venue.onBook({ coin: 'BTC', timeMs: w.now, bids: down(5, ['10', '10', '10', '10']), asks });
    // The step at 99,980 holds the 10 at 99,985 too, and the one at 99,900 holds everything above it once more.
    w.wide.set('BTC 4', { coin: 'BTC', timeMs: w.now, bids: down(10, ['10', '20', '17', '30']), asks });
    w.wide.set('BTC 3', { coin: 'BTC', timeMs: w.now, bids: down(100, ['10', '90', '500']), asks });
    const before = (await fillsOf(w, ann)).length;
    return { w, sold: async () => (await fillsOf(w, ann)).slice(before).map((x) => [f(x.price), f(x.amount)]) };
  };
  const NEAR = ['100000', '99995', '99990', '99985'].map((price) => [price, '10']);
  const close = (amount: string, price = '99000') => market('sell', { amount, price, reduceOnly: true });

  // Catches: "only 40 of 90 closed" for a trade that the real exchange closes at once, and a size that counts twice where two books meet.
  it('closes a trade larger than the nearest steps in one go, the rest at the worse end of the steps behind them', async () => {
    const { w, sold } = await holding90();
    const said = (await w.venue.preview(ann.account, close('90'))).value.fill;
    const first = await signed(w, ann, close('90'));
    // Sent twice at the same moment: it still happens once.
    const both = await Promise.all([1, 2].map(() => w.venue.submit(first.prepared, first.signature)));
    expect(both.map(taken).sort()).toEqual([false, true]);
    expect(await sold()).toEqual([...NEAR, ['99970', '30'], ['99800', '20']]);
    expect(await positionOf(w, ann)).toBeNull();
    // 40 near at 99,992.5, 30 at 99,970 and 20 at 99,800.
    expect(said).toEqual({ known: true, value: { amount: a('90'), averagePrice: div(a('8994800'), a('90')) } });
  });

  // Catches: a fill beyond the worst price somebody allowed, now that there is more to fill from.
  it('stops at its worst price in the steps behind too, and says what is left', async () => {
    const { w, sold } = await holding90();
    await send(w, ann, close('90', '99950'));
    expect(await sold()).toEqual([...NEAR, ['99970', '30']]);
    expect(f((await positionOf(w, ann))!.size)).toBe('20');
  });

  // Catches: a question to the real exchange with every small order, and a large one that waits for or fails on an answer that doesn't come.
  it('asks for the steps behind only when it needs them, and fills from the nearest ones when they are not told', async () => {
    let asked = 0;
    const { w, sold } = await holding90(async () => {
      asked += 1;
      throw new Error('no answer');
    });
    // Buying the 90 was a large order as well.
    asked = w.warnings.length = 0;
    await send(w, ann, close('10'));
    await send(w, ann, close('80', '99985'));
    expect([asked, w.warnings]).toEqual([0, []]);
    w.now += 1;
    w.venue.onBook({ coin: 'BTC', timeMs: w.now, bids: [{ px: '99990', sz: '15' }], asks: [{ px: '100010', sz: '100' }] });
    await send(w, ann, close('50'));
    expect([asked, w.warnings.length]).toEqual([2, 1]);
    expect(await sold()).toEqual([...NEAR, ['99990', '15']]);
  });

  // Catches: a limit that fills because its price was printed, with everybody ahead of it still waiting (the trial's 8 of 8 resting limits).
  it('that rests waits its turn behind the real size at its price, then fills at its own price', async () => {
    const w = btc();
    w.book('BTC', { bid: '99999', ask: '100010', size: '2' });
    await send(w, ann, order('buy', { amount: '0.05', price: '99999' }));
    w.trade('BTC', { px: '99999', sz: '1.5', takerSide: 'sell' });
    expect(await fillsOf(w, ann)).toHaveLength(0);
    w.trade('BTC', { px: '99999', sz: '0.52', takerSide: 'sell', id: 'same' });
    w.trade('BTC', { px: '99999', sz: '0.52', takerSide: 'sell', id: 'same' });
    expect((await fillsOf(w, ann)).map((x) => [f(x.price), f(x.amount), x.role])).toEqual([['99999', '0.02', 'maker']]);
    w.book('BTC', { bid: '99980', ask: '99990' });
    expect((await openOf(w, ann)).length).toBe(0);
    expect((await fillsOf(w, ann)).map((x) => f(x.price))).toEqual(['99999', '99999']);
  });

  // Catches: repeats in a single message. Two distinct trades at the same price and time still both count.
  it('counts each trade once within a batch and across a replay', async () => {
    const w = btc();
    await send(w, ann, order('buy', { amount: '0.05', price: '99999' }));
    const one = { id: 'first', timeMs: ++w.now, px: '99998', sz: '0.01', takerSide: 'sell' } as const;
    const two = { ...one, id: 'second' };
    w.venue.onTrades('BTC', [one, one, two]);
    w.venue.onTrades('BTC', [two, one]);
    expect((await fillsOf(w, ann)).map((x) => f(x.amount))).toEqual(['0.01', '0.01']);
    expect((await openOf(w, ann)).map((o) => f(o.remaining))).toEqual(['0.03']);
  });

  // Catches: two testers trading with each other, or one tester's order moving the price another one sees (OPERATOR's point 3).
  it('never meets another person and never shows in the book', async () => {
    const w = btc();
    await leverage(w, ann, 40);
    await send(w, ann, order('buy', { amount: '0.05', price: '100005' }));
    const seen = await w.venue.book(BTC, 5);
    expect(seen.value.bids.map((l) => f(l.price))).toEqual(['100000']);
    await send(w, ben, market('sell', { amount: '0.05', price: '99000' }));
    expect((await fillsOf(w, ben)).map((x) => f(x.price))).toEqual(['100000']);
    expect(await fillsOf(w, ann)).toHaveLength(0);
    expect((await openOf(w, ann)).length).toBe(1);
  });

  // Catches: closing at the market that takes a waiting entry and its stop away far below, only because its worst price lies lower still.
  it('takes an own waiting order away only where it would really meet it', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const waits = [order('buy', { amount: '0.01', price: '99995' }), order('buy', { amount: '0.01', price: '99000' })];
    for (const one of waits) await send(w, ann, one);
    const left = async () => (await openOf(w, ann)).map((o) => f(o.price)).sort();
    // all of it fills above both
    await send(w, ann, market('sell', { amount: '0.02', price: '90000', reduceOnly: true }));
    expect(await left()).toEqual(['99000', '99995']);
    w.now += 1;
    const [near, deep] = [
      { px: '100000', sz: '0.03' },
      { px: '99990', sz: '1' },
    ];
    w.venue.onBook({ coin: 'BTC', timeMs: w.now, bids: [near, deep], asks: [{ px: '100010', sz: '100' }] });
    await send(w, ann, market('sell', { amount: '0.05', price: '90000', reduceOnly: true }));
    expect(await left()).toEqual(['99000']);
    // it wants more than the whole book has: everything down to its worst price is met
    w.book('BTC', { bid: '100000', ask: '100010', size: '0.01' });
    await send(w, ann, market('sell', { amount: '0.03', price: '98000', reduceOnly: true }));
    expect(await left()).toEqual([]);
  });

  // Catches: a buy and a sell limit refused side by side, or both sides' margin forgotten.
  it('may rest on both sides at once, and each keeps its margin aside', async () => {
    const w = btc();
    await send(w, ann, order('buy', { amount: '0.1', price: '99000' }));
    await send(w, ann, order('sell', { amount: '0.1', price: '101000' }));
    expect((await openOf(w, ann)).map((o) => f(o.locked)).sort()).toEqual(['495', '505']);
    const [row] = (await w.venue.balances(ann.account)).value;
    expect([f(row!.free), f(row!.locked), f(row!.lockedBy!.inOrders)]).toEqual(['9000', '1000', '1000']);
    expect(refusal(await send(w, ann, order('buy', { amount: '2', price: '99000' })))).toBe('insufficient_balance');
  });

  // Catches: an order that only closes opening a position the other way, or filling more than is left to close.
  it('that only closes and rests never opens', async () => {
    const w = btc();
    expect(refusal(await send(w, ann, order('sell', { amount: '0.1', price: '101000', reduceOnly: true })))).toBe('venue_rejected');
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    await send(w, ann, order('sell', { amount: '0.1', price: '101000', reduceOnly: true }));
    await send(w, ann, order('sell', { amount: '0.08', price: '101100', reduceOnly: true }));
    expect((await openOf(w, ann)).map((o) => f(o.locked))).toEqual(['0', '0']);
    await send(w, ann, market('sell', { amount: '0.04', price: '99000' }));
    w.live('BTC', { bid: '101200', ask: '101210' });
    expect(await positionOf(w, ann)).toBeNull();
    expect(await openOf(w, ann)).toHaveLength(0);
    expect((await fillsOf(w, ann)).filter((x) => x.side === 'sell').reduce((sum, x) => sum + x.amount, 0n)).toBe(a('0.1'));
  });

  // Catches: an order that was cut to what is open and doesn't say what it was sent for, so the app told all of that as waiting.
  it('that only closes says what it was sent for once the exchange made it smaller', async () => {
    const w = btc();
    const sizes = async () =>
      (await openOf(w, ann)).map((o) => [f(o.amount), f(o.filled), f(o.remaining), o.sentAmount === undefined ? null : f(o.sentAmount)]);
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    await send(w, ann, order('sell', { amount: '0.1', price: '101000', reduceOnly: true }));
    expect(await sizes()).toEqual([['0.1', '0', '0.1', null]]);
    await send(w, ann, market('sell', { amount: '0.05', price: '99000', reduceOnly: true }));
    expect(await sizes()).toEqual([['0.05', '0', '0.05', '0.1']]);
    // cut once more, it still says what it was sent for first
    await send(w, ann, market('sell', { amount: '0.02', price: '99000', reduceOnly: true }));
    expect(await sizes()).toEqual([['0.03', '0', '0.03', '0.1']]);
    // and so does one that was too large from its first moment
    await send(w, ann, order('sell', { amount: '0.07', price: '101100', reduceOnly: true }));
    expect(await sizes()).toEqual([['0.03', '0', '0.03', '0.07']]);
  });

  // Catches: a position larger than the money behind it.
  it('is refused, and changes nothing, when the free money does not cover it', async () => {
    const w = btc();
    expect(refusal(await send(w, ann, market('buy', { amount: '3', price: '101000' })))).toBe('insufficient_balance');
    expect([await money(w, ann), await positionOf(w, ann), await fillsOf(w, ann)]).toEqual(['10000', null, []]);
    const seen = await w.venue.preview(ann.account, market('buy', { amount: '3', price: '101000' }));
    expect(seen.value.refusal?.code).toBe('insufficient_balance');
  });

  // Catches: the review promising another fill, fee or liquidation price than the order then gets.
  it('does what its review said', async () => {
    const w = btc();
    const intent = market('buy', { amount: '0.5', price: '101000' });
    const said = (await w.venue.preview(ann.account, intent)).value;
    await send(w, ann, intent);
    const [fill] = await fillsOf(w, ann);
    const position = (await positionOf(w, ann))!;
    expect(said.fill).toEqual({ known: true, value: { amount: fill!.amount, averagePrice: fill!.price } });
    expect(said.venueFee).toEqual({ known: true, value: { asset: 'USDC', amount: fill!.venueFee } });
    expect(said.perpetual!.liquidationPrice).toEqual(position.liquidationPrice);
  });

  // Catches: a buy at 90,000 while the market stands at 100,000, said to be liquidated at 77,000 where it is 68,000, and its good stop refused.
  it.each([
    ['buy', '90000', { bid: '89999', ask: '90000', mark: '90000' }],
    ['sell', '110000', { bid: '110000', ask: '110001', mark: '110000' }],
  ] as const)('that waits is liquidated where its review said: a %s at %s', async (side, price, there) => {
    const w = btc();
    await leverage(w, ann, 4, 'isolated');
    const intent = order(side, { amount: '0.1', price });
    const said = (await w.venue.preview(ann.account, intent)).value.perpetual!.liquidationPrice;
    await send(w, ann, intent);
    // The market walks there: its mark price is at the order's price by the time that somebody trades with it.
    w.prices('BTC', there.mark);
    w.live('BTC', there);
    expect(said).toEqual((await positionOf(w, ann))!.liquidationPrice);
  });
});

describe('an order that opens once its price is reached', () => {
  const entry = (
    side: 'buy' | 'sell',
    role: 'stop_loss' | 'take_profit',
    { at, ...asked }: { amount: string; price: string; at: string },
  ) => market(side, { ...asked, trigger: { price: a(at), source: 'mark', role } });

  // Catches: a position nobody asked for (too early, twice, or without the money for it), and one that a person waits for and never gets.
  it('waits without holding money, opens on the real book at its price, and never beyond what the account can carry', async () => {
    const w = btc();
    const wants = entry('buy', 'stop_loss', { amount: '0.1', at: '101000', price: '102000' });
    const said = (await w.venue.preview(ann.account, wants)).value;
    expect(said).toMatchObject({ refusal: null, fill: { known: false }, atTrigger: { holds: { known: true, value: 0n } } });
    await send(w, ann, wants);
    // More than the account can carry, for the same moment, and one behind it that it can.
    await send(w, ann, entry('buy', 'stop_loss', { amount: '3', at: '101000', price: '102000' }));
    const limit = {
      ...entry('buy', 'stop_loss', { amount: '0.01', at: '101000', price: '100500' }),
      type: 'limit',
      timeInForce: 'GTC',
    } as const;
    await send(w, ann, limit);
    const [balance] = (await w.venue.balances(ann.account)).value;
    expect([f(balance!.free), await positionOf(w, ann)]).toEqual(['10000', null]);
    expect((await openOf(w, ann)).map((o) => [o.origin, o.reduceOnly, o.trigger?.state])).toEqual(
      Array(3).fill(['user', false, 'waiting']),
    );

    w.restart();
    w.live('BTC', { bid: '100990', ask: '101000', mark: '100999' });
    expect(await positionOf(w, ann)).toBeNull();
    w.live('BTC', { bid: '101010', ask: '101020', mark: '101000' });
    expect((await fillsOf(w, ann)).map((x) => [x.side, f(x.amount), f(x.price), x.role])).toEqual([['buy', '0.1', '101020', 'taker']]);
    expect(await openOf(w, ann)).toMatchObject([{ type: 'limit', price: a('100500'), trigger: { state: 'triggered' } }]);
    const past = (await w.venue.orderHistory(ann.account)).value;
    const ended = past.find((r) => r.order.amount === a('3'))!;
    const over = ended.order;
    expect(ended.endedAt).toBeInstanceOf(Date);
    expect(past.filter((r) => r.endedAt === undefined).map((r) => r.order.status)).toEqual(['open']);
    expect(over).toMatchObject({ status: 'rejected', cancelReason: 'margin', filled: 0n, trigger: { state: 'failed' } });

    // Once is once: the price goes through it again, and only the limit that rests now fills.
    w.live('BTC', { bid: '100480', ask: '100490', mark: '100485' });
    w.live('BTC', { bid: '101010', ask: '101020', mark: '101000' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.11');
    expect(await openOf(w, ann)).toHaveLength(0);
  });
});

describe('an entry with its stop and target', () => {
  const together = (entry = market('buy', { amount: '0.1', price: '101000' }), amount = '0.1') => {
    const actionKey = key('group');
    const parent = `${actionKey}:entry`;
    return {
      kind: 'place_orders' as const,
      actionKey,
      orders: [
        { ...entry, clientOrderKey: parent },
        exit('stop_loss', 'sell', { amount, at: '99000', clientOrderKey: `${actionKey}:stop`, parentClientOrderKey: parent }),
        exit('take_profit', 'sell', { amount, at: '101500', clientOrderKey: `${actionKey}:target`, parentClientOrderKey: parent }),
      ],
    };
  };

  const several = (entry: PlaceUserOrderIntent, targets: readonly (readonly [string, string])[], stopFor = entry.amount) => {
    const actionKey = key('several');
    const parent = `${actionKey}:entry`;
    const leg = (role: 'stop_loss' | 'take_profit', name: string, amount: string, at: string) =>
      exit(role, 'sell', { amount, at, clientOrderKey: `${actionKey}:${name}`, parentClientOrderKey: parent });
    return {
      kind: 'place_orders' as const,
      actionKey,
      orders: [
        { ...entry, clientOrderKey: parent },
        leg('stop_loss', 'stop_loss', f(stopFor), '99000'),
        ...targets.map(([amount, at], i) => leg('take_profit', `t${i + 1}:take_profit`, amount, at)),
      ],
    };
  };
  const standing = async (w: World) =>
    (await openOf(w, ann))
      .filter((o) => o.trigger?.state === 'waiting' && !o.waitsForEntry)
      .map((o) => `${o.trigger!.role === 'stop_loss' ? 'stop' : f(o.trigger!.price)} ${f(o.remaining)}`)
      .sort();

  // Catches: a first target that takes the stop or the other targets with it, or a stop that stays larger than what is left.
  it('closes each part at its own target, and the stop shrinks to what is left', async () => {
    const w = btc();
    const sent = several(market('buy', { amount: '0.1', price: '101000' }), [
      ['0.05', '101500'],
      ['0.03', '103000'],
    ]);
    expect(legs(await send(w, ann, sent)).map((l) => l.accepted)).toEqual([true, true, true, true]);
    expect(await standing(w)).toEqual(['101500 0.05', '103000 0.03', 'stop 0.1']);
    w.live('BTC', { bid: '101500', ask: '101510' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.05');
    expect(await standing(w)).toEqual(['103000 0.03', 'stop 0.05']);
    w.restart();
    w.live('BTC', { bid: '103000', ask: '103010' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.02');
    expect(await standing(w)).toEqual(['stop 0.02']);
    w.live('BTC', { bid: '98990', ask: '99000' });
    expect(await positionOf(w, ann)).toBeNull();
    expect(await openOf(w, ann)).toEqual([]);
    expect((await fillsOf(w, ann)).filter((o) => o.side === 'sell').map((o) => f(o.amount))).toEqual(['0.05', '0.03', '0.02']);
  });

  // Catches: the first target growing into the second one's part while the entry fills, or going off twice for the same part.
  it('covers the targets in the order they were signed while the entry fills, and none closes more than its own part', async () => {
    const w = btc();
    const sent = several(order('buy', { amount: '0.1', price: '99500' }), [
      ['0.05', '101500'],
      ['0.03', '103000'],
    ]);
    await send(w, ann, { ...sent, protectEachFill: true as const });
    const part = (sz: string) => w.trade('BTC', { px: '99490', sz, takerSide: 'sell' });
    expect(await standing(w)).toEqual([]);
    part('0.06');
    expect(await standing(w)).toEqual(['101500 0.05', '103000 0.01', 'stop 0.06']);
    w.live('BTC', { bid: '101500', ask: '101510' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.01');
    expect(await standing(w)).toEqual(['103000 0.01', 'stop 0.01']);
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010' });
    part('0.04');
    expect(await standing(w)).toEqual(['103000 0.03', 'stop 0.05']);
    w.live('BTC', { bid: '101500', ask: '101510' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.05');
    w.live('BTC', { bid: '103000', ask: '103010' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.02');
    w.live('BTC', { bid: '98990', ask: '99000' });
    expect(await positionOf(w, ann)).toBeNull();
    expect(await openOf(w, ann)).toEqual([]);
  });

  // Catches: targets that together sell more than was bought, or an entry left standing when one of its parts is turned down.
  it('refuses the whole when the parts are more than the entry, one is too small to trade, or the stop is for a part', async () => {
    const w = btc();
    const entry = market('buy', { amount: '0.1', price: '101000' });
    const tried = async (targets: readonly (readonly [string, string])[], stop?: string) =>
      codeOf(send(w, ann, several(entry, targets, stop === undefined ? undefined : a(stop))));
    expect(
      await tried([
        ['0.05', '101500'],
        ['0.06', '103000'],
      ]),
    ).toBe('not_offered');
    expect(
      await tried([
        ['0.05', '101500'],
        ['0.00009', '103000'],
      ]),
    ).toBe('order_below_venue_min');
    expect(await tried([['0.05', '101500']], '0.05')).toBe('not_offered');
    expect(await positionOf(w, ann)).toBeNull();
    expect(await openOf(w, ann)).toEqual([]);
  });

  // Catches: an entry on the market without the stop the person signed with it (OPERATOR's point 1).
  it('goes in one signed action, and the stop that goes off takes the target with it', async () => {
    const w = btc();
    const sent = await send(w, ann, together());
    expect(legs(sent).map((l) => l.accepted)).toEqual([true, true, true]);
    expect((await openOf(w, ann)).map((o) => o.origin)).toEqual(['stop', 'take_profit']);
    w.live('BTC', { bid: '98990', ask: '99000' });
    expect(await positionOf(w, ann)).toBeNull();
    expect(await openOf(w, ann)).toHaveLength(0);
    expect((await fillsOf(w, ann)).map((x) => [x.side, f(x.price)])).toEqual([
      ['buy', '100010'],
      ['sell', '98990'],
    ]);
  });

  // Catches: a leader who gets nothing, or too much, when an order fills in parts, when its stop goes off, when it is refused, when the same
  // signed order comes twice, or after a restart.
  it('credits each address the order names with its part of the builder fee, and the builder with what is left', async () => {
    const w = btc();
    const [builder, leader] = [`0x${'ab'.repeat(20)}`, `0x${'1d'.repeat(20)}`];
    const earned = async () =>
      Promise.all(
        [builder, leader].map(async (who) => {
          const { value } = await w.venue.builderTotals(who);
          return value.known ? f(value.value.assets[0]!.earned) : null;
        }),
      );
    const terms = { builder, feeBps: a('2.5'), shares: [{ address: leader, perHundredThousand: 60_000 }] };
    await send(w, ann, { kind: 'approve_builder_fee', builder, maxFeeBps: a('2.5') });
    const book = { coin: 'BTC', bids: [{ px: '100000', sz: '1' }] };
    w.venue.onBook({
      ...book,
      timeMs: ++w.now,
      asks: [
        { px: '100010', sz: '0.05' },
        { px: '100020', sz: '3' },
      ],
    });

    const group = together(market('buy', { amount: '0.15', price: '101000' }), '0.15');
    const signed = { ...group, orders: group.orders.map((one) => ({ ...one, builderFee: terms })) };
    expect(taken(await send(w, ann, signed))).toBe(true);
    expect(taken(await send(w, ann, signed))).toBe(false);
    // 2.5 basis points of 5,000.50 and of 10,002, and 60% of each.
    expect((await fillsOf(w, ann)).map((x) => f(x.builderFee))).toEqual(['1.250125', '2.5005']);
    expect(await earned()).toEqual(['1.50025', '2.250375']);

    const above = order('buy', { amount: '0.01', price: '100000', builderFee: { ...terms, feeBps: a('2.6') } });
    expect(await codeOf(send(w, ann, above))).toBe('builder_fee_not_approved');
    const whole = { ...terms, shares: [{ address: leader, perHundredThousand: 100_000 }] };
    expect(await codeOf(send(w, ann, order('buy', { amount: '0.01', price: '100000', builderFee: whole })))).toBe('not_offered');
    expect(await earned()).toEqual(['1.50025', '2.250375']);

    w.live('BTC', { bid: '98990', ask: '99000' });
    expect((await fillsOf(w, ann)).map((x) => f(x.builderFee)).at(-1)).toBe('3.712125');
    expect(await earned()).toEqual(['2.9851', '4.47765']);
  });

  // Catches: a stop left behind by an entry that never happened, which would later close another position.
  it('leaves no stop behind when the entry is refused or cancelled', async () => {
    const w = btc();
    expect(refusal(await send(w, ann, together(market('buy', { amount: '3', price: '101000' }), '3')))).toBe('insufficient_balance');
    expect(await openOf(w, ann)).toHaveLength(0);
    const resting = together(order('buy', { amount: '0.1', price: '99500' }));
    expect(legs(await send(w, ann, resting)).map((l) => l.accepted)).toEqual([true, true, true]);
    w.prices('BTC', '98900');
    expect((await openOf(w, ann)).map((o) => o.waitsForEntry === true)).toEqual([false, true, true]);
    await send(w, ann, { kind: 'cancel_order', symbol: BTC, clientOrderKey: resting.orders[0]!.clientOrderKey });
    expect(await openOf(w, ann)).toHaveLength(0);
  });

  // Catches: waiting for another price or a service pass between fills, or closing a previous position on a second crossing.
  it('protects each fill in the same write and keeps the remaining entry after a crossing', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.02', price: '101000' }));
    w.book('BTC', { bid: '99990', ask: '100000', size: '0.04' });
    const sent = { ...together(order('buy', { amount: '0.1', price: '100000' })), protectEachFill: true as const };
    const exits = async () => (await openOf(w, ann)).filter((o) => o.reduceOnly && !o.waitsForEntry).map((o) => f(o.remaining));
    expect(
      legs(await send(w, ann, sent))
        .slice(1)
        .map((l) => l.accepted && l.order && f(l.order.remaining)),
    ).toEqual(['0.04', '0.04']);
    expect(await exits()).toEqual(['0.04', '0.04']);
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010', mark: '99000' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.02');
    expect(await exits()).toEqual([]);
    w.trade('BTC', { px: '99990', sz: '0.01', takerSide: 'sell' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.02');
    w.prices('BTC', '100000');
    w.trade('BTC', { px: '99990', sz: '0.02', takerSide: 'sell' });
    expect(await exits()).toEqual(['0.02', '0.02']);
    w.trade('BTC', { px: '99990', sz: '0.03', takerSide: 'sell' });
    expect(await exits()).toEqual(['0.05', '0.05']);
    w.prices('BTC', '101500');
    w.prices('BTC', '99000');
    expect((await fillsOf(w, ann)).filter((o) => o.side === 'sell').map((o) => f(o.amount))).toEqual(['0.04', '0.01', '0.05']);
    expect(f((await positionOf(w, ann))!.size)).toBe('0.02');
    expect(await openOf(w, ann)).toEqual([]);
  });

  // Catches: a partially executed stop absorbing fills that arrived after a rebound, or a manual close leaving its exits active.
  it('keeps the amount already triggered separate from the next fill, even over a restart', async () => {
    const w = btc();
    const sent = { ...together(order('buy', { amount: '0.1', price: '99500' })), protectEachFill: true as const };
    await send(w, ann, sent);
    const part = (sz: string) => w.trade('BTC', { px: '99490', sz, takerSide: 'sell' });
    const active = async () =>
      (await openOf(w, ann)).filter((o) => o.trigger?.state === 'waiting' && !o.waitsForEntry).map((o) => f(o.remaining));
    part('0.04');
    w.book('BTC', { bid: '98990', ask: '100010', size: '0.01' });
    w.prices('BTC', '99000');
    expect(await active()).toEqual(['0.03']);
    w.prices('BTC', '100000');
    part('0.02');
    expect(await active()).toEqual(['0.02', '0.05']);
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010' });
    expect(await active()).toEqual(['0.02', '0.02']);
    expect((await positionOf(w, ann))?.size).toBe(a('0.02'));
    await send(w, ann, market('sell', { amount: '0.02', price: '99000', reduceOnly: true }));
    expect(await active()).toEqual([]);
    part('0.04');
    expect(await active()).toEqual(['0.04', '0.04']);
    w.prices('BTC', '99000');
    expect(await openOf(w, ann)).toEqual([]);
    expect(await positionOf(w, ann)).toBeNull();
  });

  // Catches: another order of the same person taking away a stop that has gone off and is still closing over a thin book.
  it('goes on closing after its stop went off, whatever else the person places meanwhile', async () => {
    const w = btc();
    const sent = { ...together(order('buy', { amount: '0.1', price: '99500' })), protectEachFill: true as const };
    await send(w, ann, sent);
    w.trade('BTC', { px: '99490', sz: '0.04', takerSide: 'sell' });
    w.book('BTC', { bid: '98990', ask: '100010', size: '0.01' });
    w.prices('BTC', '99000');
    const closing = async () => (await openOf(w, ann)).filter((o) => o.trigger?.state === 'triggered').map((o) => f(o.remaining));
    expect([f((await positionOf(w, ann))!.size), await closing()]).toEqual(['0.03', ['0.03']]);
    expect(taken(await send(w, ann, order('buy', { amount: '0.01', price: '99400' })))).toBe(true);
    expect([f((await positionOf(w, ann))!.size), await closing()]).toEqual(['0.03', ['0.03']]);
    w.book('BTC', { bid: '98980', ask: '100010' });
    expect(await positionOf(w, ann)).toBeNull();
  });

  // Catches: a stop that works before its entry is whole, or stays behind when the rest of the entry is cancelled: Hyperliquid does neither.
  it('waits until the entry has filled whole, and leaves with an entry cancelled before that', async () => {
    const w = btc();
    const part = async () => {
      w.book('BTC', { bid: '99500', ask: '100010', size: '0' });
      w.prices('BTC', '100000');
      const sent = together(order('buy', { amount: '0.1', price: '99500' }));
      await send(w, ann, sent);
      w.trade('BTC', { px: '99500', sz: '0.04', takerSide: 'sell' });
      return sent;
    };
    const exits = async () => (await openOf(w, ann)).filter((o) => o.reduceOnly);
    const first = await part();
    w.prices('BTC', '98900');
    expect(f((await positionOf(w, ann))!.size)).toBe('0.04');
    await send(w, ann, { kind: 'cancel_order', symbol: BTC, clientOrderKey: first.orders[0]!.clientOrderKey });
    expect(await exits()).toHaveLength(0);
    const ended = (await w.venue.orderHistory(ann.account)).value
      .filter(({ order: o }) => o.reduceOnly)
      .map(({ order: o }) => o.cancelReason);
    expect(ended).toEqual(['entry_ended', 'entry_ended']);
    await part();
    expect((await exits()).map((o) => o.waitsForEntry)).toEqual([true, true]);
    w.trade('BTC', { px: '99500', sz: '0.06', takerSide: 'sell' });
    expect((await exits()).map((o) => o.waitsForEntry === true)).toEqual([false, false]);
    w.live('BTC', { bid: '98990', ask: '99505' });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.04');
  });

  // Catches: what was closed of an entry forgotten over a restart, before or after it has filled whole, so that its exits add up to another size.
  it('counts what was closed of an entry over a restart, and its exits close no more than it filled', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.02', price: '101000' }));
    w.book('BTC', { bid: '99500', ask: '100010', size: '0' });
    w.prices('BTC', '100000');
    const sent = together(order('buy', { amount: '0.1', price: '99500' }));
    const entry = sent.orders[0]!.clientOrderKey;
    await send(w, ann, sent);
    w.trade('BTC', { px: '99500', sz: '0.04', takerSide: 'sell' });
    for (const [role, at] of [
      ['stop_loss', '99000'],
      ['take_profit', '101500'],
    ] as const)
      await send(w, ann, { ...exit(role, 'sell', { amount: '0.04', at }), closesEntryKey: entry });
    const held = async () => f((await positionOf(w, ann))!.size);
    const exits = async () => (await openOf(w, ann)).filter((o) => o.reduceOnly && !o.waitsForEntry).map((o) => f(o.remaining));
    w.book('BTC', { bid: '98990', ask: '100010', size: '0.01' });
    w.prices('BTC', '99000');
    expect([await held(), await exits()]).toEqual(['0.05', ['0.03', '0.03']]);
    w.restart();
    w.live('BTC', { bid: '98990', ask: '100010', mark: '99600' });
    expect([await held(), await exits()]).toEqual(['0.02', []]);
    w.trade('BTC', { px: '99500', sz: '0.06', takerSide: 'sell' });
    expect([await held(), await exits()]).toEqual(['0.08', ['0.06', '0.06']]);
    w.restart();
    w.book('BTC', { bid: '98990', ask: '100010', size: '0.05' });
    w.prices('BTC', '99000');
    w.restart();
    w.live('BTC', { bid: '98980', ask: '100010', mark: '99000' });
    expect([await held(), await openOf(w, ann)]).toEqual(['0.02', []]);
    // One that comes late finds nothing left to close.
    await send(w, ann, { ...exit('stop_loss', 'sell', { amount: '0.04', at: '98000' }), closesEntryKey: entry });
    expect(
      taken(await send(w, ann, { ...market('sell', { amount: '0.04', price: '90000', reduceOnly: true }), closesEntryKey: entry })),
    ).toBe(true);
    expect([await held(), await openOf(w, ann)]).toEqual(['0.02', []]);
  });

  // Catches: a stop for the whole position that, after half was closed by hand, sells the other half twice and leaves a short.
  it('a stop larger than what is left closes the rest and opens nothing the other way', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    await send(w, ann, exit('stop_loss', 'sell', { amount: '0.1', at: '99000' }));
    await send(w, ann, exit('take_profit', 'sell', { amount: '0.1', at: '105000' }));
    await send(w, ann, market('sell', { amount: '0.05', price: '99000', reduceOnly: true }));
    // External: Hyperliquid's "TP/SL associated with a position": one with a size keeps it, whatever the position does.
    expect((await openOf(w, ann)).map((o) => f(o.amount))).toEqual(['0.1', '0.1']);
    w.live('BTC', { bid: '98900', ask: '98910' });
    expect(await positionOf(w, ann)).toBeNull();
    expect(f((await fillsOf(w, ann)).filter((x) => x.side === 'sell').reduce((sum, x) => sum + x.amount, 0n))).toBe('0.1');
    expect(await openOf(w, ann)).toHaveLength(0);
    w.live('BTC', { bid: '105100', ask: '105110' });
    expect(await positionOf(w, ann)).toBeNull();
  });

  // Catches: a stop that fired into a thin book and dropped its rest, or an answer that no longer says that the rest is still being sold.
  it('goes on with a stop that only half filled, and lists it as fired with what is left', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    await send(w, ann, exit('stop_loss', 'sell', { amount: '0.1', at: '99000' }));
    w.book('BTC', { bid: '98900', ask: '98910', size: '0.05' });
    w.prices('BTC', '98900');
    expect(await openOf(w, ann)).toMatchObject([
      {
        trigger: { role: 'stop_loss', state: 'triggered' },
        status: 'partially_filled',
        reduceOnly: true,
        filled: a('0.05'),
        remaining: a('0.05'),
      },
    ]);
    expect(f((await positionOf(w, ann))!.size)).toBe('0.05');
    w.live('BTC', { bid: '98500', ask: '98510' });
    expect(await openOf(w, ann)).toHaveLength(0);
    expect(await positionOf(w, ann)).toBeNull();
  });

  // Catches: a position turned round by the first half only, or by a pair a trading session may not sign.
  it('turns a position round in one signature of the trading session', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const turn = (reduceOnly: boolean) => market('sell', { amount: '0.1', price: '99000', reduceOnly, clientOrderKey: key('turn') });
    const sent = await send(w, ann, { kind: 'place_orders', actionKey: 'turn', orders: [turn(true), turn(false)] });
    expect(legs(sent).map((l) => l.accepted)).toEqual([true, true]);
    expect(await positionOf(w, ann)).toMatchObject({ side: 'short', size: a('0.1') });
  });
});

describe('when the real prices are away', () => {
  // Catches: a trade at an old price, or a person who cannot take their orders out (OPERATOR's point 5).
  it('nothing fills, only a cancel works, and the market says how old its price is', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    await send(w, ann, exit('stop_loss', 'sell', { amount: '0.1', at: '99000' }));
    const rest = order('buy', { amount: '0.05', price: '99500' });
    await send(w, ann, rest);
    const signedBefore = await signed(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const last = new Date(w.now);
    const listed = async () => (await w.venue.markets(null)).value.find((m) => m.symbol === BTC)?.status;
    expect(await listed()).toBe('trading');
    w.venue.onAway(['BTC'], 'the line dropped');
    expect(await listed()).toBe('cancel_only');
    w.now += 30_000;
    expect(await codeOf(w.venue.prepare(ann.account, ann.signer, market('buy', { amount: '0.1', price: '101000' })))).toBe('feed_stale');
    expect(refusal(await w.venue.submit(signedBefore.prepared, signedBefore.signature))).toBe('feed_stale');
    expect(await codeOf(w.venue.book(BTC, 5))).toBe('feed_stale');
    w.venue.onTrades('BTC', [{ id: 'missed', px: '98000', sz: '5', takerSide: 'sell', timeMs: w.now }]);
    w.prices('BTC', '98000');
    expect(await fillsOf(w, ann)).toHaveLength(1);
    const [seen] = (await w.venue.markets(null)).value.filter((m) => m.symbol === BTC);
    expect(seen).toMatchObject({ status: 'cancel_only', feed: { known: true, value: { state: 'stale' } } });
    expect((await w.venue.positions(ann.account)).reportedAt!.getTime()).toBeLessThanOrEqual(last.getTime() + 1);
    expect(taken(await send(w, ann, { kind: 'cancel_order', symbol: BTC, clientOrderKey: rest.clientOrderKey }))).toBe(true);
    // Back at a price beyond the stop: it goes off now, at the book of now.
    w.live('BTC', { bid: '98500', ask: '98510' });
    expect((await fillsOf(w, ann)).at(-1)).toMatchObject({ side: 'sell', price: a('98500') });
  });

  // Catches: a coin whose price in the one answer for all coins is another than when it is asked alone, above all an old one.
  it('says of every coin at once what it says of each, and gives no price for one that is away', async () => {
    const w = btc();
    w.live('BTC', { bid: '99900', ask: '100000' });
    w.live('HYPE', { bid: '40.1', ask: '40.2' });
    for (const px of ['99950', '99960']) w.trade('BTC', { px, sz: '0.1', takerSide: 'buy' });
    const alone = async (symbol: string) => ({
      ...(await w.venue.bestPrices(symbol)).value,
      newest: (await w.venue.trades(symbol, 1)).value[0] ?? null,
    });
    const both = async () => [await alone('BTC-USDC'), await alone('HYPE-USDC')];
    expect((await w.venue.spotNow()).value).toEqual(await both());
    w.venue.onAway(['BTC'], 'the line dropped');
    const [bitcoin] = (await w.venue.spotNow()).value;
    expect(bitcoin).toMatchObject({ symbol: 'BTC-USDC', bid: null, ask: null, newest: { price: a('99960') } });
    expect((await w.venue.spotNow()).value).toEqual(await both());
  });

  // Catches: hot market-wide reads allocating unfrozen arrays on every call, or serving stale spotDays/spotNow/perpetualPrices after a market update.
  it('reuses frozen spotDays, spotNow, and perpetualPrices snapshots until mutated, and reflects every change at once', async () => {
    const w = world();
    expect(await codeOf(w.venue.perpetualPrices())).toBe('feed_stale');

    w.live('BTC', { bid: '99900', ask: '100000' });
    w.venue.onPrices({
      coin: 'BTC',
      mark: '99950',
      oracle: '99940',
      dayOpen: '98000',
      funding: null,
      openInterest: null,
      dayBaseVolume: '12',
      dayVolume: '1200000',
    });
    w.live('HYPE', { bid: '40.1', ask: '40.2' });

    const days1 = await w.venue.spotDays();
    const now1 = await w.venue.spotNow();
    const perps1 = await w.venue.perpetualPrices();
    expect(Object.isFrozen(days1) && Object.isFrozen(days1.value)).toBe(true);
    expect(Object.isFrozen(now1) && Object.isFrozen(now1.value)).toBe(true);
    expect(Object.isFrozen(perps1) && Object.isFrozen(perps1.value)).toBe(true);

    // Repeated reads without mutation return the exact same frozen references even after the clock advances.
    w.now += 500;
    expect(await w.venue.spotDays()).toBe(days1);
    expect(await w.venue.spotNow()).toBe(now1);
    expect(await w.venue.perpetualPrices()).toBe(perps1);

    // onPrices with unchanged dayOpen invalidates perpetualPrices while leaving spotDays and spotNow cached.
    w.venue.onPrices({
      coin: 'BTC',
      mark: '100500',
      oracle: '100490',
      dayOpen: '98000',
      funding: null,
      openInterest: null,
      dayBaseVolume: '13',
      dayVolume: '1300000',
    });
    expect(await w.venue.spotDays()).toBe(days1);
    expect(await w.venue.spotNow()).toBe(now1);
    const perps2 = await w.venue.perpetualPrices();
    expect(perps2).not.toBe(perps1);
    expect(perps2.value.find((p) => p.symbol === BTC)?.markPrice).toBe(a('100500'));
    expect(await w.venue.perpetualPrices()).toBe(perps2);

    // onPrices changing a non-ownable coin's dayOpen invalidates perpetualPrices, not spotDays.
    w.venue.onPrices({
      coin: 'xyz:TSLA',
      mark: '250',
      oracle: '250',
      dayOpen: '240',
      funding: null,
      openInterest: null,
      dayBaseVolume: null,
      dayVolume: null,
    });
    expect(await w.venue.spotDays()).toBe(days1);
    const perps3 = await w.venue.perpetualPrices();
    expect(perps3).not.toBe(perps2);
    expect(perps3.value.find((p) => p.symbol === 'xyz:TSLA-PERP')?.markPrice).toBe(a('250'));

    // onPrices changing an ownable coin's dayOpen immediately invalidates spotDays even with a frozen clock.
    w.venue.onPrices({
      coin: 'BTC',
      mark: '100500',
      oracle: '100490',
      dayOpen: '99000',
      funding: null,
      openInterest: null,
      dayBaseVolume: '13',
      dayVolume: '1300000',
    });
    const lastPriceAt = new Date(w.now);
    const days2 = await w.venue.spotDays();
    expect(days2).not.toBe(days1);
    expect(days2.value.find((d) => d.symbol === 'BTC-USDC')?.openPrice).toBe(a('99000'));
    expect(await w.venue.spotDays()).toBe(days2);

    // Bringing a previously-away coin live fires listingChanged; once live, further non-ownable onBook updates leave spotNow cached, while ownable onBook invalidates spotNow immediately.
    w.book('xyz:TSLA', { bid: '249', ask: '251' });
    const nowAfterTslaLive = await w.venue.spotNow();
    w.book('xyz:TSLA', { bid: '249.5', ask: '251.5' });
    expect(await w.venue.spotNow()).toBe(nowAfterTslaLive);
    w.book('BTC', { bid: '100400', ask: '100410' });
    const now2 = await w.venue.spotNow();
    expect(now2).not.toBe(nowAfterTslaLive);
    expect(now2.value.find((s) => s.symbol === 'BTC-USDC')).toMatchObject({ bid: a('100400'), ask: a('100410') });
    expect(await w.venue.spotNow()).toBe(now2);

    // onTrades on an ownable coin invalidates spotNow immediately; duplicate trade IDs do not.
    w.venue.onTrades('BTC', [{ id: 'dup-1', px: '100405', sz: '0.2', takerSide: 'buy', timeMs: w.now }]);
    const now3 = await w.venue.spotNow();
    expect(now3).not.toBe(now2);
    expect(now3.value.find((s) => s.symbol === 'BTC-USDC')?.newest?.price).toBe(a('100405'));
    w.venue.onTrades('BTC', [{ id: 'dup-1', px: '100405', sz: '0.2', takerSide: 'buy', timeMs: w.now }]);
    expect(await w.venue.spotNow()).toBe(now3);

    // onAway invalidates spotNow and perpetualPrices immediately and shifts perpetualPrices reportedAt to the last price time.
    const perpsBeforeAway = await w.venue.perpetualPrices();
    w.now += 5_000;
    w.venue.onAway(['BTC', 'HYPE', 'xyz:TSLA'], 'feed dropped');
    const now4 = await w.venue.spotNow();
    const perps4 = await w.venue.perpetualPrices();
    expect(now4).not.toBe(now3);
    expect(now4.value.find((s) => s.symbol === 'BTC-USDC')).toMatchObject({ bid: null, ask: null });
    expect(perps4).not.toBe(perpsBeforeAway);
    expect(perps4.reportedAt).toEqual(lastPriceAt);
    expect(perps4.asOf).toEqual(new Date(w.now));

    // listingChanged (adding a new ownable coin) invalidates all three caches immediately.
    const daysBeforeList = await w.venue.spotDays();
    const nowBeforeList = await w.venue.spotNow();
    const perpsBeforeList = await w.venue.perpetualPrices();
    w.venue.list([
      { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 25, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 25 }] },
    ]);
    const daysAfterList = await w.venue.spotDays();
    const nowAfterList = await w.venue.spotNow();
    const perpsAfterList = await w.venue.perpetualPrices();
    expect(daysAfterList).not.toBe(daysBeforeList);
    expect(nowAfterList).not.toBe(nowBeforeList);
    expect(perpsAfterList).not.toBe(perpsBeforeList);
    expect(daysAfterList.value.some((d) => d.symbol === 'ETH-USDC')).toBe(true);
    expect(nowAfterList.value.some((s) => s.symbol === 'ETH-USDC')).toBe(true);
  });

  // Catches: a feed that goes quiet without telling, and prices of a minute ago still being traded on.
  it('a minute without a price counts as away', async () => {
    const w = btc();
    w.now += 61_000;
    w.venue.tick();
    expect(await codeOf(w.venue.prepare(ann.account, ann.signer, market('buy', { amount: '0.1', price: '101000' })))).toBe('feed_stale');
  });

  // Catches: marks left unavailable on practice, fake zero marks for unpriced markets, duplicate pushes on unchanged marks, stale marks left standing on away, or listener leaks after unsubscribe.
  it('pushes live marks with an initial snapshot, changed updates, away handling, and clean unsubscribe', async () => {
    const w = world();
    const updates: AsOf<VenueMarksUpdate>[] = [];
    const refusals: VenueRefusal[] = [];
    const flush = () => Promise.resolve();

    // Before any prices arrive, refuses honestly instead of inventing zero or empty live marks.
    const stopCold = w.venue.watchMarks({ onMarks: (u) => updates.push(u), onRefusal: (r) => refusals.push(r) });
    expect(updates).toEqual([]);
    expect(refusals).toMatchObject([{ venueId: 'practice', code: 'feed_stale' }]);

    // First live marks arrive and coalesce into one whole snapshot.
    w.live('BTC', { bid: '100000', ask: '100010' });
    w.prices('HYPE', '40.5');
    await flush();
    expect(updates).toHaveLength(1);
    expect(updates[0]!.value).toEqual({
      whole: true,
      marks: [
        { symbol: 'BTC-PERP', mark: a('100000') },
        { symbol: 'BTC-USDC', mark: a('100000') },
        { symbol: 'HYPE-PERP', mark: a('40.5') },
        { symbol: 'HYPE-USDC', mark: a('40.5') },
      ],
    });
    expect(encodeVenueWire(updates[0])).toMatchObject({
      venueId: 'practice',
      value: {
        whole: true,
        marks: [
          { symbol: 'BTC-PERP', mark: '100000' },
          { symbol: 'BTC-USDC', mark: '100000' },
          { symbol: 'HYPE-PERP', mark: '40.5' },
          { symbol: 'HYPE-USDC', mark: '40.5' },
        ],
      },
    });

    // A late subscriber gets only markets with real live marks (xyz:TSLA has no price yet).
    const lateUpdates: AsOf<VenueMarksUpdate>[] = [];
    const lateRefusals: VenueRefusal[] = [];
    const stopLate = w.venue.watchMarks({ onMarks: (u) => lateUpdates.push(u), onRefusal: (r) => lateRefusals.push(r) });
    expect(lateRefusals).toEqual([]);
    expect(lateUpdates).toHaveLength(1);
    expect(lateUpdates[0]!.value).toEqual({
      whole: true,
      marks: [
        { symbol: 'BTC-PERP', mark: a('100000') },
        { symbol: 'BTC-USDC', mark: a('100000') },
        { symbol: 'HYPE-PERP', mark: a('40.5') },
        { symbol: 'HYPE-USDC', mark: a('40.5') },
      ],
    });

    // Unchanged mark (even if funding/oracle updates) emits nothing.
    w.venue.onPrices({
      coin: 'BTC',
      mark: '100000',
      oracle: '100005',
      dayOpen: '99000',
      funding: '0.0001',
      openInterest: '1000',
      dayBaseVolume: '10',
      dayVolume: '1000000',
    });
    await flush();
    expect(updates).toHaveLength(1);

    // Changed marks coalesce into one delta update.
    w.prices('BTC', '100250');
    w.prices('HYPE', '41');
    await flush();
    expect(updates).toHaveLength(2);
    expect(updates[1]!.value).toEqual({
      whole: false,
      marks: [
        { symbol: 'BTC-PERP', mark: a('100250') },
        { symbol: 'BTC-USDC', mark: a('100250') },
        { symbol: 'HYPE-PERP', mark: a('41') },
        { symbol: 'HYPE-USDC', mark: a('41') },
      ],
    });
    expect(lateUpdates).toHaveLength(2);
    expect(lateUpdates[1]!.value).toEqual(updates[1]!.value);

    // A quiet stretch sends a lightweight empty heartbeat before the downstream 10s silence cut-off.
    w.now += 5_000;
    w.venue.tick();
    expect(updates).toHaveLength(3);
    expect(updates[2]!.value).toEqual({ whole: false, marks: [] });

    // One market going away sends a whole snapshot of only the remaining live markets.
    w.venue.onAway(['BTC'], 'the line dropped');
    await flush();
    expect(updates).toHaveLength(4);
    expect(updates[3]!.value).toEqual({
      whole: true,
      marks: [
        { symbol: 'HYPE-PERP', mark: a('41') },
        { symbol: 'HYPE-USDC', mark: a('41') },
      ],
    });

    // All markets going away emits feed_stale and suppresses heartbeats until a real price returns.
    w.venue.onAway(['HYPE'], 'the line dropped');
    expect(refusals).toHaveLength(2);
    expect(refusals[1]).toMatchObject({ venueId: 'practice', code: 'feed_stale' });
    w.now += 5_000;
    w.venue.tick();
    expect(updates).toHaveLength(4);

    // Returning from away pushes a fresh whole snapshot.
    w.prices('BTC', '99500');
    await flush();
    expect(updates).toHaveLength(5);
    expect(updates[4]!.value).toEqual({
      whole: true,
      marks: [
        { symbol: 'BTC-PERP', mark: a('99500') },
        { symbol: 'BTC-USDC', mark: a('99500') },
      ],
    });

    // Unsubscribing cleans up cleanly and stops all further pushes, heartbeats, and refusals.
    stopCold();
    stopCold();
    const coldCount = updates.length;
    const coldRefusalCount = refusals.length;
    w.prices('BTC', '99600');
    await flush();
    expect(updates).toHaveLength(coldCount);
    expect(lateUpdates.at(-1)!.value).toEqual({
      whole: false,
      marks: [
        { symbol: 'BTC-PERP', mark: a('99600') },
        { symbol: 'BTC-USDC', mark: a('99600') },
      ],
    });

    // Silence past a minute expires live marks and notifies remaining listeners.
    w.now += 61_000;
    w.venue.tick();
    expect(refusals).toHaveLength(coldRefusalCount);
    expect(lateRefusals).toHaveLength(2);
    expect(lateRefusals[1]).toMatchObject({ venueId: 'practice', code: 'feed_stale' });

    stopLate();
    w.prices('BTC', '99700');
    await flush();
    expect(lateUpdates.at(-1)!.value).toEqual({
      whole: false,
      marks: [
        { symbol: 'BTC-PERP', mark: a('99600') },
        { symbol: 'BTC-USDC', mark: a('99600') },
      ],
    });
  });

  // Catches: a coin's price standing still for a minute on the desk while its future moves each second: the listing gives it a mark, and the stream left it out.
  it('streams the mark of every listed market that has one, coins too, and takes a coin away with its future', async () => {
    const w = world();
    w.venue.list(
      ['BTC', 'ETH', 'HYPE', 'KAITO'].map((coin) => ({
        coin,
        dex: null,
        szDecimals: 2,
        maxLeverage: 10,
        onlyIsolated: false,
        marginTiers: [{ from: '0', maxLeverage: 10 }],
      })),
    );
    for (const [coin, mark] of Object.entries({ BTC: '100000', ETH: '3200', HYPE: '40.5', KAITO: '1.5' }))
      w.live(coin, { bid: mark, ask: `${Number(mark) + 1}`, mark });
    const streamed = new Map<string, unknown>();
    const stop = w.venue.watchMarks({
      onMarks: ({ value }) => {
        if (value.whole) streamed.clear();
        for (const { symbol, mark } of value.marks) streamed.set(symbol, mark);
      },
      onRefusal: () => streamed.clear(),
    });
    const listed = async () => {
      w.now += 2_000; // the listing is kept for a moment
      const { value } = await w.venue.markets(null);
      return new Map(
        value.flatMap((m) => (m.mark.known && m.feed.known && m.feed.value.state === 'live' ? [[m.symbol, m.mark.value]] : [])),
      );
    };
    expect(streamed).toEqual(await listed());
    expect([...streamed.keys()].filter((symbol) => symbol.endsWith('-USDC')).sort()).toEqual(['BTC-USDC', 'ETH-USDC', 'HYPE-USDC']);

    w.prices('ETH', '3333.3');
    w.prices('KAITO', '1.6');
    await Promise.resolve();
    expect(streamed.get('ETH-USDC')).toEqual(a('3333.3'));
    expect(streamed).toEqual(await listed());

    w.venue.onAway(['ETH'], 'the line dropped');
    await Promise.resolve();
    expect(streamed.has('ETH-PERP') || streamed.has('ETH-USDC')).toBe(false);
    expect(streamed).toEqual(await listed());
    stop();
  });
});

describe('a position', () => {
  // Catches: a liquidation at another price than the screen showed, and a debt left on the account.
  it('is liquidated at the price it showed, on the real book', async () => {
    const w = btc();
    await leverage(w, ann, 40);
    await send(w, ann, market('buy', { amount: '1.2', price: '101000' }));
    const { liquidationPrice } = (await positionOf(w, ann))!;
    if (!liquidationPrice.known) throw new Error('no liquidation price');
    const at = Number(f(liquidationPrice.value));
    w.live('BTC', { bid: String(at + 1), ask: String(at + 2) });
    expect(await positionOf(w, ann)).not.toBeNull();
    w.live('BTC', { bid: String(at - 1), ask: String(at) });
    expect(f((await positionOf(w, ann))!.size)).toBe('0.96');
    w.live('BTC', { bid: String(at - 400), ask: String(at - 399) });
    expect(await positionOf(w, ann)).toBeNull();
    const [event] = (await w.venue.liquidations(ann.account, new Date(0))).value;
    expect(event).toMatchObject({ state: 'done', side: 'long' });
    expect(Number(await money(w, ann))).toBeGreaterThan(0);
  });

  // Catches: an ordinary market in the list of those where only a close stop holds, or a missing one where it does.
  it('names the widest stop that holds only where a trade has nothing but its own money behind it', () => {
    const w = world();
    expect(w.venue.widestStops()).toEqual({ 'xyz:TSLA': '2.7' });
  });

  // Catches: a crash that takes more than an isolated position's own margin, or leaves a balance below zero.
  it('costs at most its own margin when isolated, and never leaves a debt on cross', async () => {
    const w = btc();
    await leverage(w, ann, 20, 'isolated');
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    await leverage(w, ben, 40);
    await send(w, ben, market('buy', { amount: '1', price: '101000' }));
    w.live('BTC', { bid: '50000', ask: '50010' });
    expect([await positionOf(w, ann), await positionOf(w, ben)]).toEqual([null, null]);
    // Its margin was a twentieth of its value at the mark price, and the dollar it was bought above that: 501.
    expect(await money(w, ann)).toBe('9499');
    expect(await money(w, ben)).toBe('0');
  });

  // Catches: losing more or less on the fill list than the account actually paid, or losing the forced exit on restart.
  it.each([
    ['94000', '-600', '104.5', '0', '9500'],
    ['95759', '-424.1', '-71.4', '0', '9500'],
    ['95883', '-411.7', null, '4.314735', '9579.485265'],
  ] as const)(
    'reports the booked isolated settlement at %s before and after reopening the file',
    async (price, gross, adjustment, fee, left) => {
      const w = world();
      w.live('BTC', { bid: '100000', ask: '100000' });
      await leverage(w, ann, 20, 'isolated');
      await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
      const [entry] = await fillsOf(w, ann); // warm the list before the close
      expect(entry?.origin).toBeUndefined();
      expect(entry?.settlementAdjustment).toBeUndefined();
      w.live('BTC', { bid: price, ask: price });
      const since = new Date(0);
      const read = async () => {
        const raw = await w.venue.fills(ann.account, since);
        const page = await readFillPages(raw.venueId, async () => decodeVenueWire<typeof raw>(encodeVenueWire(raw)), since);
        const [event] = (await w.venue.liquidations(ann.account, since)).value;
        const exit = page.value.at(-1)!;
        expect(exit).toMatchObject({ fillId: event!.parts[0]!.partId, origin: 'liquidation', realisedPnl: a(gross), venueFee: a(fee) });
        expect(exit.settlementAdjustment).toBe(adjustment === null ? undefined : a(adjustment));
        expect(exit.settledPnl).toBeUndefined();
        expect(page.value.reduce((balance, fill) => add(balance, fillResultOf(fill, 'USDC')!), a('10000'))).toBe(a(left));
        expect(await money(w, ann)).toBe(left);
        return page.value;
      };
      const before = await read();
      w.restart();
      expect(await read()).toEqual(before);
    },
  );

  it('keeps the exact entry cost separate from the takeover and assigns the remainder to the last part only', async () => {
    const w = world();
    w.live('BTC', { bid: '50000', ask: '50000' });
    await leverage(w, ann, 20, 'isolated');
    await send(w, ann, market('buy', { amount: '0.2', price: '50100' }));
    w.live('BTC', { bid: '50000', ask: '50001' });
    await send(w, ann, market('buy', { amount: '0.1', price: '50100' }));
    w.book('BTC', { bid: '47942', ask: '47943', size: '0.05' });
    w.prices('BTC', '47942');
    const first = (await fillsOf(w, ann)).at(-1)!;
    expect(first).toMatchObject({ origin: 'liquidation', amount: a('0.05') });
    expect(first.settlementAdjustment).toBeUndefined();
    w.live('BTC', { bid: '47880', ask: '47881' });
    const since = new Date(0);
    const raw = await w.venue.fills(ann.account, since);
    const last = raw.value.at(-1)!;
    expect(last).toMatchObject({ origin: 'liquidation', amount: a('0.25') });
    expect(last.settledPnl).toBeDefined();
    expect(last.settledPnl).not.toBe(last.realisedPnl);
    expect(last.settlementAdjustment!).toBeLessThan(ZERO);
    const [event] = (await w.venue.liquidations(ann.account, since)).value;
    expect(event!.parts.map((part) => part.partId)).toEqual([first.fillId, last.fillId]);
    const page = await readFillPages(raw.venueId, async () => decodeVenueWire<typeof raw>(encodeVenueWire(raw)), since);
    expect(page.value.at(-1)?.realisedPnl).toBe(last.settledPnl);
    expect(fillResultOf(last, 'USDC')).toBe(fillResultOf(page.value.at(-1)!, 'USDC'));
    expect(page.value.reduce((balance, fill) => add(balance, fillResultOf(fill, 'USDC')!), a('10000'))).toBe(a(await money(w, ann)));
    w.restart();
    expect(await fillsOf(w, ann)).toEqual(raw.value);
  });

  // Catches: a trade taken over with all its margin while two thirds of what keeps it open are still there, or sold with a fee when they are not.
  // Isolated, 495.5 dollars stand behind 0.1 BTC after the fee. On cross 9,964 stand behind 0.8.
  it.each([
    // 83.8 left where 79.9025 are two thirds: sold for a fee of 4.314735, and the rest comes back to the other 9,500.
    ['isolated', '0.1', '95883', '4.314735', '9579.485265'],
    // 71.4 left where 79.799166 are two thirds.
    ['isolated', '0.1', '95759', '0', '9500'],
    // 604 left where 588.666666 are two thirds, less a fee of 31.788.
    ['cross', '0.8', '88300', '31.788', '572.212'],
    // 524 left where 588 are two thirds.
    ['cross', '0.8', '88200', '0', '0'],
  ] as const)('is taken over below two thirds of what keeps it open: %s, %s BTC at %s', async (mode, amount, price, fee, left) => {
    const w = world();
    w.live('BTC', { bid: '100000', ask: '100000' });
    await leverage(w, ann, mode === 'cross' ? 40 : 20, mode);
    await send(w, ann, market('buy', { amount, price: '101000' }));
    w.live('BTC', { bid: price, ask: price });
    const last = (await fillsOf(w, ann)).at(-1)!;
    expect([f(last.price), f(last.amount), f(last.venueFee)]).toEqual([price, amount, fee]);
    expect([await money(w, ann), await positionOf(w, ann)]).toEqual([left, null]);
  });

  // Catches: a large position sold whole at once, by another part than a fifth, or its rest before or after the half minute.
  it('above 100,000 dollars is sold by a fifth first, and whole half a minute later', async () => {
    const w = world({ start: '20000' });
    w.live('BTC', { bid: '100000', ask: '100000' });
    await leverage(w, ann, 40);
    await send(w, ann, market('buy', { amount: '2', price: '101000' }));
    // 19,910 less 18,200: 1,710 where 2,272.5 have to be. After the fifth 1,693.638 where 1,818 have to be.
    const falls = () => w.live('BTC', { bid: '90900', ask: '90900' });
    falls();
    const began = w.now;
    const held = async () => f((await positionOf(w, ann))?.size ?? ZERO);
    expect([await held(), await money(w, ann)]).toEqual(['1.6', '16253.638']);
    // A new book comes a thousandth of a second after the time set here.
    w.now = began + 29_998;
    falls();
    expect(await held()).toBe('1.6');
    falls();
    expect([await held(), await money(w, ann)]).toEqual(['0', '1628.19']);
  });

  // Catches: funding paid twice, never, at our own rate, or lost over a restart (OPERATOR's point 4).
  it('pays the real hourly funding exactly once, also over a restart', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const before = await money(w, ann);
    w.now = Date.parse('2026-12-22T11:00:05Z');
    w.live('BTC', { bid: '100000', ask: '100010' });
    w.venue.tick();
    await w.venue.settleFunding();
    expect(await money(w, ann)).toBe(before);
    w.restart();
    w.now = Date.parse('2026-12-22T12:20:00Z');
    w.live('BTC', { bid: '100000', ask: '100010' });
    w.rates.push({ timeMs: Date.parse('2026-12-22T11:00:00Z') + 12, rate: '0.0000125', premium: null });
    w.rates.push({ timeMs: Date.parse('2026-12-22T12:00:00Z') + 40, rate: '-0.00002', premium: null });
    w.opens.push({ openMs: Date.parse('2026-12-22T12:00:00Z'), open: '101000', high: '1', low: '1', close: '1', volume: '1' });
    w.venue.tick();
    await w.venue.settleFunding();
    await w.venue.settleFunding();
    const paid = (await w.venue.fundingPayments(ann.account, new Date(0))).value;
    expect(paid.map((p) => [p.periodAt.toISOString(), f(p.amount)])).toEqual([
      ['2026-12-22T11:00:00.000Z', '-0.125'],
      ['2026-12-22T12:00:00.000Z', '0.202'],
    ]);
    expect(f(a(await money(w, ann)) - a(before))).toBe('0.077');
  });

  // Catches: a month of somebody with open trades that begins at whatever moment was kept near it, with a price of the new day, without the funding
  // of its first hour, or with two answers to two readers; and a midnight nobody saw, told as if it were known.
  it('keeps what an account with an open trade was worth at midnight itself, also over New Year', async () => {
    const w = world({ now: '2026-12-30T23:59:50Z' });
    w.live('BTC', { bid: '100000', ask: '100000' });
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const cash = a(await money(w, ann));
    const at = async (time: string) => {
      const { accountValue } = (await w.venue.accountHistory(ann.account, 'all')).value;
      const then = accountValue.known ? accountValue.value.find((p) => p.at.getTime() === Date.parse(time)) : undefined;
      return then ? f(then.value) : null;
    };
    const worth = (gain: string, more = '0') => f(cash + a(gain) + a(more));

    w.prices('BTC', '102000');
    w.now = Date.parse('2026-12-31T00:00:00.4Z');
    w.prices('BTC', '90000');
    w.venue.tick();
    expect(await at('2026-12-31T00:00Z')).toBe(worth('200'));

    w.now = Date.parse('2026-12-31T00:06:00Z');
    w.prices('BTC', '90000');
    w.venue.tick();
    w.rates.push({ timeMs: Date.parse('2026-12-31T00:00Z') + 9, rate: '0.00001', premium: null });
    await w.venue.settleFunding();
    await w.venue.settleFunding();
    expect(await at('2026-12-31T00:00Z'), 'the funding of that hour is of that hour, however late it is paid').toBe(worth('200', '-0.09'));

    w.now = Date.parse('2026-12-31T23:59:59Z');
    w.prices('BTC', '101000');
    w.now = Date.parse('2027-01-01T00:00:01Z');
    w.venue.tick();
    const began = await at('2027-01-01T00:00Z');
    expect(began).toBe(worth('100', '-0.09'));
    for (let minute = 5; minute < 3 * 24 * 60; minute += 5) {
      w.now = Date.parse('2027-01-01T00:00Z') + minute * 60_000;
      w.prices('BTC', String(100_000 + minute));
      w.venue.tick();
      if (minute % 505 === 0) expect(await at('2027-01-01T00:00Z')).toBe(began);
    }

    w.restart(() => (w.now = Date.parse('2027-02-01T00:03:00Z')));
    w.live('BTC', { bid: '100000', ask: '100000' });
    w.venue.tick();
    expect(await at('2027-02-01T00:00Z'), 'nothing ran at that midnight').toBeNull();
  });

  // Catches a scan that waits another whole round for the close, though the scheduled read finished in time.
  it.each([150, 850])('collects the same background half-hour read when it finishes in time (%i ms)', async (delay) => {
    const now = Date.parse('2026-12-22T10:10:00Z'),
      half = 1_800_000,
      hour = now - 600_000;
    const bar = (openMs: number) => ({ openMs, open: '1', high: '1', low: '1', close: '1', volume: '1' });
    const rows = [bar(hour - 2 * half), bar(hour - half), bar(hour)];
    let finish!: () => void;
    const response = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const fetch = vi.fn(async () => {
      await response;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(rows.map(({ openMs: t }) => ({ t, T: t + half - 1, o: '1', h: '1', l: '1', c: '1', v: '1' }))),
      };
    });
    const reader = new MarketReader({
      events: { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} },
      clock: () => now,
      fetch,
      kept: {
        load: () => [{ coin: 'BTC', interval: '30m', fromMs: hour - 2 * half, wholeToMs: hour - half, rows: rows.slice(0, 1) }],
        save() {},
      },
    });
    const read = vi.spyOn(reader, 'candlesSoFar');
    const w = world({ history: { candlesSoFar: (want) => reader.candlesSoFar(want) } });
    w.live('BTC', { bid: '100000', ask: '100010' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const answer = w.venue.candles(BTC, '30m', { limit: 3, soFar: true });
      await vi.advanceTimersByTimeAsync(delay);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      const result = await answer;
      expect(result.reportedAt).toEqual(new Date(delay < 700 ? now : hour - half));
      expect(result.value.at(-1)?.openAt).toEqual(new Date(delay < 700 ? hour : hour - 2 * half));
      expect(read).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ turn: 'lines' }));
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      finish();
      reader.close();
      vi.useRealTimers();
    }
  });

  // Catches: stale candles or timestamps after a history repair, a changed query or an edit to a returned Date.
  it('reuses only identical candles and reports the current coverage on every read', async () => {
    const w = btc();
    const start = Date.parse('2026-12-22T07:00:00Z');
    const hour = 3_600_000;
    for (let i = 0; i < 4; i++) {
      w.opens.push({ openMs: start + i * hour, open: '100', high: '103', low: '99', close: '101', volume: '3' });
    }
    const read = (limit = 4) => w.venue.candles(BTC, '1h', { limit, soFar: true });
    w.heldToMs.set('BTC', start);
    const first = await read();
    expect(first.value).toHaveLength(4);
    expect(first.reportedAt).toEqual(new Date(start));
    first.value[0]!.openAt.setTime(0);
    w.now += 1_000;
    w.heldToMs.set('BTC', start + hour);
    const again = await read();
    expect(again.value).toBe(first.value);
    expect(again.value[0]!.openAt.getTime()).toBe(start);
    expect(again.asOf.getTime()).toBe(w.now);
    expect(again.reportedAt).toEqual(new Date(start + hour));
    w.opens[1]!.volume = '4.00000001';
    w.opens[3] = { ...w.opens[3]!, close: '102' };
    const fixed = await read();
    expect(fixed.value[0]).toBe(first.value[0]);
    expect(f(fixed.value[1]!.baseVolume)).toBe('4.00000001');
    expect(f(first.value[1]!.baseVolume)).toBe('3');
    expect(f(fixed.value[3]!.closePrice)).toBe('102');
    expect((await read(2)).value).toEqual(fixed.value.slice(-2));
    expect((await read()).value).toEqual(fixed.value);
  });

  // Catches: a past price that differs from the market's own candle, and a market that can't be read, or whose answer never comes, taking all others with it.
  it('tells the past of several markets in one answer, each as its own candles say', async () => {
    const w = btc();
    const at = (time: string) => Date.parse(`2026-12-22T${time}:00Z`);
    w.opens.push({ openMs: at('07:00'), open: '100500', high: '101000.5', low: '100000', close: '100900', volume: '3' });
    w.opens.push({ openMs: at('09:00'), open: '100900', high: '100950', low: '99000.25', close: '99100', volume: '1' });
    w.live('HYPE', { bid: '30', ask: '30.1' });
    w.silent.add('HYPE');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const asked = w.venue.pastPrices(['HYPE-PERP', 'BTC-PERP', 'NOBODY-PERP'], '1h', 24);
    // The one that never comes is waited for 300 ms, and no longer.
    await vi.advanceTimersByTimeAsync(300).finally(() => vi.useRealTimers());
    const told = (await asked).value;
    const own = (await w.venue.candles('BTC-PERP', '1h', 24)).value;
    expect(told).toEqual([
      {
        symbol: 'BTC-PERP',
        openAt: own[0]!.openAt,
        at: '0 2',
        open: own.map((c) => f(c.openPrice)).join(' '),
        high: own.map((c) => f(c.highPrice)).join(' '),
        low: own.map((c) => f(c.lowPrice)).join(' '),
        close: own.map((c) => f(c.closePrice)).join(' '),
      },
    ]);
    expect(own.map((c) => c.openAt.getTime())).toEqual([at('07:00'), at('09:00')]);
  });

  // Catches: twenty lines of a list each waiting for the few seconds a break in the live line cost them, and one that has stood still for hours told as new.
  it('tells the past of a market that misses only its last minutes, says until when it is whole, and leaves out one that misses more', async () => {
    const w = btc();
    w.opens.push({ openMs: w.now - 7_200_000, open: '100500', high: '101000.5', low: '100000', close: '100900', volume: '3' });
    w.live('HYPE', { bid: '30', ask: '30.1' });
    w.heldToMs.set('BTC', w.now - 60_000).set('HYPE', w.now - 3_600_000);
    const told = await w.venue.pastPrices(['HYPE-PERP', 'BTC-PERP'], '1h', 24);
    expect(told.value.map((one) => one.symbol)).toEqual(['BTC-PERP']);
    expect(told.reportedAt).toEqual(new Date(w.now - 60_000));
  });

  // Catches: a quote taking extra margin despite an open gain (#18016). A valid difference can still disagree with the signed change.
  it('counts the open gain when lowering isolated leverage and quotes no transfer', async () => {
    const w = btc();
    await leverage(w, ann, 10, 'isolated');
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    w.live('BTC', { bid: '104000', ask: '104010' });
    const { margin } = (await positionOf(w, ann))!;
    const quote = await w.venue.leverageChange(ann.account, BTC, 80_000, 'isolated');
    expect(quote.value).toMatchObject({ marginNow: margin, marginAfter: margin, difference: a('0') });
    expect((await w.venue.leverage(ann.account, BTC)).value?.leverageBps).toBe(100_000);
    expect(taken(await leverage(w, ann, 8, 'isolated'))).toBe(true);
    expect((await positionOf(w, ann))!.margin).toBe(margin);
  });

  // Catches: margin taken out until the position hangs on nothing, or a mode change that moves its margin.
  it('gives margin back only down to what it needs', async () => {
    const w = btc();
    await leverage(w, ann, 10, 'isolated');
    await send(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const now = (await w.venue.isolatedMargin(ann.account, BTC)).value;
    const change = (direction: 'add' | 'remove', amount: string) =>
      send(w, ann, { kind: 'update_isolated_margin', symbol: BTC, direction, amount: a(amount), changeKey: key('margin') } as never);
    expect(refusal(await change('remove', '1'))).toBe('venue_rejected');
    expect(taken(await change('add', '500'))).toBe(true);
    expect((await w.venue.isolatedMargin(ann.account, BTC)).value.removable).toBe(
      a('500') + now.removable - (now.minimumMargin > now.margin + a('-1') ? now.minimumMargin - now.margin + a('1') : 0n),
    );
    expect(refusal(await leverage(w, ann, 10, 'cross'))).toBe('venue_rejected');
  });

  // Catches: withdrawing open profit and keeping it as cash when the price returns to entry and the venue covers the deficit.
  it.each(['long', 'short'] as const)('keeps only the starting balance less fees after a flat isolated round trip (%s)', async (side) => {
    const w = world({ start: '10000' });
    const entry = side === 'long' ? '100000' : '200000';
    const mark = side === 'long' ? '200000' : '100000';
    const remove = (amount: string) =>
      send(w, ann, { kind: 'update_isolated_margin', symbol: BTC, direction: 'remove', amount: a(amount), changeKey: key('margin') });

    w.live('BTC', { bid: entry, ask: entry });
    expect(taken(await leverage(w, ann, 10, 'isolated'))).toBe(true);
    expect(taken(await send(w, ann, market(side === 'long' ? 'buy' : 'sell', { amount: '0.1', price: entry })))).toBe(true);
    w.live('BTC', { bid: mark, ask: mark });
    const quote = (await w.venue.isolatedMargin(ann.account, BTC)).value;
    expect((await positionOf(w, ann))!.unrealisedPnl).toBe(a('10000'));
    const excess = await remove('8000');
    const allowed = await remove('500');

    w.live('BTC', { bid: entry, ask: entry });
    const close = await send(w, ann, market(side === 'long' ? 'sell' : 'buy', { amount: '0.1', price: entry, reduceOnly: true }));
    const fills = await fillsOf(w, ann);
    expect(fills).toHaveLength(2);
    const fees = add(fills[0]!.venueFee, fills[1]!.venueFee);
    expect(await money(w, ann)).toBe(f(sub(a('10000'), fees)));
    expect(quote.removable).toBe(quote.margin);
    expect(refusal(excess)).toBe('venue_rejected');
    expect(taken(allowed)).toBe(true);
    expect(taken(close)).toBe(true);
    expect(await positionOf(w, ann)).toBeNull();
    w.close();
  });
});

/**
 * What Hyperliquid's test network answered on 25 Dec 2026, to a wallet made for that: its own prices, sizes, fees and results. TEST money.
 * A coin here with the same steps stands in for the one that was traded there.
 */
describe('as Hyperliquid answered the same', () => {
  const HYPE = 'HYPE-PERP';
  /** The book and the mark price of a moment. `levels` are what the order met, from the best on. */
  const meets = (
    w: World,
    coin: string,
    side: 'buy' | 'sell',
    levels: readonly (readonly [px: string, sz: string])[],
    mark = levels[0]![0],
  ) => {
    const far = String(Number((Number(levels[0]![0]) * (side === 'buy' ? 0.99 : 1.01)).toPrecision(4)));
    const [met, other] = [levels.map(([px, sz]) => ({ px, sz })), [{ px: far, sz: '1000' }]];
    w.venue.onBook({ coin, timeMs: ++w.now, bids: side === 'buy' ? other : met, asks: side === 'buy' ? met : other });
    w.prices(coin, mark);
  };
  const row = async (w: World, symbol: string) => {
    const p = await positionOf(w, ann, symbol);
    return p && `${p.side} ${f(p.size)} at ${f(p.entryPrice)}`;
  };
  const past = async (w: World) =>
    (await w.venue.orderHistory(ann.account)).value.map(({ order: o }) =>
      `${o.origin} ${f(o.amount)} ${o.status} ${o.cancelReason ?? ''}`.trim(),
    );

  // Catches: a fee that is a millionth more or less than Hyperliquid takes. Each row is a trade that a TEST wallet took on its test network
  // on 25 Dec 2026, at its rate of 0.045 %: the price, the size and the fee as the exchange listed them.
  it.each([
    ['1583.3', '0.01', '0.007124'],
    ['1574.8', '0.0077', '0.005456'],
    ['1574.9', '0.0166', '0.011764'],
    ['1582.7', '0.0076', '0.005412'],
    ['49735', '0.00037', '0.00828'],
    ['61.407', '0.27', '0.00746'],
    ['0.003968', '3351', '0.005983'],
    ['0.11108', '119.8', '0.005988'],
  ])('takes the fee that Hyperliquid took: at %s for %s it is %s', (price, size, fee) => {
    expect(f(feeOn((a(price) * a(size)) / a('1'), a('4.5')))).toBe(fee);
  });

  // Catches: a new session that is taken at once here and refused there, so whoever ends one and starts another meets it for the first time
  // with real money.
  it('refuses every approval for some seconds after a session was ended or replaced, and the refused bytes are used up', async () => {
    const w = btc();
    const allow = (agentName: string) => {
      const agentAddress = person(`${agentName}:${key('session')}`).wallet.address;
      return { kind: 'approve_agent', agentAddress, agentName, validUntil: new Date(w.now + 86_400_000) } as const;
    };
    expect(taken(await send(w, ann, allow('desk')))).toBe(true);
    expect(taken(await send(w, ann, allow('stops'))), 'nothing was replaced').toBe(true);
    const desk = allow('desk');
    expect(taken(await send(w, ann, desk))).toBe(true);
    const early = await signed(w, ann, allow('stops'));
    expect(refusal(await w.venue.submit(early.prepared, early.signature))).toBe('agent_removal_pending');
    w.now += 8_000;
    expect(await w.venue.submit(early.prepared, early.signature)).toEqual({ definite: false, reason: 'already_submitted' });
    expect(taken(await send(w, ann, { kind: 'revoke_agent', agentAddress: desk.agentAddress }))).toBe(true);
    expect(refusal(await send(w, ann, allow('desk')))).toBe('agent_removal_pending');
    w.now += 8_000;
    expect(taken(await send(w, ann, allow('desk')))).toBe(true);
  });

  // Catches: a trade result that uses the displayed entry price even when the venue supplies the exact settlement.
  it('reads the booked result across the wire after adding at a second price', async () => {
    const w = world();
    const trade = async (side: 'buy' | 'sell', amount: string, bid: string, ask: string) => {
      w.live('BTC', { bid, ask });
      expect(taken(await send(w, ann, market(side, { amount, price: side === 'buy' ? ask : bid })))).toBe(true);
    };
    await trade('buy', '0.2', '49999', '50000');
    await trade('buy', '0.1', '50000', '50001');
    await trade('sell', '0.3', '50000', '50001');
    const since = new Date(0);
    const raw = await w.venue.fills(ann.account, since);
    const fills = await readFillPages(raw.venueId, async () => decodeVenueWire<typeof raw>(encodeVenueWire(raw)), since);
    expect(raw.value.at(-1)?.realisedPnl).toBe(a('-0.09'));
    expect(fills.value.at(-1)?.realisedPnl).toBe(a('-0.1'));
    const net = fills.value.reduce((sum, fill) => sum + (fill.realisedPnl ?? 0n) - fill.venueFee - fill.builderFee, 0n);
    expect(a('10000') + net).toBe(a(await money(w, ann)));
  });

  // Catches: a list whose first page is about one account and whose next one is about the account that took its place in between.
  it('never joins pages of fills about two accounts', async () => {
    const w = btc();
    await send(w, ann, market('buy', { amount: '0.01', price: '101000' }));
    const [real] = await fillsOf(w, ann);
    const fill = (fillId: string, at: number) => ({ ...real!, fillId, filledAt: new Date(at) });
    const page = (account: string, more: boolean, ...value: ReturnType<typeof fill>[]) => ({
      venueId: 'v',
      account,
      asOf: new Date(9),
      more,
      value,
    });
    const pages = [
      page('1', true, fill('a', 1)),
      page('2', false, fill('c', 3)),
      page('2', true, fill('b', 2)),
      page('2', false, fill('c', 3)),
    ];
    const asked: number[] = [];
    const read = await readFillPages('v', async (since) => (asked.push(since.getTime()), pages.shift()!), new Date(0));
    expect([read.account, read.value.map((one) => one.fillId), asked]).toEqual(['2', ['b', 'c'], [0, 1, 0, 2]]);
    let turn = 0;
    const restless = readFillPages('v', async () => page(String(++turn), true, fill(String(turn), turn)), new Date(0));
    await expect(restless).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
  });

  // Catches: an entry price, a result or a fee that is rounded another way than there, or money that moves by the rounded result.
  it('cuts the entry price and the fee, counts a result from the entry it shows, and moves the money by neither', async () => {
    const w = world({ start: '120' });
    const deal = async (side: 'buy' | 'sell', amount: string, levels: readonly (readonly [string, string])[], reduceOnly = false) => {
      meets(w, 'HYPE', side, levels);
      const price = String((Number(levels[0]![0]) * (side === 'buy' ? 1.05 : 0.95)).toFixed(2));
      expect(taken(await send(w, ann, market(side, { symbol: HYPE, amount, price, reduceOnly })))).toBe(true);
      return row(w, HYPE);
    };
    const held = [
      await deal('buy', '0.18', [['61.58', '9']]),
      await deal('buy', '0.21', [['61.564', '9']]),
      await deal('buy', '0.22', [['61.564', '9']]),
      await deal('sell', '0.23', [['61.356', '9']], true),
      await deal('sell', '0.65', [
        ['61.356', '0.17'],
        ['61.335', '9'],
      ]),
      await deal('buy', '0.27', [['61.407', '9']], true),
    ];
    expect(held).toEqual([
      'long 0.18 at 61.58',
      'long 0.39 at 61.5713',
      'long 0.61 at 61.5687',
      'long 0.38 at 61.5687',
      'short 0.27 at 61.335',
      null,
    ]);
    const fills = await fillsOf(w, ann);
    expect(fills.map((x) => [f(x.venueFee), x.realisedPnl === null ? null : f(x.realisedPnl)])).toEqual([
      ['0.004987', null],
      ['0.005817', null],
      ['0.006094', null],
      ['0.00635', '-0.048921'],
      ['0.004693', '-0.036159'],
      ['0.013248', '-0.049077'],
      ['0.00746', '-0.01944'],
    ]);
    const cash = fills.reduce((sum, x) => sum + (x.side === 'sell' ? 1n : -1n) * ((x.price * x.amount) / a('1')) - x.venueFee, a('120'));
    expect(await money(w, ann)).toBe(f(cash));
  });

  // Catches: an isolated position that is given other margin than there, or lower leverage that quietly takes money from the account.
  it('gives an isolated position its margin at the mark price, takes the fee out of it, and moves no money for lower leverage', async () => {
    const w = world({ start: '120' });
    const margin = async () => f((await positionOf(w, ann))!.margin);
    meets(w, 'BTC', 'buy', [['1580.8', '9']], '1580.1');
    await leverage(w, ann, 7, 'isolated');
    await send(w, ann, market('buy', { amount: '0.0146', price: '1660' }));
    expect(await margin()).toBe('3.295472');
    expect(taken(await leverage(w, ann, 9, 'isolated'))).toBe(true);
    // Catches: a valid-looking quote for a change that submission refuses (#18016). The signed result alone misses the review.
    await expect(w.venue.leverageChange(ann.account, BTC, 50_000, 'isolated')).rejects.toMatchObject({
      refusal: { code: 'venue_rejected', detail: expect.stringContaining('add margin') },
    });
    expect(refusal(await leverage(w, ann, 5, 'isolated'))).toBe('venue_rejected');
    expect(await margin()).toBe('3.295472');
    meets(w, 'BTC', 'buy', [['1580.2', '9']], '1580');
    await send(w, ann, market('buy', { amount: '0.0083', price: '1660' }));
    expect(await margin()).toBe('4.748341');
    meets(w, 'BTC', 'sell', [['1579.7', '9']]);
    await send(w, ann, market('sell', { amount: '0.0076', price: '1500', reduceOnly: true }));
    expect(await margin()).toBe('3.168863');
  });

  // Catches: a part closed here that is refused there, and a small order that is counted at another price.
  it('takes no order under 10 dollars at the price it would get, unless it closes all', async () => {
    const w = world({ start: '120' });
    meets(w, 'BTC', 'buy', [['1583', '9']]);
    const says = async (asked: ReturnType<typeof market>) => refusal(await send(w, ann, asked)) ?? 'taken';
    const small = 'order_below_venue_min';
    // four dollars at the price of now, and nineteen at its own limit
    expect(await says(market('buy', { amount: '0.0026', price: '7750' }))).toBe(small);
    expect(await says(order('sell', { amount: '0.0016', price: '7750' }))).toBe('taken');
    expect(await says(order('buy', { amount: '0.0102', price: '1267' }))).toBe('taken');
    expect(await says(market('buy', { amount: '0.0114', price: '1660' }))).toBe('taken');
    meets(w, 'BTC', 'sell', [['1583', '9']]);
    expect(await says(market('sell', { amount: '0.0044', price: '1500', reduceOnly: true }))).toBe(small);
    expect(await says(market('sell', { amount: '0.007', price: '1500', reduceOnly: true }))).toBe('taken');
    expect(await says(market('sell', { amount: '0.0044', price: '1500', reduceOnly: true }))).toBe('taken');
    expect(await positionOf(w, ann)).toBeNull();
  });

  // Catches: a price that is taken here and refused there, or the other way round.
  it('takes a price from a fifth of the price of now to five times it', async () => {
    const w = world({ start: '120' });
    meets(w, 'BTC', 'buy', [['1583.8', '9']], '1583.8');
    const says = async (side: 'buy' | 'sell', amount: string, price: string) =>
      codeOf(send(w, ann, order(side, { amount, price })).then(refusal));
    expect([await says('sell', '0.0016', '7760'), await says('sell', '0.0016', '8077')]).toEqual(['taken', 'price_outside_venue_band']);
    expect([await says('buy', '0.0377', '318.3'), await says('buy', '0.0377', '315.1')]).toEqual(['taken', 'price_outside_venue_band']);
  });

  // Catches: a stop that this exchange turns away and that one takes: it closes at once there, or lies in wait for the next trade.
  it('takes a stop whose price has passed and one with nothing to close, and drops one for a part under 10 dollars when it goes off', async () => {
    const w = world({ start: '120' });
    const now = () => meets(w, 'BTC', 'sell', [['1583', '9']]);
    const stop = (amount: string, at: string) => send(w, ann, exit('stop_loss', 'sell', { amount, at }));
    now();
    expect(taken(await stop('0.0076', '1740'))).toBe(true);
    now();
    expect(await past(w)).toEqual(['stop 0.0076 rejected reduce_only']);
    // One that waits stands beside a short that it can't close, and leaves when that short ends.
    await stop('0.0076', '1266');
    await send(w, ann, market('sell', { amount: '0.0076', price: '1500' }));
    expect(await openOf(w, ann)).toHaveLength(1);
    meets(w, 'BTC', 'buy', [['1583', '9']]);
    await send(w, ann, market('buy', { amount: '0.0076', price: '1660', reduceOnly: true }));
    expect(await openOf(w, ann)).toHaveLength(0);
    await send(w, ann, market('buy', { amount: '0.0143', price: '1660' }));
    expect(taken(await stop('0.0032', '1743'))).toBe(true);
    now();
    expect([await row(w, BTC), (await past(w))[0]]).toEqual(['long 0.0143 at 1583', 'stop 0.0032 rejected below_minimum']);
    // All of a position closes at any size.
    await send(w, ann, market('sell', { amount: '0.0099', price: '1500', reduceOnly: true }));
    await stop('0.0044', '1743');
    now();
    expect(await positionOf(w, ann)).toBeNull();
  });

  // Catches: closing orders that together are for more than the position: there an older one shrinks and then leaves.
  it('keeps the resting orders that only close within the position, the newest first', async () => {
    const w = world({ start: '120' });
    meets(w, 'BTC', 'buy', [['1582.6', '9']]);
    await send(w, ann, market('buy', { amount: '0.019', price: '1660' }));
    const target = async (price: string) => {
      await send(w, ann, order('sell', { amount: '0.0127', price, reduceOnly: true }));
      return (await openOf(w, ann)).map((o) => `${f(o.remaining)} at ${f(o.price)}`);
    };
    expect(await target('1899.8')).toEqual(['0.0127 at 1899.8']);
    expect(await target('2058.1')).toEqual(['0.0063 at 1899.8', '0.0127 at 2058.1']);
    expect(await target('1741.5')).toEqual(['0.0063 at 2058.1', '0.0127 at 1741.5']);
    meets(w, 'BTC', 'sell', [['1582.6', '9']]);
    await send(w, ann, market('sell', { amount: '0.0076', price: '1504', reduceOnly: true }));
    expect((await openOf(w, ann)).map((o) => `${f(o.remaining)} at ${f(o.price)}, filled ${f(o.filled)}`)).toEqual([
      '0.0114 at 1741.5, filled 0',
    ]);
  });
});

// Catches: a line of what an account was worth that leaves out what it is worth now, starts after what the first trade cost, or moves a point.
it('draws the worth of an account from the last one before the range to the newest', () => {
  const store = new PracticeStore(':memory:');
  const at = (i: number) => 1_000 + i * 300_000 + (i % 7);
  const all = Array.from({ length: 1_003 }, (_, i) => ({ at: new Date(at(i)), value: a(`${25_000 - i}.5`), pnl: a(`-${i}.25`) }));
  for (const { at: when, ...point } of all) store.point(1, when.getTime(), point);
  store.point(2, at(1_100), { value: a('1'), pnl: a('1') });
  for (const since of [0, at(3), at(3) + 1, at(700), at(1_001) + 1, at(1_002) + 1]) {
    const from = all.findLastIndex((p) => p.at.getTime() < since);
    const range = from === -1 ? all : all.slice(from);
    const line = store.line(1, since, 400);
    expect([line[0], line.at(-1)]).toEqual([range[0], range.at(-1)]);
    expect(line).toEqual(range.filter((p) => line.some((one) => one.at.getTime() === p.at.getTime())));
    expect(line.length).toBeLessThanOrEqual(400);
    // no hole in it either: 1,003 points come down to every third
    expect(line.length).toBeGreaterThanOrEqual(Math.min(range.length, 330));
  }
  expect([store.firstPoint(1), store.firstPoint(3), store.line(3, 0, 400)]).toEqual([all[0], null, []]);
  store.close();
});

// Catches: a January that begins with what the account was worth at 23:05, five minutes later at 23:10, and then at 23:15.
it('keeps the same moments of the past whenever the worth is read, and always the last of each day', () => {
  const store = new PracticeStore(':memory:');
  const [day, five, begin] = [86_400_000, 300_000, Date.UTC(2026, 10, 20)];
  const point = (i: number) => store.point(1, begin + i * five + (i % 3) * 1_000, { value: a(`${i + 1}`), pnl: a('0') });
  let last = 0;
  for (; last < 40 * 288; last++) point(last);
  const midnight = Date.UTC(2026, 11, 1);
  const ends = new Set<string>();
  // a month and everything, read every five minutes for four hours
  for (let read = 0; read < 48; read++, last++) {
    point(last);
    for (const since of [0, begin + last * five - 30 * day]) {
      const line = store.line(1, since, 400);
      expect(line.length).toBeLessThanOrEqual(400);
      const before = line.filter((p) => p.at.getTime() <= midnight).at(-1)!;
      ends.add(`${before.at.toISOString()} ${before.value}`);
    }
  }
  expect([...ends]).toEqual([`2026-12-01T00:00:00.000Z ${a('3169')}`]);
  store.close();
});

describe('isolated position with negative posted margin', () => {
  const btcMarket = practiceMarket(COINS[0]!);
  const at = new Date('2026-12-22T10:10:00Z');
  const fundedThrough = Date.parse('2026-12-22T10:00:00Z');

  const seedNegative = (side: 'long' | 'short', opts: { cash: string; margin: string; mark: string }) => {
    const s = newAccount(1, ann.account.owner, at);
    s.cash = a(opts.cash);
    s.settings.set(BTC, { x: 10, mode: 'isolated' });
    // Long: +10 at entry 100 (cost +1000). Short: -10 at entry 200 (cost -2000).
    s.positions.set(BTC, {
      size: side === 'long' ? a('10') : a('-10'),
      cost: side === 'long' ? a('1000') : a('-2000'),
      margin: a(opts.margin),
      fundedThrough,
    });
    const equityAt = (mark: string) =>
      riskOf(
        s,
        () => a(mark),
        () => btcMarket,
      )!.equity;
    return { s, equityAt, closeSide: side === 'long' ? ('sell' as const) : ('buy' as const), mark: a(opts.mark) };
  };

  // Catches: clamping negative isolated posted margin to zero on partial closes, fabricating `covered` free money while `moneyIn === booked` still passes.
  it.each(['long', 'short'] as const)(
    'keeps negative isolated posted margin proportional on 0.01 and 50% partial closes and reversals (%s)',
    (side) => {
      const markStr = side === 'long' ? '200' : '100';

      // (a) Profitable isolated (margin = -300, unrealised = +1000, equity = 1200): 0.01 of 10 close at mark with 0 fees.
      const tiny = seedNegative(side, { cash: '500', margin: '-300', mark: markStr });
      expect(tiny.equityAt(markStr)).toBe(a('1200'));
      const tinyBooked = bookFill(tiny.s, btcMarket, {
        side: tiny.closeSide,
        size: a('0.01'),
        price: tiny.mark,
        fees: ZERO,
        at,
        mark: tiny.mark,
      });
      expect(tinyBooked.covered).toBe(ZERO);
      expect(tiny.s.positions.get(BTC)?.margin).toBe(a('-299.7'));
      expect(tiny.s.cash).toBe(a('500.7'));
      expect(tiny.equityAt(markStr)).toBe(a('1200'));
      expect(moneyIn(tiny.s)).toBe(a('201'));

      // (b) Profitable isolated (margin = -600, unrealised = +1000, equity = 900): 50% close then full close with fees.
      const half = seedNegative(side, { cash: '500', margin: '-600', mark: markStr });
      expect(half.equityAt(markStr)).toBe(a('900'));
      const firstHalf = bookFill(half.s, btcMarket, {
        side: half.closeSide,
        size: a('5'),
        price: half.mark,
        fees: a('1'),
        at,
        mark: half.mark,
      });
      expect(firstHalf.covered).toBe(ZERO);
      expect(half.s.positions.get(BTC)?.margin).toBe(a('-300.5'));
      expect(half.equityAt(markStr)).toBe(a('899'));
      const secondHalf = bookFill(half.s, btcMarket, {
        side: half.closeSide,
        size: a('5'),
        price: half.mark,
        fees: a('1'),
        at,
        mark: half.mark,
      });
      expect(secondHalf.covered).toBe(ZERO);
      expect(half.s.positions.has(BTC)).toBe(false);
      expect(half.s.cash).toBe(a('898'));
      expect(half.equityAt(markStr)).toBe(a('898'));

      // (c) Direct reversal (close 10 + open opposite 5) and reversal after a negative-margin partial close.
      const rev = seedNegative(side, { cash: '500', margin: '-300', mark: markStr });
      const revBooked = bookFill(rev.s, btcMarket, {
        side: rev.closeSide,
        size: a('15'),
        price: rev.mark,
        fees: a('1.5'),
        at,
        mark: rev.mark,
      });
      expect(revBooked.covered).toBe(ZERO);
      expect(rev.equityAt(markStr)).toBe(a('1198.5'));
      expect(rev.s.positions.get(BTC)?.size).toBe(side === 'long' ? a('-5') : a('5'));
      expect(rev.s.positions.get(BTC)!.margin > ZERO).toBe(true);

      const partialRev = seedNegative(side, { cash: '500', margin: '-600', mark: markStr });
      const cut = bookFill(partialRev.s, btcMarket, {
        side: partialRev.closeSide,
        size: a('2'),
        price: partialRev.mark,
        fees: a('0.5'),
        at,
        mark: partialRev.mark,
      });
      expect(cut.covered).toBe(ZERO);
      expect(partialRev.s.positions.get(BTC)!.margin < ZERO).toBe(true);
      const flip = bookFill(partialRev.s, btcMarket, {
        side: partialRev.closeSide,
        size: a('12'),
        price: partialRev.mark,
        fees: a('1.5'),
        at,
        mark: partialRev.mark,
      });
      expect(flip.covered).toBe(ZERO);
      expect(partialRev.equityAt(markStr)).toBe(a('898'));
    },
  );

  // Catches: removing insolvency cover for a genuinely underwater negative-margin isolated position, or over-covering a partial close into free profit.
  it.each(['long', 'short'] as const)('still covers genuine isolated insolvency on full and underwater partial closes (%s)', (side) => {
    // Long: entry 100, mark 110 -> unrealised +100. Short: entry 200, mark 190 -> unrealised +100. Margin -300 => net equity -200.
    const markStr = side === 'long' ? '110' : '190';

    const full = seedNegative(side, { cash: '500', margin: '-300', mark: markStr });
    const fullBooked = bookFill(full.s, btcMarket, {
      side: full.closeSide,
      size: a('10'),
      price: full.mark,
      fees: ZERO,
      at,
      mark: full.mark,
    });
    expect(fullBooked.covered).toBe(a('200'));
    expect(full.s.cash).toBe(a('500'));
    expect(full.s.positions.has(BTC)).toBe(false);

    const staged = seedNegative(side, { cash: '500', margin: '-300', mark: markStr });
    const first = bookFill(staged.s, btcMarket, {
      side: staged.closeSide,
      size: a('5'),
      price: staged.mark,
      fees: ZERO,
      at,
      mark: staged.mark,
    });
    const second = bookFill(staged.s, btcMarket, {
      side: staged.closeSide,
      size: a('5'),
      price: staged.mark,
      fees: ZERO,
      at,
      mark: staged.mark,
    });
    expect(first.covered).toBe(a('100'));
    expect(second.covered).toBe(a('100'));
    expect(staged.s.cash).toBe(a('500'));
    expect(staged.s.positions.has(BTC)).toBe(false);
  });
});

describe('client order id uniqueness, replace_order, and opposite-side margin holds (project-state#5683)', () => {
  // Catches: placeOrderDirect returning an already-canceled or unrelated historical order as accepted: true when a new nonce reuses a cloid.
  it('never accepts a new signed order that reuses the clientOrderKey of an existing or canceled order', async () => {
    const w = btc();
    const reusedKey = key('dup-cloid');
    const first = order('buy', { amount: '0.05', price: '99000', clientOrderKey: reusedKey });
    expect(taken(await send(w, ann, first))).toBe(true);
    // Reusing the same clientOrderKey under a new nonce while live reports already_submitted (matching Hyperliquid: never accepted with old order, never definite refusal).
    const secondWhileLive = await send(w, ann, order('sell', { amount: '0.01', price: '105000', clientOrderKey: reusedKey }));
    expect(secondWhileLive).toEqual({ definite: false, reason: 'already_submitted' });
    expect(await openOf(w, ann)).toHaveLength(1);

    // Cancel the first order; reusing its clientOrderKey after cancel must STILL not return accepted: true with the canceled order.
    expect(taken(await send(w, ann, { kind: 'cancel_order', symbol: BTC, clientOrderKey: reusedKey }))).toBe(true);
    const afterCancel = await send(w, ann, order('buy', { amount: '0.05', price: '99000', clientOrderKey: reusedKey }));
    expect(afterCancel).toEqual({ definite: false, reason: 'already_submitted' });
    expect(await openOf(w, ann)).toHaveLength(0);
  });

  // Catches: replace_order whose replacement carries the same clientOrderKey as the replaced order cancelling the old order
  // and returning the canceled order as accepted: true, leaving zero resting orders on the book.
  it('refuses replace_order when the replacement hashes to the same client order id as the order it replaces, leaving the old order resting', async () => {
    const w = btc();
    const origKey = key('rep-same');
    const placed = await send(w, ann, order('buy', { amount: '0.05', price: '99000', clientOrderKey: origKey }));
    expect(taken(placed)).toBe(true);
    const origId = placed.definite && placed.accepted ? placed.order!.venueClientOrderId! : '';
    const replaceIntent = {
      kind: 'replace_order' as const,
      symbol: BTC,
      venueClientOrderId: origId,
      order: order('buy', { amount: '0.05', price: '99500', clientOrderKey: origKey }),
    };
    await expect(codeOf(w.venue.prepare(ann.account, ann.signer, replaceIntent))).resolves.toBe('venue_rejected');
    // Original order remains resting untouched on the book.
    expect(await openOf(w, ann)).toHaveLength(1);
    expect(f((await openOf(w, ann))[0]!.price)).toBe('99000');

    // A replacement whose clientOrderKey collides with another historical order must roll back cleanly without cancelling the original.
    const otherKey = key('rep-other');
    expect(taken(await send(w, ann, order('buy', { amount: '0.02', price: '98000', clientOrderKey: otherKey })))).toBe(true);
    expect(taken(await send(w, ann, { kind: 'cancel_order', symbol: BTC, clientOrderKey: otherKey }))).toBe(true);
    const collideReplace = await send(w, ann, {
      kind: 'replace_order',
      symbol: BTC,
      venueClientOrderId: origId,
      order: order('buy', { amount: '0.05', price: '99500', clientOrderKey: otherKey }),
    });
    expect(collideReplace).toEqual({ definite: false, reason: 'already_submitted' });
    expect(await openOf(w, ann)).toHaveLength(1);
    expect(f((await openOf(w, ann))[0]!.price)).toBe('99000');
  });

  // Catches: non-reduceOnly opposite-side limit orders bypassing riskNow().free when amount <= closable,
  // allowing unlimited unbacked opposite-side resting orders with zero free margin.
  it('enforces margin holds on multiple non-reduceOnly opposite-side orders and triggered non-reduceOnly closes once position size is covered', async () => {
    const w = btc();
    // 10,000 USDC at 20x leverage -> buy 1.8 BTC (~9,000 initial margin, ~1,000 free margin).
    expect(taken(await send(w, ann, market('buy', { amount: '1.8', price: '101000' })))).toBe(true);
    // First non-reduceOnly limit sell for 1.8 BTC @ 120,000 covers the long -> zero extra margin hold -> allowed.
    expect(taken(await send(w, ann, order('sell', { amount: '1.8', price: '120000' })))).toBe(true);
    // Second non-reduceOnly limit sell for 1.8 BTC would open a 1.8 BTC short (~10,890 margin > ~1,000 free) -> MUST be refused!
    expect(refusal(await send(w, ann, order('sell', { amount: '1.8', price: '121000' })))).toBe('insufficient_balance');
    // A non-reduceOnly market sell that closes the long would expose the resting 1.8 BTC @ 120,000 limit sell
    // (10,800 margin > ~10,000 total equity) -> MUST be refused!
    expect(refusal(await send(w, ann, market('sell', { amount: '1.8', price: '99000' })))).toBe('insufficient_balance');
    expect(await openOf(w, ann)).toHaveLength(1);

    // A non-reduceOnly triggered sell sized <= closable that would expose the same resting 1.8 BTC @ 120,000 limit sell
    // must ALSO fail margin check when triggered instead of bypassing ifCarried.
    const trigKey = key('trig-expose');
    expect(
      taken(
        await send(w, ann, {
          ...market('sell', { amount: '1.8', price: '98000', clientOrderKey: trigKey }),
          trigger: { price: a('99500'), source: 'mark', role: 'stop_loss' },
        }),
      ),
    ).toBe(true);
    w.live('BTC', { bid: '99400', ask: '99410' });
    const trigOrder = (
      await w.venue.orderByClientId(
        ann.account,
        (await openOf(w, ann)).length === 1
          ? ((await w.venue.orderHistory(ann.account)).value.find((r) => r.order.trigger)?.order.venueClientOrderId ?? '')
          : '',
      )
    ).value;
    expect(trigOrder).toMatchObject({ status: 'rejected', cancelReason: 'margin' });
    expect(f((await positionOf(w, ann))!.size)).toBe('1.8');
    expect(await openOf(w, ann)).toHaveLength(1);
  });

  // Control: an underwater account can still partially close (staying negative free margin) and can also reduce risk
  // even when a partial close exposes a small portion of a resting opposite-side limit order while strictly improving free margin.
  it('still allows underwater non-reduceOnly partial closes when free margin stays negative and either no hold grows or free margin strictly improves', async () => {
    const w = btc();
    expect(taken(await send(w, ann, market('buy', { amount: '1.8', price: '101000' })))).toBe(true);
    // Push mark down to 96,500 so unrealized PnL (~-6,300) drives free margin negative while staying above liquidation.
    w.live('BTC', { bid: '96499', ask: '96501' });
    expect((await w.venue.balances(ann.account)).value[0]!.free).toBe(ZERO);
    // 1) Underwater partial close with no resting order: free margin stays negative after closing 0.5 BTC, yet allowed.
    expect(taken(await send(w, ann, market('sell', { amount: '0.5', price: '96000' })))).toBe(true);
    expect(f((await positionOf(w, ann))!.size)).toBe('1.3');
    expect((await w.venue.balances(ann.account)).value[0]!.free).toBe(ZERO);

    // 2) Underwater partial close that exposes part of a resting sell (0.9 BTC @ 120,000) while strictly improving free margin.
    expect(taken(await send(w, ann, order('sell', { amount: '0.9', price: '120000' })))).toBe(true);
    expect(taken(await send(w, ann, market('sell', { amount: '0.6', price: '96000' })))).toBe(true);
    expect(f((await positionOf(w, ann))!.size)).toBe('0.7');
  });
});
