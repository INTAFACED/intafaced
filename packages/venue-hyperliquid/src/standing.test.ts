import { describe, expect, it } from 'vitest';
import { BOX_WEIGHT_BUDGET, type VenueLane } from './budget.js';
import type { FetchLike, Json } from './core.js';
import type { MarketStreamSocket } from './market-stream.js';
import { waitingRow, type QuietPress } from './own-press.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

class Probe extends HyperliquidTestnetUserVenue {
  read(body: Record<string, Json>) {
    return this.info(body);
  }
  of(body: Record<string, Json>) {
    return this.trueAt(body)?.getTime() ?? 0;
  }
  sends(action: string) {
    this.forgetReads([ME], action);
  }
  /** An order of ours is sent and answered: it traded nothing. `meanwhile` happens before the answer. */
  quiet(press: QuietPress, meanwhile = () => {}) {
    const before = this.standsNow(ME);
    meanwhile();
    this.sends('order');
    this.afterQuietPress(before, press);
  }
}

class FakeSocket implements MarketStreamSocket {
  sent: Array<{ method: string; subscription?: Record<string, unknown> }> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string) {
    const asked = JSON.parse(data) as FakeSocket['sent'][number];
    this.sent.push(asked);
    if (asked.method === 'subscribe') this.push('subscriptionResponse', asked);
    if (asked.method === 'ping') this.push('pong', null);
  }
  close() {}
  push(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }
}

const ME = `0x${'a'.repeat(40)}`;
const OTHER = `0x${'b'.repeat(40)}`;
const START = Date.parse('2027-01-02T08:00:00.000Z');
const ORDER = { coin: 'ETH', side: 'A', limitPx: '1900', sz: '1', oid: 7, isTrigger: true };
const STATE = { type: 'clearinghouseState', user: ME };
const ORDERS = { type: 'frontendOpenOrders', user: ME };
const FILLS = { type: 'userFillsByTime', user: ME, startTime: START - 3_600_000 };

function setup({ held = false } = {}) {
  let now = START;
  const calls: string[] = [];
  const sockets: FakeSocket[] = [];
  const later: Array<{ readonly at: number; readonly run: () => void }> = [];
  const ticks = new Set<() => void>();
  const caller: { lane: VenueLane } = { lane: 'person' };
  const account = { cash: '100.0', orders: [ORDER] as Json[] };
  const answers: Record<string, () => Json> = {
    clearinghouseState: () => ({
      marginSummary: { accountValue: account.cash, totalRawUsd: account.cash },
      assetPositions: held ? [{ type: 'oneWay', position: { coin: 'ETH', szi: '1' } }] : [],
      time: now,
    }),
    frontendOpenOrders: () => account.orders,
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
      every: (_ms, tick) => (ticks.add(tick), () => void ticks.delete(tick)),
      after: (ms, run) => {
        later.push({ at: now + ms, run });
        return () => {};
      },
    },
  });
  /** Time goes by, and the connection says something now and then, as it does. */
  const pass = async (ms: number, { isSilent = false } = {}) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + 1_000);
      for (const one of later.splice(0)) (one.at <= now ? one.run : () => later.push(one))();
      if (!isSilent) sockets.at(-1)?.push('pong', null);
      await Promise.resolve();
    }
  };
  /** What a page asks for over and over. Gives back what was really sent for it. */
  const look = async (...bodies: Record<string, Json>[]) => {
    calls.length = 0;
    for (const body of bodies) await venue.read(body);
    return [...calls];
  };
  const trade = (...users: string[]) => sockets.at(-1)?.push('trades', [{ coin: 'ETH', time: now, tid: now, px: '2000', sz: '1', users }]);
  /** Long enough for every list to be read once while the trades are followed. */
  const settle = async () => {
    for (let i = 0; i < 2; i += 1) {
      await look(STATE, ORDERS, FILLS);
      await pass(16_000);
    }
    await look(STATE, ORDERS, FILLS);
    await pass(3_000);
  };
  return { venue, account, caller, sockets, pass, look, trade, settle, now: () => now };
}

describe('an account that nothing happens to', () => {
  // Catches: every open page costing the same as a trader's, so that the address is out of requests with a handful of people.
  it('is asked for its money now and then, and its orders and trades are not asked for again', async () => {
    const s = setup();
    await s.settle();
    const sent: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      sent.push(...(await s.look(STATE, ORDERS, FILLS)));
      await s.pass(2_000);
    }
    expect(sent.filter((type) => type !== 'clearinghouseState')).toEqual([]);
    expect(sent.length).toBeLessThanOrEqual(4);
  });

  // Catches: a figure that is known to be right and looks old, and one that looks new and is not.
  it('says of when it is: money of the last moment for which that is known, orders of when they were read', async () => {
    const s = setup();
    await s.settle();
    expect(await s.venue.read(STATE)).toMatchObject({ time: s.now() });
    const orders = async () => {
      await s.venue.read(ORDERS);
      return s.venue.of(ORDERS);
    };
    const readAt = await orders();
    expect(readAt).toBeLessThan(s.now());
    await s.pass(12_000);
    expect(await orders()).toBe(readAt);
  });

  // Catches: a stop that was taken back on the exchange's own page, which no trade tells of, and that still counts as protection.
  it.each(['background', 'watch', 'order', 'exit'] as const)('has its orders read for whoever is no page (%s)', async (lane) => {
    const s = setup();
    await s.settle();
    await s.pass(15_000);
    s.account.orders = [];
    s.caller.lane = lane;
    await s.look(STATE);
    expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
    expect(await s.venue.read(ORDERS)).toEqual([]);
  });

  it('shows a page an order list again for five minutes at most, however full the minute is', async () => {
    const s = setup();
    await s.settle();
    const readAt = [s.now()];
    for (const from = s.now(); s.now() - from < 900_000; await s.pass(4_000)) {
      for (let i = 0; i < 2; i += 1) await s.venue.read({ type: 'meta', i: s.now() + i }).catch(() => null);
      if ((await s.look(STATE, ORDERS)).includes('frontendOpenOrders')) readAt.push(s.now());
    }
    const gaps = readAt.slice(1).map((at, n) => at - (readAt[n] ?? 0));
    expect(Math.max(...gaps)).toBeGreaterThan(100_000);
    expect(Math.max(...gaps, s.now() - (readAt.at(-1) ?? 0))).toBeLessThanOrEqual(304_000);
  });

  // Catches: a stop that went off, and a page that still shows it waiting, or a position that is gone.
  it.each([
    ['a trade that names them', (s: ReturnType<typeof setup>) => s.trade(OTHER, ME)],
    ['something we sent for them', (s: ReturnType<typeof setup>) => s.venue.sends('order')],
  ])(
    'is asked for everything again after %s, also once more when the first answer came so soon that it may be from before',
    async (_, happens) => {
      const s = setup();
      await s.settle();
      happens(s);
      await s.pass(1_000);
      const all = ['clearinghouseState', 'frontendOpenOrders', 'userFillsByTime'];
      expect(await s.look(STATE, ORDERS, FILLS)).toEqual(all);
      await s.pass(16_000);
      expect(await s.look(STATE, ORDERS, FILLS)).toEqual(all);
      await s.pass(16_000);
      expect(await s.look(ORDERS, FILLS)).toEqual([]);
    },
  );

  it('is left alone when others trade', async () => {
    const s = setup();
    await s.settle();
    s.trade(OTHER, OTHER);
    await s.pass(20_000);
    expect(await s.look(ORDERS, FILLS)).toEqual([]);
  });

  // Catches: an order judged by money that left the account a minute ago, which no trade tells of.
  it.each(['order', 'exit'] as const)('is asked for its money itself before an %s', async (lane) => {
    const s = setup();
    await s.settle();
    expect(await s.look(STATE)).toEqual([]);
    s.caller.lane = lane;
    expect(await s.look(STATE)).toEqual(['clearinghouseState']);
  });

  // Catches: a close that is refused because the minute is full of what pages read, though what it asks for is known.
  it('in a full minute gives an exit the money that is known to be right, and refuses what is not known', async () => {
    const s = setup();
    await s.settle();
    s.caller.lane = 'exit';
    const OTHERS = { type: 'clearinghouseState', user: OTHER };
    const isRead = (oid: number) =>
      s.venue.read({ type: 'orderStatus', user: ME, oid }).then(
        () => true,
        () => false,
      );
    for (let oid = 0; await isRead(oid);) oid += 1;
    expect(await s.look(STATE)).toEqual([]);
    await expect(s.look(OTHERS)).rejects.toThrow('weight is spent');
  });

  // Catches: a list of 20 points read again every 45 seconds by everybody, though funding is paid once an hour.
  it('is asked for its funding after the full hour, once more a minute later, and not before the next one', async () => {
    const s = setup({ held: true });
    const FUNDING = { type: 'userFunding', user: ME, startTime: START - 3_600_000 };
    await s.look(FUNDING);
    const times: number[] = [];
    for (let i = 0; i < 1_800; i += 1) {
      await s.pass(4_000);
      if ((await s.look(FUNDING)).length > 0) times.push(Math.round(((s.now() - START) % 3_600_000) / 1_000));
    }
    expect(times.filter((at) => at > 130 && at < 3_590)).toEqual([]);
    expect(times.length).toBeLessThanOrEqual(6);
    expect(times.length).toBeGreaterThanOrEqual(4);
  });

  // Catches: three lists of 20 points after every press for orders over time nobody has, and one that began elsewhere and is never seen.
  it('without an order over time is asked for none after a press, and after a trade that no press explains', async () => {
    const s = setup();
    const PIECES = { type: 'userTwapSliceFillsByTime', user: ME, startTime: START - 3_600_000 };
    await s.settle();
    await s.look(PIECES);
    await s.pass(60_000);
    s.venue.sends('order');
    s.trade(OTHER, ME);
    await s.pass(5_000);
    expect(await s.look(PIECES)).toEqual([]);
    await s.pass(20_000);
    s.trade(OTHER, ME);
    await s.pass(5_000);
    expect(await s.look(PIECES)).toEqual(['userTwapSliceFillsByTime']);
    s.venue.sends('twapOrder');
    expect(await s.look(PIECES)).toEqual(['userTwapSliceFillsByTime']);
  });

  // Catches: a list of 20 points read after every trade though no trade is in it, and money that came in and isn't in the list.
  it('is asked for its payments after money that no trade explains, and after a trade only within ten minutes', async () => {
    const s = setup();
    const PAYMENTS = { type: 'userNonFundingLedgerUpdates', user: ME, startTime: START - 3_600_000 };
    const goesOn = async (ms: number) => {
      const asked: string[] = [];
      for (const end = s.now() + ms; s.now() < end; await s.pass(5_000)) asked.push(...(await s.look(STATE, ORDERS, PAYMENTS)));
      return asked.filter((type) => type === PAYMENTS.type).length;
    };
    await goesOn(40_000);
    s.venue.sends('order');
    s.trade(OTHER, ME);
    s.account.cash = '99.0';
    expect(await goesOn(120_000)).toBe(0);
    s.account.cash = '599.0';
    expect(await goesOn(40_000)).toBe(1);
    s.venue.sends('withdraw3');
    expect(await goesOn(40_000)).toBeGreaterThanOrEqual(1);
    s.trade(OTHER, ME);
    expect(await goesOn(620_000)).toBe(1);
  });

  // Catches: a trade that went by while the connection was gone, and is never heard of.
  it.each([
    ['their money is the same as before', '100.0', []],
    ['their money changed', '99.5', ['frontendOpenOrders', 'userFillsByTime']],
  ])('after the connection was gone: %s', async (_, cash, again) => {
    const s = setup({ held: true });
    await s.settle();
    s.sockets.at(-1)!.onclose?.();
    s.account.cash = cash;
    await s.pass(4_000);
    await s.look(STATE);
    await s.pass(16_000);
    expect(await s.look(STATE, ORDERS, FILLS)).toEqual(['clearinghouseState', ...again]);
  });

  it('after the connection was gone is asked for its orders again, unless its money was read since', async () => {
    const s = setup();
    await s.settle();
    s.sockets.at(-1)!.onclose?.();
    await s.pass(4_000);
    expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
  });

  // Catches: a connection that is open and says nothing, which proves nothing about the last ten seconds.
  it('is asked for its orders again when the connection fell silent', async () => {
    const s = setup();
    await s.settle();
    await s.pass(10_000, { isSilent: true });
    expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
  });

  // Catches: money that came in, and a list of payments that doesn't know it.
  it('is asked for everything again once its money is another', async () => {
    const s = setup();
    await s.settle();
    s.account.cash = '150.0';
    await s.pass(16_000);
    expect(await s.look(STATE)).toEqual(['clearinghouseState']);
    expect(await s.look(ORDERS, FILLS)).toEqual(['frontendOpenOrders', 'userFillsByTime']);
  });

  // Catches: what a position is worth standing still while its price moves.
  it('has its positions read as often as before', async () => {
    const s = setup({ held: true });
    await s.settle();
    for (let i = 0; i < 3; i += 1) {
      expect(await s.look(STATE)).toEqual(['clearinghouseState']);
      await s.pass(2_000);
    }
  });
});

describe('an order of ours that traded nothing', () => {
  const STOP = { coin: 'ETH', side: 'A', limitPx: '1800', sz: '1', origSz: '1', oid: 8, cloid: '0xb', isTrigger: true, children: [] };
  /** The answer, and what was asked of the exchange for it. */
  const list = async (s: ReturnType<typeof setup>) => {
    const asked = await s.look(ORDERS, FILLS);
    return { oids: (await s.venue.read(ORDERS)) as Json, asked };
  };

  // Catches: everybody who sets a stop or takes an order back paying 40 points for two lists, so that twenty people fill the minute.
  it('stands in the list of what waits, or is gone from it, and nothing is asked for again', async () => {
    const s = setup();
    await s.settle();
    const readAt = s.venue.of(ORDERS);
    await s.pass(3_000);
    await s.look(STATE);
    s.venue.quiet({ added: STOP });
    expect(await list(s)).toEqual({ oids: [STOP, ORDER], asked: [] });
    expect(s.venue.of(ORDERS)).toBe(readAt);
    await s.look(STATE);
    await s.pass(16_000);
    await s.look(STATE);
    expect(await list(s)).toEqual({ oids: [STOP, ORDER], asked: [] });
    s.venue.quiet({ gone: ['7'] });
    expect(await list(s)).toEqual({ oids: [STOP], asked: [] });
    await s.pass(3_000);
    await s.look(STATE);
    s.venue.quiet({ gone: ['0xb'] });
    expect(await list(s)).toEqual({ oids: [], asked: [] });
  });

  // Catches: a list that was worked out from a press counting as read, for whoever watches over the stops in it.
  it('gives its list to a page only', async () => {
    const s = setup();
    await s.settle();
    await s.pass(13_000);
    s.venue.quiet({ added: STOP });
    s.caller.lane = 'watch';
    expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
  });

  // Catches: the money of everybody who moves a stop being read four times over, and a limit order that reserves money nobody sees leave.
  it.each([
    ['a stop that only closes', { ...STOP, reduceOnly: true }, []],
    ['an order that may reserve money', { ...STOP, isTrigger: false }, ['clearinghouseState']],
  ])('leaves the money as it was only if it is %s', async (_, added, asked) => {
    const s = setup();
    await s.settle();
    s.venue.quiet({ added });
    expect(await s.look(STATE)).toEqual(asked);
  });

  // Catches: a stop that went off at the same moment and is shown as waiting, and two orders at once of which the list knows one.
  it.each([
    ['a trade was heard of before the answer', (s: ReturnType<typeof setup>) => s.venue.quiet({ added: STOP }, () => s.trade(OTHER, ME))],
    ['a trade is heard of after it', (s: ReturnType<typeof setup>) => (s.venue.quiet({ added: STOP }), s.trade(OTHER, ME))],
    ['another was sent meanwhile', (s: ReturnType<typeof setup>) => s.venue.quiet({ added: STOP }, () => s.venue.sends('order'))],
    [
      'the one taken back belongs to others',
      (s: ReturnType<typeof setup>) => {
        s.venue.quiet({ gone: ['7', '9'] });
      },
    ],
  ])('proves nothing where %s: the list is read', async (_, happens) => {
    const s = setup();
    await s.settle();
    happens(s);
    await s.pass(16_000);
    expect((await s.look(ORDERS, FILLS))[0]).toBe('frontendOpenOrders');
  });

  // Catches: a list that was only ever worked out, and is never compared with the exchange in a busy minute.
  it('is compared with what the exchange says within five minutes', async () => {
    const s = setup();
    await s.settle();
    s.venue.quiet({ added: STOP });
    const asked: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      await s.pass(16_000);
      asked.push(...(await s.look(STATE, ORDERS)));
    }
    expect(asked).toContain('frontendOpenOrders');
  });

  // Catches: an order that traded in part, or a stop that waits for its entry, taken for one that waits alone.
  it.each([
    ['one that waits whole', {}, 'open', true],
    ['one that traded in part', { sz: '0.4' }, 'open', false],
    ['one with stops of its own', { children: [STOP] }, 'open', false],
    ['one for a whole position', { isPositionTpsl: true }, 'open', false],
    ['one that is done', {}, 'filled', false],
  ])('is %s', (_, more, status, waits) => {
    const order = { ...STOP, ...more };
    expect(waitingRow({ status: 'order', order: { order, status } })).toEqual(waits ? order : null);
  });
});
