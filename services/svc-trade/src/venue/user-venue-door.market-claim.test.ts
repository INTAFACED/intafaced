import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  afterEach(() => {
    vi.restoreAllMocks();
    return kit.stop();
  });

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
    kit.setClock(kit.clock + 15_000);
    expect(await press(otherTab, market('order:once:first', 'buy', '0.2'))).toMatchObject({ accepted: true });

    kit.setClock(kit.clock + 1_000);
    await expect(press(tab, market('order:once:second', 'buy', '0.2', { price: a('3050') }))).rejects.toMatchObject(SAME);
    await expect(tab.submit(kit.principal, signedLate.actionKey, await kit.sign(signedLate.prepared))).rejects.toMatchObject(SAME);
    expect(await kit.positions()).toEqual([`long ${a('1.2')}`]);

    expect(await press(tab, market('order:once:other', 'buy', '0.3'))).toMatchObject({ accepted: true });
    expect(await press(tab, market('order:once:wanted', 'buy', '0.2'), new Date(kit.clock + 1).toISOString())).toMatchObject({
      accepted: true,
    });
    expect(await kit.positions()).toEqual([`long ${a('1.7')}`]);
  });

  // Catches: the phone that sends an order a second time, because the exchange took it from the laptop and doesn't show it yet.
  it('holds the same order back while the exchange does not show the last one, and nothing else', async () => {
    const press = async (door: UserVenueDoor, order: PlaceUserOrderIntent) => {
      const { actionKey, prepared } = await kit.prepare(door, order, { reviewedAt: new Date(kit.clock).toISOString() });
      return (await door.submit(kit.principal, actionKey, await kit.sign(prepared))).outcome;
    };
    expect(await press(tab, market('order:late:laptop', 'buy', '0.2'))).toMatchObject({ accepted: true });
    kit.setClock(kit.clock + 5_000);
    kit.shows = false;
    await expect(press(otherTab, market('order:late:phone', 'buy', '0.2'))).rejects.toMatchObject({
      code: 'trade.venue_same_order_sent',
      message: expect.stringContaining('does not show it yet'),
    });
    expect(await kit.positions()).toEqual([`long ${a('1.2')}`]);
    expect(await press(otherTab, market('order:late:other', 'buy', '0.3'))).toMatchObject({ accepted: true });
    expect(await press(otherTab, close('close:late', '0.5'))).toMatchObject({ accepted: true });
    kit.shows = true;
    expect(await press(otherTab, market('order:late:wanted', 'buy', '0.2'))).toMatchObject({ accepted: true });
    kit.shows = false;
    kit.setClock(kit.clock + 60_001);
    expect(await press(otherTab, market('order:late:minute', 'buy', '0.2'))).toMatchObject({ accepted: true });
  });

  // Catches: an entry with two alike targets of which only the first part is bought, and the whole entry bought twice by a second review.
  it('takes every part of one entry, each once, and refuses the same entry from another review', async () => {
    const SAME = { code: 'trade.venue_same_order_sent' };
    const reviewedAt = new Date(kit.clock).toISOString();
    const press = async (door: UserVenueDoor, key: string) => {
      const { actionKey, prepared } = await kit.prepare(door, market(key, 'buy', '0.1'), { reviewedAt });
      return (await door.submit(kit.principal, actionKey, await kit.sign(prepared))).outcome;
    };
    expect(await press(tab, 'order:parts:one:p1')).toMatchObject({ accepted: true });
    expect(await press(tab, 'order:parts:one:p2')).toMatchObject({ accepted: true });
    await press(tab, 'order:parts:one:p2').catch(() => null);
    for (const again of ['order:parts:two:p1', 'order:parts:two:p2', 'order:parts:two'])
      await expect(press(otherTab, again)).rejects.toMatchObject(SAME);
    expect(await kit.positions()).toEqual([`long ${a('1.2')}`]);
  });

  // Catches: signedSince read before holdMarkets missing an order signed by another key while holdMarkets runs.
  it('refuses as sent already when another key signs the same order while holdMarkets runs', async () => {
    const SAME = { code: 'trade.venue_same_order_sent' };
    const reviewedAt = new Date(kit.clock).toISOString();
    const origClaim = kit.store.claimMarkets.bind(kit.store);
    vi.spyOn(kit.store, 'claimMarkets').mockImplementationOnce(async (...args) => {
      const other = await kit.prepare(otherTab, market('order:once:raced-other', 'buy', '0.2'), {
        as: kit.wallet,
        reviewedAt,
      });
      expect((await otherTab.submit(kit.principal, other.actionKey, await kit.sign(other.prepared, kit.wallet))).outcome).toMatchObject({
        accepted: true,
      });
      return origClaim(...args);
    });
    await expect(kit.prepare(tab, market('order:once:raced-mine', 'buy', '0.2'), { reviewedAt })).rejects.toMatchObject(SAME);
    expect(await kit.positions()).toEqual([`long ${a('1.2')}`]);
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

  describe('an action the person gave up before it was sent', () => {
    const UNKNOWN = { code: 'trade.venue_action_unknown' };
    const FREE = { state: 'free' };

    /** The person's own trading session, started in this sign-in. */
    beforeEach(async () => {
      const approve = {
        kind: 'approve_agent',
        agentAddress: kit.agent.address.toLowerCase(),
        agentName: 'TEST',
        validUntil: null,
      } as const;
      const approval = await kit.sim.prepare(kit.account, { role: 'owner', address: kit.owner }, approve);
      const key = `session-key:${kit.principal.userId}:TEST:${kit.principal.fam}.1`;
      await kit.store.insertOnce(kit.principal.userId, key, approval, new Date(kit.clock));
    });

    // Catches: a close taken back at the last moment that keeps every other close of the same position waiting for fifteen seconds.
    it('frees its market at once, for the next close and for any other order', async () => {
      const taken = await kit.prepare(tab, close('close:free:back', '1'));
      await expect(kit.prepare(otherTab, close('close:free:again', '1'))).rejects.toMatchObject(BUSY);
      expect(await otherTab.releaseUnsent(kit.principal, taken.actionKey)).toEqual(FREE);
      expect(await tab.releaseUnsent(kit.principal, taken.actionKey)).toEqual(FREE);
      expect(await kit.send(otherTab, close('close:free:again', '1'))).toMatchObject({ accepted: true });
      expect(await kit.positions()).toEqual([]);
      expect(kit.sends).toBe(1);
    });

    // Catches: a person who lets go, or leaves the page, before the claim is even there: it would then be taken for an action nobody wants any more.
    it('frees its market also when it is given up while it is still being made ready', async () => {
      let ready = () => {};
      const madeReady = new Promise<void>((resolve) => (ready = resolve));
      const connect = async (): Promise<UserVenue> => {
        const venue = await kit.connect();
        const prepare: UserVenue['prepare'] = async (...asked) => madeReady.then(() => venue.prepare(...asked));
        return new Proxy(venue, { get: (target, prop) => (prop === 'prepare' ? prepare : Reflect.get(target, prop)) });
      };
      const slow = kit.prepare(kit.door({ connect }), close('close:free:slow', '1'));
      const looks = [() => {}, ready, async () => void (await slow)];
      const givingUp = kit.door({ wait: async () => void (await looks.shift()?.()) });
      expect(await givingUp.releaseUnsent(kit.principal, 'close:free:slow')).toEqual(FREE);
      expect(looks).toEqual([]);
      expect(await kit.send(otherTab, close('close:free:next', '1'))).toMatchObject({ accepted: true });
    });

    // Catches: a market given back while an order may be at the exchange, so that a second one goes out beside it.
    it.each(['never arrives', 'answer lost'] as const)('keeps the market of one that was sent, when its answer %s', async (wire) => {
      const { actionKey } = await unanswered(market('order:free:sent', 'buy', '0.5'), wire);
      expect(await tab.releaseUnsent(kit.principal, actionKey)).toEqual({ state: 'sent' });
      const held = (await kit.store.marketHolders([`${kit.sim.venue.id}|${kit.owner}||ETH-PERP`])).map((h) => [h.businessKey, h.until]);
      expect(held).toEqual([[actionKey, null]]);
      if (wire === 'never arrives') await expect(kit.prepare(otherTab, close('close:free:half', '0.5'))).rejects.toMatchObject(BUSY);
    });

    // Catches: the same while the exchange is still being asked, before anything is known about the answer.
    it('keeps the market of one that is being sent at this moment', async () => {
      let answers = () => {};
      const answered = new Promise<void>((resolve) => (answers = resolve));
      let asked = () => {};
      const atTheVenue = new Promise<void>((resolve) => (asked = resolve));
      const connect = async (): Promise<UserVenue> => {
        const venue = await kit.connect();
        const submit: UserVenue['submit'] = async (...sent) => {
          asked();
          await answered;
          return venue.submit(...sent);
        };
        return new Proxy(venue, { get: (target, prop) => (prop === 'submit' ? submit : Reflect.get(target, prop)) });
      };
      const slow = kit.door({ connect });
      const { actionKey, prepared } = await kit.prepare(slow, close('close:free:going', '0.4'));
      const going = slow.submit(kit.principal, actionKey, await kit.sign(prepared));
      await atTheVenue;
      expect(await tab.releaseUnsent(kit.principal, actionKey)).toEqual({ state: 'sent' });
      await expect(kit.prepare(otherTab, close('close:free:beside', '0.4'))).rejects.toMatchObject(BUSY);
      answers();
      expect((await going).outcome).toMatchObject({ accepted: true });
      expect(await kit.positions()).toEqual([`long ${a('0.6')}`]);
    });

    // Catches: a signature that arrives after its market was given back and goes out beside the order that took its place, or the other way round.
    it('is refused beside the order that took its place, and takes the market again when none did', async () => {
      const late = await kit.prepare(tab, market('order:free:late', 'buy', '0.2'));
      await tab.releaseUnsent(kit.principal, late.actionKey);
      await unanswered(market('order:free:other', 'buy', '0.3'));
      await expect(tab.submit(kit.principal, late.actionKey, await kit.sign(late.prepared))).rejects.toMatchObject(BUSY);
      expect(kit.sends).toBe(1);
      expect(await kit.positions()).toEqual([`long ${a('1')}`]);

      kit.setClock(late.prepared.signedExpiryMs! + 120_000);
      const alone = await kit.prepare(tab, market('order:free:alone', 'buy', '0.2'));
      await tab.releaseUnsent(kit.principal, alone.actionKey);
      kit.wire = 'never arrives';
      await tab.submit(kit.principal, alone.actionKey, await kit.sign(alone.prepared));
      kit.wire = 'through';
      await expect(kit.prepare(otherTab, market('order:free:after', 'buy', '0.2'))).rejects.toMatchObject(BUSY);
    });

    // Catches: somebody else, or a request of the person, that gives back the market an engine of ours holds for its own exit.
    it("is given up by its own holder only: not by another account, and never one of our engines' actions", async () => {
      const mine = await kit.prepare(tab, close('close:free:mine', '1'));
      const other = { ...kit.principal, sub: 'x', userId: '11111111-1111-4111-8111-1111111e0918' } as typeof kit.principal;
      const door = kit.door({ wait: async () => undefined });
      await expect(door.releaseUnsent(other, mine.actionKey)).rejects.toMatchObject(UNKNOWN);
      await expect(door.releaseUnsent(kit.principal, 'close:free:nobody')).rejects.toMatchObject(UNKNOWN);
      await expect(kit.prepare(otherTab, close('close:free:theirs', '1'))).rejects.toMatchObject(BUSY);

      const engine = { ...mine.prepared, signer: { role: 'agent' as const, address: '0x00000000000000000000000000000000000000e1' } };
      await kit.store.insertOnce(kit.principal.userId, 'protection:free:engine', engine, new Date(kit.clock));
      const abandoned = vi.spyOn(kit.store, 'abandonMarkets');
      await expect(door.releaseUnsent(kit.principal, 'protection:free:engine')).rejects.toMatchObject(UNKNOWN);
      expect(abandoned).not.toHaveBeenCalled();
    });

    // Catches: a confirmed order that our own checks refuse, and that then keeps the market although it never left.
    it('frees its market when it is refused before it is signed, or can not be kept', async () => {
      const refused = await kit.prepare(tab, close('close:free:refused', '1'));
      const signature = await kit.sign(refused.prepared, kit.wallet);
      await expect(tab.submit(kit.principal, refused.actionKey, signature)).rejects.toBeInstanceOf(Error);
      vi.spyOn(kit.store, 'insertOnce').mockRejectedValueOnce(new Error('TEST: the store is away'));
      await expect(kit.prepare(tab, close('close:free:unkept', '1'))).rejects.toThrow('TEST: the store is away');
      expect(await kit.send(otherTab, close('close:free:then', '1'))).toMatchObject({ accepted: true });
      expect(kit.sends).toBe(1);
    });
  });
});
