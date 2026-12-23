import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { VenueSubmitOutcome } from '@intafaced/venue-contracts';
import {
  a,
  BTC,
  exit,
  f,
  fillsOf,
  market,
  money,
  openOf,
  order,
  person,
  positionOf,
  send,
  signed,
  world,
  type Person,
  type World,
} from './practice.testkit.js';

const ann = person('ann');
const ben = person('ben');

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

  // Catches: a retry or a double click that trades twice; the answer to the first must come back, also after a restart.
  it('does one signed action once, however often it arrives', async () => {
    const w = btc();
    const { prepared, signature } = await signed(w, ann, market('buy', { amount: '0.1', price: '101000' }));
    const [first, second] = await Promise.all([w.venue.submit(prepared, signature), w.venue.submit(prepared, signature)]);
    expect(second).toEqual(first);
    w.restart();
    w.live('BTC', { bid: '100000', ask: '100010' });
    expect(await w.venue.submit(prepared, signature)).toEqual(first);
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

  // Catches: play money leaving as if it were money, or our refusal blamed on somebody else's exchange.
  it('never pays practice money out', async () => {
    const w = btc();
    const out = { kind: 'withdraw', asset: 'USDC', amount: a('5'), destination: ann.wallet.address, withdrawalKey: 'withdraw:test:1' };
    const said = await w.venue
      .prepare(ann.account, ann.signer, out as never)
      .catch((e: { refusal: { code: string; detail: string } }) => e.refusal);
    expect(said).toMatchObject({ code: 'not_offered', detail: expect.stringContaining('practice money') });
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

  // Catches: a position larger than the money behind it.
  it('is refused, and changes nothing, when the free money does not cover it', async () => {
    const w = btc();
    expect(refusal(await send(w, ann, market('buy', { amount: '3', price: '101000' })))).toBe('insufficient_balance');
    expect([await money(w, ann), await positionOf(w, ann), await fillsOf(w, ann)]).toEqual(['10000', null, []]);
    const seen = await w.venue.preview(ann.account, market('buy', { amount: '3', price: '101000' }));
    expect(seen.value.refusal?.code).toBe('insufficient_balance');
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
    expect(await money(w, ann)).toBe('9499.95');
    expect(await money(w, ben)).toBe('0');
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

  // Catches: a feed that goes quiet without telling, and prices of a minute ago still being traded on.
});
