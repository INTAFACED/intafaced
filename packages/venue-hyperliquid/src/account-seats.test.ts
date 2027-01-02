import { describe, expect, it } from 'vitest';
import { BOX_WEIGHT_BUDGET, type VenueLane } from './budget.js';
import type { FetchLike, Json } from './core.js';
import type { MarketStreamSocket } from './market-stream.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

class Probe extends HyperliquidTestnetUserVenue {
  read(body: Record<string, Json>, how: { fresh?: boolean } = {}) {
    return this.info(body, how);
  }
  /** As it is around every signed action: counted right before it goes out, and everything older is forgotten once it is answered. */
  sends(user: string, action = 'order') {
    this.spendSent(action, 1, user);
    this.forgetReads([user], action);
  }
}

type Wire = { method: string; subscription?: { type: string; user?: string; coin?: string; dex?: string } };
/** Confirms everything, and holds no more people than it is told to. */
class FakeSocket implements MarketStreamSocket {
  subs: NonNullable<Wire['subscription']>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string) {
    const { method, subscription: of } = JSON.parse(data) as Wire;
    if (method === 'ping') return this.push('pong', null);
    if (of === undefined) return;
    if (method === 'unsubscribe') this.subs = this.subs.filter((one) => JSON.stringify(one) !== JSON.stringify(of));
    else {
      this.subs.push(of);
      this.push('subscriptionResponse', { method, subscription: of });
    }
  }
  close() {}
  push(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }
  get people() {
    return [...new Set(this.subs.flatMap(({ user }) => user ?? []))];
  }
}

const person = (n: number) => `0x${String(n).padStart(40, '0')}`;
const ME = person(1);
const START = Date.parse('2027-01-02T08:20:00.000Z');
const stop = (oid: number) => ({ coin: 'ETH', side: 'A', limitPx: '1900', sz: '1', oid, isTrigger: true });
const ORDERS = { type: 'frontendOpenOrders', user: ME };
const STATE = { type: 'clearinghouseState', user: ME };
const LEVERAGE = { type: 'activeAssetData', user: ME, coin: 'ETH' };

function setup(accountSeats = 2) {
  let now = START;
  const calls: string[] = [];
  const sockets: FakeSocket[] = [];
  let later: { readonly at: number; readonly run: () => void }[] = [];
  const caller: { lane: VenueLane } = { lane: 'person' };
  const answers: Record<string, () => Json> = {
    clearinghouseState: () => ({ marginSummary: { accountValue: '100', totalRawUsd: '100' }, assetPositions: [], time: now }),
    frontendOpenOrders: () => [stop(1)],
    activeAssetData: () => ({ user: ME, coin: 'ETH', leverage: { type: 'cross', value: 5 } }),
  };
  const fetch: FetchLike = async (_url, init) => {
    const type = String((JSON.parse(init.body) as Record<string, Json>).type);
    calls.push(type);
    return { ok: true, status: 200, text: async () => JSON.stringify(answers[type]?.() ?? []) };
  };
  const venue = new Probe({
    appEnv: 'test',
    fetch,
    clock: () => new Date(now),
    shareReads: true,
    accountSeats,
    budget: BOX_WEIGHT_BUDGET,
    lane: () => caller.lane,
    warn: () => {},
    marketStream: {
      connect: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        queueMicrotask(() => socket.onopen?.());
        return socket;
      },
      every: () => () => {},
      after: (ms, run) => {
        const one = { at: now + ms, run };
        later.push(one);
        return () => void (later = later.filter((other) => other !== one));
      },
    },
  });
  const pass = async (ms: number) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + 100);
      const due = later.filter(({ at }) => at <= now);
      later = later.filter(({ at }) => at > now);
      for (const { run } of due) run();
      for (const socket of sockets) socket.push('pong', null);
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    }
  };
  /** Reads while time goes by, as it does for whoever waits. Says what came and what was asked of the exchange for it. */
  const look = async (body: Record<string, Json>, how: { fresh?: boolean } = {}) => {
    calls.length = 0;
    const read: { answer?: Json } = {};
    const from = now;
    void venue.read(body, how).then((answer) => (read.answer = answer));
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    while (read.answer === undefined && now - from < 5_000) await pass(100);
    return { answer: read.answer, asked: [...calls], waitedMs: now - from };
  };
  const seats = () => sockets.find(({ people }) => people.length > 0);
  const push = (channel: string, data: Record<string, Json>) => seats()?.push(channel, { user: ME, ...data });
  return { venue, caller, pass, look, push, seats, answers };
}
/** Somebody who has pressed an order and whose page has looked at everything once. */
async function seated() {
  const s = setup();
  s.venue.sends(ME);
  for (const body of [ORDERS, STATE, LEVERAGE]) await s.look(body);
  await s.pass(20_000);
  return s;
}

describe('the accounts that are followed over the live connection', () => {
  // Catches: an open page asking for a list of 20 points after every press, for everybody who trades.
  it('whoever sends an order hears what became of it without asking, as soon as it is there', async () => {
    const s = await seated();
    s.venue.sends(ME);
    const looking = s.look(ORDERS);
    s.push('openOrders', { dex: '', orders: [stop(2)] });
    expect(await looking).toMatchObject({ answer: [{ oid: 2 }], asked: [] });
    await s.pass(4_000);
    expect(await s.look(ORDERS)).toMatchObject({ answer: [{ oid: 2 }], asked: [] });
  });

  // Catches: a page that waits for a push that never comes, or shows the list from before the press.
  it('asks when nothing comes within a moment, and never gives what was pushed before the press', async () => {
    const s = await seated();
    s.push('openOrders', { dex: '', orders: [stop(7)] });
    s.venue.sends(ME);
    const { answer, asked, waitedMs } = await s.look(ORDERS);
    expect([answer, asked]).toEqual([[stop(1)], ['frontendOpenOrders']]);
    expect(waitedMs).toBeLessThanOrEqual(800);
  });

  // Catches: an order that waits for a push, or goes out by money from before.
  it.each(['order', 'exit'] as const)('an %s waits for no push, and its money is asked for', async (lane) => {
    const s = await seated();
    s.venue.sends(ME);
    s.caller.lane = lane;
    expect(await s.look(ORDERS)).toMatchObject({ asked: ['frontendOpenOrders'], waitedMs: 0 });
    s.push('clearinghouseState', { dex: '', clearinghouseState: { marginSummary: {}, assetPositions: [], time: START + 30_000 } });
    expect(await s.look(STATE)).toMatchObject({ asked: ['clearinghouseState'], waitedMs: 0 });
  });

  // Catches: an order judged by the leverage from before it was changed.
  it('the leverage an order goes out by is what the exchange said after the last press, or is asked for', async () => {
    const s = await seated();
    const say = (value: number) => s.push('activeAssetData', { coin: 'ETH', leverage: { type: 'cross', value } });
    say(5);
    expect(await s.look(LEVERAGE, { fresh: true })).toMatchObject({ answer: { leverage: { value: 5 } }, asked: [] });
    s.venue.sends(ME, 'updateLeverage');
    say(5);
    expect((await s.look(LEVERAGE, { fresh: true })).asked).toEqual(['activeAssetData']);
    await s.pass(2_000);
    say(9);
    expect(await s.look(LEVERAGE, { fresh: true })).toMatchObject({ answer: { leverage: { value: 9 } }, asked: [] });
    await s.pass(10_000);
    expect((await s.look(LEVERAGE, { fresh: true })).asked).toEqual(['activeAssetData']);
  });

  // Catches: an eleventh person on the connection, which the exchange refuses, and two who take the seat from each other at every press.
  it('holds no more people than it may, and gives a seat on only after ten minutes without an order', async () => {
    const s = setup(2);
    const press = async (n: number) => {
      s.venue.sends(person(n));
      await s.look({ type: 'frontendOpenOrders', user: person(n) });
    };
    for (const n of [1, 2, 3]) await press(n);
    expect(s.seats()?.people).toEqual([person(1), person(2)]);
    await s.pass(500_000);
    await press(2);
    await s.pass(200_000);
    await press(3);
    await s.look({ type: 'frontendOpenOrders', user: person(2) });
    expect(s.seats()?.people.sort()).toEqual([person(2), person(3)]);
    expect(() => setup(11)).toThrow('1 to 10');
  });

  // Catches: one person's orders on another person's page.
  it('what is pushed about one person is never given for another', async () => {
    const s = await seated();
    const other = person(2);
    s.venue.sends(other);
    await s.look({ ...ORDERS, user: other });
    s.venue.sends(ME);
    s.push('openOrders', { user: other, dex: '', orders: [stop(66)] });
    expect((await s.look(ORDERS)).answer).toEqual([stop(1)]);
    expect((await s.look({ ...ORDERS, user: other })).answer).toMatchObject([{ oid: 66 }]);
    // An order update doesn't say whose it is. Nobody is asked about again for somebody else's.
    s.seats()?.push('orderUpdates', [{ order: { ...stop(9), timestamp: START }, status: 'open', statusTimestamp: START }]);
    expect(await s.look({ ...ORDERS, user: other })).toMatchObject({ answer: [{ oid: 66 }], asked: [] });
  });
});
