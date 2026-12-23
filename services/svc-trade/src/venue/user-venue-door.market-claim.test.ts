import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, UserVenue, VenueIntent } from '@intafaced/venue-contracts';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import type { UserVenueDoor } from './user-venue-door.js';

const a = parseAmount;
const BUSY = { code: 'trade.venue_market_busy' };

const market = (key: string, side: 'buy' | 'sell', amount: string, over: Partial<PlaceUserOrderIntent> = {}) =>
  ethPerp(key, { side, type: 'market', timeInForce: 'IOC', amount: a(amount), price: a(side === 'buy' ? '3100' : '2900'), ...over });
const close = (key: string, amount: string) => market(key, 'sell', amount, { reduceOnly: true });

describe('one action at a time may change a position on a market', () => {
  let kit: TestVenueDoor;
  let tab: UserVenueDoor;
  let otherTab: UserVenueDoor;

  beforeEach(async () => {
    kit = await TestVenueDoor.start();
    await kit.onVenue(market('order:claim:entry', 'buy', '1'));
    tab = kit.door();
    otherTab = kit.door();
  });
  afterEach(() => kit.stop());

  async function unanswered(intent: VenueIntent, wire: TestVenueDoor['wire'] = 'never arrives') {
    const { actionKey, prepared } = await kit.prepare(tab, intent);
    const signature = await kit.sign(prepared);
    kit.wire = wire;
    expect((await tab.submit(kit.principal, actionKey, signature)).outcome.definite).toBe(false);
    kit.wire = 'through';
    return { actionKey, prepared, signature };
  }

  // Catches: F1. A close with no answer, then a plain sell on the same market: if both land, the long becomes a short the person never asked for.
  it('refuses a plain sell while a close has no answer, and takes it once that close can no longer land', async () => {
    const { prepared } = await unanswered(close('close:claim:f1', '1'));
    await expect(kit.prepare(otherTab, market('order:claim:sell', 'sell', '1'))).rejects.toMatchObject(BUSY);
    kit.setClock(prepared.signedExpiryMs! + 59_999);
    await expect(kit.prepare(otherTab, market('order:claim:sell', 'sell', '1'))).rejects.toMatchObject(BUSY);
    kit.setClock(prepared.signedExpiryMs! + 60_000);
    expect(await kit.send(otherTab, market('order:claim:sell', 'sell', '0.4'))).toMatchObject({ accepted: true });
    expect(await kit.positions()).toEqual([`long ${a('0.6')}`]);
  });

  // Catches: a close that did land, with its answer lost, still holding the market after the venue shows its record.
  it("frees the market as soon as the venue's own record answers", async () => {
    await unanswered(close('close:claim:landed', '1'), 'answer lost');
    expect(await kit.send(otherTab, market('order:claim:next', 'buy', '0.3'))).toMatchObject({ accepted: true });
    expect(await kit.positions()).toEqual([`long ${a('0.3')}`]);
  });

  // Catches: two tabs, or a phone and a desk, that both send a close of the same position.
  it('sends one close when two tabs press at once', async () => {
    const presses = await Promise.allSettled([
      kit.prepare(tab, close('close:claim:tab-1', '1')),
      kit.prepare(otherTab, close('close:claim:tab-2', '1')),
    ]);
    expect(presses.filter((p) => p.status === 'rejected')).toMatchObject([{ reason: BUSY }]);
    for (const p of presses) {
      if (p.status === 'fulfilled') await tab.submit(kit.principal, p.value.actionKey, await kit.sign(p.value.prepared));
    }
    expect(kit.sends).toBe(1);
    expect(await kit.positions()).toEqual([]);
  });

  // Catches: one order that two open reviews, in two tabs, each send.
  it('sends an order once when two tabs confirm it one after the other, and again once it is reviewed again', async () => {
    const SAME = { code: 'trade.venue_same_order_sent' };
    const reviewedAt = new Date(kit.clock).toISOString();
    const press = async (door: UserVenueDoor, order: PlaceUserOrderIntent, at = reviewedAt) => {
      const { actionKey, prepared } = await kit.prepare(door, order, { reviewedAt: at });
      return (await door.submit(kit.principal, actionKey, await kit.sign(prepared))).outcome;
    };
    const signedLate = await kit.prepare(tab, market('order:once:late', 'buy', '0.2'), { reviewedAt });
    kit.setClock(kit.clock + 60_000);
    expect(await press(otherTab, market('order:once:first', 'buy', '0.2'))).toMatchObject({ accepted: true });

    kit.setClock(kit.clock + 60_000);
    await expect(press(tab, market('order:once:second', 'buy', '0.2', { price: a('3050') }))).rejects.toMatchObject(SAME);
    await expect(tab.submit(kit.principal, signedLate.actionKey, await kit.sign(signedLate.prepared))).rejects.toMatchObject(SAME);
    expect(await kit.positions()).toEqual([`long ${a('1.2')}`]);

    expect(await press(tab, market('order:once:other', 'buy', '0.3'))).toMatchObject({ accepted: true });
    expect(await press(tab, market('order:once:wanted', 'buy', '0.2'), new Date(kit.clock + 1).toISOString())).toMatchObject({
      accepted: true,
    });
    expect(await kit.positions()).toEqual([`long ${a('1.7')}`]);
  });

  // Catches: an action left unsigned that blocks its market for good, or one signed after its hold ended that is sent beside the action that took its place.
  it('lets an unsigned action go after fifteen seconds, and takes the market again before it is signed', async () => {
    const first = await kit.prepare(tab, market('order:claim:left', 'buy', '0.2'));
    await expect(kit.prepare(otherTab, market('order:claim:second', 'buy', '0.3'))).rejects.toMatchObject(BUSY);
    kit.setClock(kit.clock + 15_000);
    const second = await kit.prepare(otherTab, market('order:claim:second', 'buy', '0.3'));
    const signatures = await Promise.all([kit.sign(first.prepared), kit.sign(second.prepared)]);
    kit.wire = 'never arrives';
    const presses = await Promise.allSettled([
      tab.submit(kit.principal, first.actionKey, signatures[0]),
      otherTab.submit(kit.principal, second.actionKey, signatures[1]),
    ]);
    expect(presses.filter((p) => p.status === 'fulfilled')).toHaveLength(1);
    expect(presses.find((p) => p.status === 'rejected')).toMatchObject({ reason: BUSY });
    expect(kit.sends).toBe(1);
  });

  // Catches: a partial close, a reverse or a change let through during an unknown, so two of them add up to more than the person asked for; or a full close held back with them while the market runs away.
  it('keeps a partial close waiting on an unknown order and lets one full close go', async () => {
    await unanswered(market('order:claim:unknown', 'buy', '0.5'));
    await expect(kit.prepare(tab, close('close:claim:half', '0.5'))).rejects.toMatchObject(BUSY);
    await expect(kit.prepare(tab, market('order:claim:reverse', 'sell', '2'))).rejects.toMatchObject(BUSY);
    const whole = await unanswered(close('close:claim:whole', '1'));
    await expect(kit.prepare(otherTab, close('close:claim:again', '1'))).rejects.toMatchObject(BUSY);
    expect((await kit.sim.submit(whole.prepared, whole.signature)).definite).toBe(true);
    expect(await kit.positions()).toEqual([]);
  });

  // Catches: a close that waits for an account read while the venue answers none, so a person can't get out just when the venue is overloaded.
  it('closes a position while the venue answers no account read', async () => {
    const unread = () => Promise.reject(new Error('TEST: the venue answers no account read'));
    const connect = async (): Promise<UserVenue> =>
      new Proxy(await kit.connect(), {
        get: (target, prop) => (prop === 'positions' || prop === 'openOrders' ? unread : Reflect.get(target, prop)),
      });
    const overloaded = kit.door({ connect });
    await unanswered(close('close:claim:part', '0.4'), 'answer lost');
    expect(await kit.send(overloaded, close('close:claim:rest', '0.6'))).toMatchObject({ accepted: true });
    expect(await kit.positions()).toEqual([]);
  });

  // Catches: a part close with no answer that locks a person in, or a full close that slips past another one.
  it('lets a full close go past an unanswered part close, and only one of them', async () => {
    await unanswered(close('close:claim:part', '0.4'));
    await expect(kit.prepare(otherTab, close('close:claim:part-2', '0.4'))).rejects.toMatchObject(BUSY);
    await unanswered(close('close:claim:whole', '1'));
    await expect(kit.prepare(otherTab, close('close:claim:again', '1'))).rejects.toMatchObject(BUSY);
  });

  // Catches: the full close let through on a venue that has not said it holds an order to reduce-only.
  it('keeps a full close waiting where the venue does not say how it treats an oversized reduce-only order', async () => {
    const connect = async (): Promise<UserVenue> => {
      const venue = await kit.connect();
      const silent = { ...venue.venue, reduceOnly: undefined };
      return new Proxy(venue, { get: (target, prop) => (prop === 'venue' ? silent : Reflect.get(target, prop)) });
    };
    await unanswered(market('order:claim:unknown', 'buy', '0.5'));
    await expect(kit.prepare(kit.door({ connect }), close('close:claim:whole', '1'))).rejects.toMatchObject(BUSY);
  });

  // Catches: the block holding back a stop while the market runs, or a stop and a late close together turning the position round.
  it("never holds back the engine's exit or a resting stop, and neither can open or turn a position", async () => {
    const lost = await unanswered(close('close:claim:lost', '1'));
    const stop = close('stop:claim:rest', '1');
    const trigger = { price: a('2000'), source: 'mark', role: 'stop_loss' } as const;
    expect(await kit.send(otherTab, { ...stop, trigger })).toMatchObject({ accepted: true });
    const exit = close('protection:fire:claim:1', '1');
    expect(await kit.send(otherTab, exit, { protectionEngine: true })).toMatchObject({ accepted: true });
    expect(await kit.positions()).toEqual([]);
    await expect(kit.prepare(otherTab, market('order:claim:plain', 'sell', '1'))).rejects.toMatchObject(BUSY);
    expect(await kit.sim.submit(lost.prepared, lost.signature)).toMatchObject({ definite: true, accepted: false });
    expect(await kit.positions()).toEqual([]);
  });

  // Catches: a batch signed at once that never answers and holds its market after the venue shows its orders.
  it('frees the market when the venue shows the orders of an unanswered batch', async () => {
    const actionKey = 'order:claim:ladder';
    const orders = [ethPerp(`${actionKey}:1`), ethPerp(`${actionKey}:2`, { price: a('1990') })];
    const { prepared } = await kit.prepare(tab, { kind: 'place_orders', actionKey, orders }, { as: kit.wallet });
    const signature = await kit.sign(prepared, kit.wallet);
    await expect(kit.prepare(otherTab, ethPerp('order:claim:wait'))).rejects.toMatchObject(BUSY);
    kit.wire = 'answer lost';
    expect((await tab.submit(kit.principal, actionKey, signature)).outcome.definite).toBe(false);
    kit.wire = 'through';
    expect(await kit.send(otherTab, ethPerp('order:claim:wait'))).toMatchObject({ accepted: true });
  });

  // Catches: a changed order whose answer was lost, with no record of its own on the venue, that holds its market for good.
  it('frees the market when an unanswered change can no longer land', async () => {
    expect(await kit.send(tab, ethPerp('order:claim:rest'))).toMatchObject({ accepted: true });
    const open = (await kit.sim.openOrders(kit.account)).value[0]!;
    const change = {
      kind: 'replace_order',
      symbol: 'ETH-PERP',
      venueClientOrderId: open.venueClientOrderId!,
      order: ethPerp('order:claim:rest-2', { price: a('1980') }),
    } as const;
    const signer = { role: 'agent', address: kit.agent.address.toLowerCase() } as const;
    const { prepared } = await tab.prepare(kit.principal, { owner: kit.owner, signer, intent: change, actionKey: 'replace:claim:1' });
    kit.wire = 'never arrives';
    await tab.submit(kit.principal, 'replace:claim:1', await kit.sign(prepared));
    kit.wire = 'through';
    await expect(kit.prepare(otherTab, ethPerp('order:claim:after'))).rejects.toMatchObject(BUSY);
    kit.setClock(prepared.signedExpiryMs! + 60_000);
    expect(await kit.send(otherTab, ethPerp('order:claim:after'))).toMatchObject({ accepted: true });
  });

  // Catches: the block reaching further than the market the unknown is on, or slowing orders that each have their answer.
  it('blocks nothing on another market, and nothing after an answer', async () => {
    for (const n of ['1', '2', '3']) expect(await kit.send(tab, ethPerp(`order:claim:rung-${n}`))).toMatchObject({ accepted: true });
    await unanswered(market('order:claim:unknown', 'buy', '0.5'));
    const spot = ethPerp('order:claim:spot', { symbol: 'BTC-USDC', amount: a('0.01'), price: a('30000') });
    expect(await kit.send(tab, spot)).toMatchObject({ accepted: true });
  });
});
