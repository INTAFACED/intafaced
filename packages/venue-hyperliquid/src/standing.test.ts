import { describe, expect, it, vi } from 'vitest';
import { WaitingOrders } from './waiting-orders.js';
import { BOX_WEIGHT_BUDGET, type VenueLane } from './budget.js';
import { isObj } from './account-feed.js';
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
  /** Orders of ours go out under these names. */
  orders(names: readonly string[], beforeTheAnswer = () => {}) {
    this.goesOut(ME, { type: 'order', orders: names.map((c) => ({ c })) });
    beforeTheAnswer();
    this.forgetReads([ME], 'order', { isTold: true });
  }
  /** An action of ours goes out just as it is. */
  sendsOut(action: { readonly type: string } & Record<string, Json>, beforeTheAnswer = async () => {}) {
    const isTold = this.goesOut(ME, action);
    return beforeTheAnswer().then(() => this.forgetReads([ME], action.type, { isTold }));
  }
  /** An order of ours is sent and answered: it traded nothing. `meanwhile` happens before the answer. */
  quiet(press: QuietPress, meanwhile = () => {}) {
    const before = this.standsNow(ME);
    meanwhile();
    this.orders('added' in press && isObj(press.added) ? [String(press.added.cloid)] : []);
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
const ORDER = { coin: 'ETH', side: 'A', limitPx: '1900', sz: '1', oid: 7, isTrigger: true, reduceOnly: true, orderType: 'Stop Market' };
const STATE = { type: 'clearinghouseState', user: ME };
const ORDERS = { type: 'frontendOpenOrders', user: ME };
const FILLS = { type: 'userFillsByTime', user: ME, startTime: START - 3_600_000 };

/** As the exchange answers for one order, by its number or by our name for it. */
const statusOf = ({ orders, gone }: { readonly orders: readonly Json[]; readonly gone: readonly Json[] }, oid: Json | undefined): Json => {
  const find = (among: readonly Json[]) => among.find((one) => isObj(one) && (one.oid === oid || one.cloid === oid));
  const order = find(orders) ?? find(gone);
  return order === undefined
    ? { status: 'unknownOid' }
    : { status: 'order', order: { order, status: orders.includes(order) ? 'open' : 'canceled', statusTimestamp: START } };
};

function setup({ held = false, budget = BOX_WEIGHT_BUDGET } = {}) {
  let now = START;
  const calls: string[] = [];
  const sockets: FakeSocket[] = [];
  const later: Array<{ readonly at: number; readonly run: () => void }> = [];
  const ticks = new Set<() => void>();
  const caller: { lane: VenueLane } = { lane: 'person' };
  const account = {
    cash: '100.0',
    free: '100.0',
    orders: [ORDER] as Json[],
    gone: [] as Json[],
    payments: [] as Json[],
    beside: [] as Json[],
  };
  const answers: Record<string, (asked: Record<string, Json>) => Json> = {
    clearinghouseState: () => ({
      marginSummary: { accountValue: account.cash, totalRawUsd: account.cash },
      withdrawable: account.free,
      assetPositions: held ? [{ type: 'oneWay', position: { coin: 'ETH', szi: '1' } }] : [],
      time: now,
    }),
    frontendOpenOrders: () => account.orders,
    orderStatus: ({ oid }) => statusOf(account, oid),
    userNonFundingLedgerUpdates: () => account.payments,
    subAccounts: () => account.beside.map((name) => ({ name, subAccountUser: `0x${String(name).repeat(40)}` })),
  };
  const fetch: FetchLike = async (_url, init) => {
    const asked = JSON.parse(init.body) as Record<string, Json>;
    const type = String(asked.type);
    calls.push(type);
    return { ok: true, status: 200, text: async () => JSON.stringify(answers[type]?.(asked) ?? []) };
  };
  const venue = new Probe({
    appEnv: 'test',
    fetch,
    clock: () => new Date(now),
    shareReads: true,
    budget,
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
  /**
   * What a page asks for over and over. Gives back what was really sent for it. Whether the stops in a list cover the trades takes the trades, which
   * a page asks for anyway: they are told only where they were asked for here.
   */
  const look = async (...bodies: Record<string, Json>[]) => {
    calls.length = 0;
    for (const body of bodies) await venue.read(body);
    return bodies.some(({ type }) => type === STATE.type) ? [...calls] : calls.filter((type) => type !== STATE.type);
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
  return { venue, account, calls, caller, sockets, pass, look, trade, settle, now: () => now };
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
  it.each([
    ['background', 'frontendOpenOrders'],
    ['order', 'frontendOpenOrders'],
    ['watch', 'orderStatus'],
    ['exit', 'orderStatus'],
  ] as const)('has its orders read for whoever is no page (%s)', async (lane, asked) => {
    const s = setup();
    await s.settle();
    await s.pass(15_000);
    Object.assign(s.account, { orders: [], gone: [ORDER] });
    s.caller.lane = lane;
    await s.look(STATE);
    expect(await s.look(ORDERS)).toEqual([asked]);
    expect(await s.venue.read(ORDERS)).toEqual([]);
  });

  it('shows a page an order list again for five minutes at most, however full the minute is', async () => {
    const s = setup();
    await s.settle();
    const [readAt, wholeAt] = [[s.now()], [s.now()]];
    for (const from = s.now(); s.now() - from < 900_000; await s.pass(4_000)) {
      for (let i = 0; i < 2; i += 1) await s.venue.read({ type: 'meta', i: s.now() + i }).catch(() => null);
      const asked = await s.look(STATE, ORDERS);
      if (asked.includes('frontendOpenOrders')) wholeAt.push(s.now());
      if (asked.includes('frontendOpenOrders') || asked.includes('orderStatus')) readAt.push(s.now());
    }
    const longest = (all: readonly number[]) => Math.max(...all.slice(1).map((at, n) => at - (all[n] ?? 0)), s.now() - (all.at(-1) ?? 0));
    expect(longest(readAt)).toBeGreaterThan(100_000);
    expect(longest(readAt)).toBeLessThanOrEqual(304_000);
    expect(longest(wholeAt)).toBeLessThanOrEqual(904_000);
  });

  // Catches: an order placed at the exchange itself by somebody who had nothing, missing from their list for half an hour.
  it('that holds nothing has its whole list read seldom in a full minute, and at once when something takes from its money', async () => {
    const s = setup();
    s.account.orders = [];
    await s.settle();
    const fill = (i: number) => s.venue.read({ type: 'meta', i: s.now() + i }).catch(() => null);
    const wholeAt: number[] = [];
    const go = async (ms: number) => {
      for (const from = s.now(); s.now() - from < ms; await s.pass(4_000)) {
        for (let i = 0; i < 2; i += 1) await fill(i);
        if ((await s.look(STATE, ORDERS)).includes('frontendOpenOrders')) wholeAt.push(s.now());
      }
    };
    await go(700_000);
    // Once while the minute was still filling up.
    expect(wholeAt.length).toBeLessThanOrEqual(1);
    wholeAt.length = 0;
    s.account.orders = [ORDER];
    s.account.free = '60.0';
    await go(160_000);
    expect(wholeAt.length).toBeGreaterThan(0);
    expect(await s.venue.read(ORDERS)).toEqual([ORDER]);
  });

  // Catches: the balance of somebody who trades getting minutes old because newcomers have waited longer for what they never had.
  it('has its money read before what newcomers wait for, however long they have waited', async () => {
    const s = setup({ budget: { ...BOX_WEIGHT_BUDGET, waitMs: 0 } });
    await s.settle();
    const ask = (body: Record<string, Json>) =>
      s.venue.read(body).then(
        () => true,
        () => false,
      );
    const waiting = new Set(Array.from({ length: 200 }, (_, i) => `0xnew${i}`));
    const newcomers = async () => {
      for (const user of waiting) if (await ask({ type: 'frontendOpenOrders', user })) waiting.delete(user);
    };
    for (const from = s.now(); s.now() - from < 120_000; await s.pass(2_000)) {
      await newcomers();
      await ask(STATE);
    }
    expect(waiting.size).toBeGreaterThan(50);
    s.trade(ME, OTHER);
    const from = s.now();
    do {
      await newcomers();
      await s.pass(2_000);
    } while (!(await ask(STATE)));
    const waitedMs = s.now() - from;
    expect(waitedMs).toBeLessThan(5_000);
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
      expect(await s.look(STATE, ORDERS, FILLS)).toEqual(['clearinghouseState', 'frontendOpenOrders', 'userFillsByTime']);
      await s.pass(16_000);
      expect(await s.look(STATE, ORDERS, FILLS)).toEqual(['clearinghouseState', 'frontendOpenOrders', 'userFillsByTime']);
      await s.pass(16_000);
      expect(await s.look(ORDERS, FILLS)).toEqual([]);
    },
  );

  // Catches: every balance and every list read twice after each press, and the first time for nothing, so that the minute is full at half as many people.
  it('in a full minute has its positions read at once after a press, and the rest once, as soon as the answer lasts', async () => {
    const SPOT = { type: 'spotClearinghouseState', user: ME };
    const s = setup({ budget: { ...BOX_WEIGHT_BUDGET, backgroundFloor: 0, exitFloor: 0 } });
    await s.settle();
    for (let i = 0; i < 35; i += 1) await s.venue.read({ type: 'meta', i });
    s.venue.sends('order');
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      s.calls.length = 0;
      const all = Promise.all([STATE, SPOT, ORDERS].map((body) => s.venue.read(body)));
      await vi.advanceTimersByTimeAsync(2_000);
      expect(s.calls).toEqual(['clearinghouseState']);
      await s.pass(3_000);
      await vi.advanceTimersByTimeAsync(1_000);
      await all;
      await s.venue.read(STATE);
      expect(s.calls.toSorted()).toEqual(['clearinghouseState', 'clearinghouseState', 'frontendOpenOrders', 'spotClearinghouseState']);
      await s.pass(9_000);
      await Promise.all([STATE, SPOT, ORDERS].map((body) => s.venue.read(body)));
      expect(s.calls).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: orders and balance that never come for somebody who trades all the time, because each trade makes the page wait for the next moment of rest.
  it('in a full minute has its orders read though it trades again and again', async () => {
    const s = setup({ budget: { ...BOX_WEIGHT_BUDGET, backgroundFloor: 0, exitFloor: 0 } });
    await s.settle();
    for (let i = 0; i < 35; i += 1) await s.venue.read({ type: 'meta', i });
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      s.trade(ME, OTHER);
      s.calls.length = 0;
      let isThere = false;
      const page = s.venue.read(ORDERS).then(() => (isThere = true));
      for (let i = 0; i < 4; i += 1) {
        await s.pass(1_000);
        s.trade(ME, OTHER);
        await vi.advanceTimersByTimeAsync(1_000);
      }
      expect(isThere).toBe(true);
      await page;
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: everybody in a trade read again and again in the ten seconds after each full hour, when the exchange may not have paid the funding yet.
  it('that holds something is shown as it stood at the full hour until the funding is surely paid, and is read then', async () => {
    const s = setup({ held: true });
    const hour = START + 3_600_000;
    await s.pass(3_600_000 - 36_000);
    await s.settle();
    await s.pass(hour + 7_000 - s.now());
    expect(s.venue.of(STATE)).toBe(hour);
    await s.pass(4_000);
    // Not known to be true any more: it is as old as its reading.
    expect(s.venue.of(STATE)).toBeLessThan(hour);
    expect(await s.look(STATE)).toEqual(['clearinghouseState']);
  });

  // Catches: money shown as on its way for up to three hours after the bridge paid it, which the exchange lists minutes after it left the account.
  it('has a withdrawal looked for that the exchange lists minutes later, and not with every look of the page', async () => {
    const s = setup();
    await s.settle();
    const nonce = s.now();
    const withdrawal = async () =>
      (await s.venue.withdrawal({ venueId: s.venue.venue.id, owner: ME, subAccount: null }, String(nonce))).value?.status ?? null;
    s.venue.sends('withdraw3');
    s.account.cash = '90.0';
    let asked = 0;
    const until = async (ms: number) => {
      for (const end = s.now() + ms; s.now() < end; await s.pass(5_000)) {
        await s.look(STATE, ORDERS);
        s.calls.length = 0;
        const said = await withdrawal();
        asked += s.calls.length;
        if (said !== null) return said;
      }
      return null;
    };
    expect(await until(280_000)).toBeNull();
    expect(asked).toBeLessThanOrEqual(7);
    s.account.payments = [
      { time: s.now(), hash: `0x${'1'.repeat(64)}`, delta: { type: 'withdraw', usdc: '9.0', nonce: nonce * 1_000, fee: '1.0' } },
    ];
    expect(await until(70_000)).toBe('done');
  });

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
    expect(await s.look(ORDERS)).toEqual(['orderStatus']);
  });

  // Catches: a connection that is open and says nothing, which proves nothing about the last ten seconds.
  it('is asked for its orders again when the connection fell silent', async () => {
    const s = setup();
    await s.settle();
    await s.pass(10_000, { isSilent: true });
    expect(await s.look(ORDERS)).toEqual(['orderStatus']);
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

describe('the accounts beside the main one', () => {
  const main = (s: ReturnType<typeof setup>) => ({ venueId: s.venue.venue.id, owner: ME, subAccount: null });
  const names = async (s: ReturnType<typeof setup>, wanted?: string) =>
    (await s.venue.subAccounts(main(s), wanted)).value.map(({ name }) => name);

  // Catches: somebody told that the account they opened a minute ago isn't theirs, until a list that is kept for minutes runs out.
  it('are asked for again when one is wanted that the kept list lacks, by address or by name, and not at every look', async () => {
    const s = setup();
    s.account.beside = ['1'];
    expect(await names(s)).toEqual(['1']);
    await s.pass(60_000);
    s.account.beside = ['1', '2', '3'];
    s.calls.length = 0;
    expect(await names(s)).toEqual(['1']);
    expect(await names(s, '1')).toEqual(['1']);
    expect(s.calls).toEqual([]);
    expect(await names(s, `0x${'2'.repeat(40)}`)).toEqual(['1', '2', '3']);
    await names(s, '3');
    for (let i = 0; i < 5; i += 1) await names(s, 'nobody');
    expect(s.calls).toEqual(['subAccounts']);
  });

  // Catches: an account that was just opened and that a server of the exchange doesn't know yet, missing from every list for minutes.
  it('are read again soon after one was opened, and for whoever is no page as often as before', async () => {
    const s = setup();
    await names(s);
    s.venue.sends('createSubAccount');
    expect(await names(s)).toEqual([]);
    s.account.beside = ['1'];
    await s.pass(16_000);
    expect(await names(s)).toEqual(['1']);
    await s.pass(16_000);
    s.account.beside = ['1', '2'];
    expect(await names(s)).toEqual(['1']);
    s.caller.lane = 'watch';
    expect(await names(s)).toEqual(['1', '2']);
  });
});

describe('the orders that wait, asked for one by one', () => {
  const waits = (oid: number, more: Record<string, Json> = {}) => ({ ...ORDER, oid, cloid: `0x${oid}`, sz: '1', origSz: '1', ...more });
  /** Long enough that a page asks again. */
  const later = async (s: ReturnType<typeof setup>) => {
    await s.pass(20_000);
    s.venue.orders([]);
    return { asked: await s.look(ORDERS), rows: await s.venue.read(ORDERS), at: s.venue.of(ORDERS) };
  };
  const began = async (orders: readonly Json[], more = {}) => {
    const s = setup(more);
    Object.assign(s.account, { orders });
    await s.settle();
    return s;
  };

  // Catches: a stop that somebody took back on the exchange's own page and that our page goes on showing, and the old price of one that trails.
  it('are each as they are now', async () => {
    const [stays, trails, part, back] = [waits(1), waits(2, { triggerPx: '1900' }), waits(3), waits(4)];
    const s = await began([stays, trails, part, back]);
    const now = [stays, { ...trails, triggerPx: '1950' }, { ...part, sz: '0.4' }];
    Object.assign(s.account, { orders: now, gone: [back] });
    expect(await later(s)).toEqual({ rows: now, asked: Array.from({ length: 4 }, () => 'orderStatus'), at: s.now() });
  });

  // Catches: an entry with its stop that traded at once, and a page that says there is no stop because it knows only the orders from before.
  it('with what we sent since: the entry that traded is not among them, its stop is', async () => {
    const s = await began([waits(1)]);
    s.venue.orders(['0x2', '0x3']);
    Object.assign(s.account, { orders: [waits(3), waits(1)], gone: [waits(2)] });
    expect(await s.look(ORDERS)).toEqual(['orderStatus', 'orderStatus', 'orderStatus']);
    expect(await s.venue.read(ORDERS)).toEqual([waits(3), waits(1)]);
    expect((await later(s)).asked).toEqual(['orderStatus', 'orderStatus']);
  });

  // Catches: every entry bringing the whole list again, because its trade is heard of before its answer and seems to be from elsewhere.
  it('after a trade of our own too, and as a list after one that nothing of ours explains', async () => {
    const s = await began([waits(1)]);
    s.venue.orders(['0x2'], () => s.trade(OTHER, ME));
    s.account.gone = [waits(2)];
    expect(await s.look(ORDERS)).toEqual(['orderStatus', 'orderStatus']);
    await s.pass(20_000);
    s.trade(OTHER, ME);
    await s.pass(3_000);
    expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
  });

  // Catches: an order the exchange took a moment to know, and that is never looked for again.
  it('with one that the exchange does not know yet, as soon as it does', async () => {
    const s = await began([]);
    s.venue.orders(['0x2']);
    expect(await s.venue.read(ORDERS)).toEqual([]);
    Object.assign(s.account, { orders: [waits(2)] });
    expect((await later(s)).rows).toEqual([waits(2)]);
  });

  const trails = {
    type: 'trailingStop',
    asset: 1,
    isBuy: false,
    sz: '1',
    reduceOnly: true,
    retracement: { pct: '1%' },
    activationPx: null,
  };
  // Catches: a stop that trails, set beside a plain one, that the page doesn't show, and without which taking off the plain one is refused.
  it.each(['person', 'exit', 'watch'] as const)(
    'are read as a list after a stop that trails, which has no name of ours: %s',
    async (lane) => {
      const s = await began([waits(1)]);
      const both = [{ ...ORDER, oid: 2 }, waits(1)];
      s.caller.lane = lane;
      await s.venue.sendsOut(trails, async () => void (await s.look(ORDERS)));
      // The exchange answered, and the server we read from doesn't know it yet.
      expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
      s.account.orders = both;
      await s.pass(20_000);
      expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
      expect(await s.venue.read(ORDERS)).toEqual(both);
      expect(await later(s)).toMatchObject({ rows: both, asked: ['orderStatus', 'orderStatus'] });
    },
  );

  // Catches: somebody's first order, missing for minutes, because their first list came from a server that didn't know it yet.
  it('are read as a list once more where the first one came right after an order of ours', async () => {
    const s = setup();
    s.account.orders = [];
    await s.look(STATE);
    s.venue.orders(['0x2']);
    await s.look(STATE, ORDERS);
    s.account.orders = [waits(2)];
    await s.pass(20_000);
    expect(await s.look(STATE, ORDERS)).toContain('frontendOpenOrders');
    expect(await s.venue.read(ORDERS)).toEqual([waits(2)]);
  });

  // Catches: every cancel costing a whole list, and an action nobody thought of that leaves an old one standing.
  it.each([
    ['cancelByCloid', 'orderStatus'],
    ['scheduleCancel', 'orderStatus'],
    ['somethingNew', 'frontendOpenOrders'],
  ])('after %s are asked for with %s', async (type, asked) => {
    const s = await began([waits(1)]);
    await s.venue.sendsOut({ type });
    expect(await s.look(ORDERS)).toEqual([asked]);
  });

  // Catches: an entry that waits with a stop of its own, shown as if that stop protected something already.
  it.each([
    ['one waits with exits of its own', [waits(1)], ['0x2'], [waits(2, { children: [waits(3)] }), waits(1)]],
    ['one of them is in no answer', [waits(1)], [], []],
    ['a stop is there and its entry is not yet', [], ['0x2', '0x3'], [waits(3)]],
    ['there are many', [1, 2, 3, 4, 5, 6, 7].map((oid) => waits(oid)), [], [1, 2, 3, 4, 5, 6, 7].map((oid) => waits(oid))],
  ])('are read as a list where %s', async (_, orders, sent, now) => {
    const s = await began(orders);
    s.venue.orders(sent);
    Object.assign(s.account, { orders: now });
    expect((await s.look(ORDERS)).at(-1)).toBe('frontendOpenOrders');
    expect(await s.venue.read(ORDERS)).toEqual(now);
  });

  // Catches: an order that opens something, or somebody who closes an account, deciding from a list that lacks what was placed at the exchange itself.
  it.each([
    ['order', 'frontendOpenOrders'],
    ['background', 'frontendOpenOrders'],
    ['exit', 'orderStatus'],
    ['watch', 'orderStatus'],
  ] as const)('are read as a list for an order and for our own jobs, and one by one for an exit and the watch: %s', async (lane, asked) => {
    const s = await began([waits(1)]);
    await s.pass(20_000);
    s.venue.orders([]);
    await s.look(STATE);
    s.caller.lane = lane;
    expect(await s.look(ORDERS)).toEqual([asked]);
  });

  // Catches: an order, or a job of ours, that is given the short list an exit read a moment ago, without what was placed at the exchange itself.
  it.each([
    ['exit', 'order'],
    ['exit', 'background'],
    ['watch', 'order'],
    ['person', 'order'],
  ] as const)('are read as a list right after the %s asked for each, where it is for %s', async (before, lane) => {
    const s = await began([waits(1)]);
    await s.pass(20_000);
    s.venue.orders([]);
    const all = [waits(2), waits(1)];
    s.account.orders = all;
    s.caller.lane = before;
    expect(await s.look(ORDERS)).toEqual(['orderStatus']);
    s.caller.lane = lane;
    expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
    expect(await s.venue.read(ORDERS)).toEqual(all);
  });

  // Catches: somebody with three orders whose list is never whole, because each time there is room for two of them and for the third there isn't.
  it('are asked for together or not at all', async () => {
    const lists = new WaitingOrders();
    lists.whole({ key: 'list', user: ME, askedMs: 0 }, JSON.stringify([waits(1), waits(2)]));
    lists.sent(ME, { type: 'order', orders: [{ c: '0x3' }] }, 0);
    const [wanted, asked]: [unknown[], unknown[]] = [[], []];
    const again = (hasRoom: boolean) =>
      lists.again('list', {
        room: async (orders) => {
          wanted.push(orders);
          if (!hasRoom) throw new Error('the minute is full');
        },
        ask: async (oid) => (asked.push(oid), statusOf({ orders: [waits(1), waits(2), waits(3)], gone: [] }, oid)),
        isHere: () => true,
        now: () => 0,
      });
    await expect(again(false)).rejects.toThrow('the minute is full');
    expect({ wanted, asked }).toEqual({ wanted: [[1, 2, '0x3']], asked: [] });
    expect(JSON.parse((await again(true)) ?? 'null')).toEqual([waits(3), waits(1), waits(2)]);
  });

  // Catches: a list for an order that is a page's look at each order, because both asked at the same moment.
  it('are not taken from a page that asks at the same moment', async () => {
    const s = await began([waits(1)]);
    await s.pass(20_000);
    s.venue.orders([]);
    const page = s.venue.read(ORDERS);
    s.caller.lane = 'order';
    expect(await s.look(ORDERS)).toContain('frontendOpenOrders');
    await page;
  });

  // Catches: the account of everybody in a trade getting old every ten minutes, because their page waits for the whole list, which weighs 20.
  it('go on being asked for each while the whole list finds no room', async () => {
    const s = await began([waits(1)], { budget: { ...BOX_WEIGHT_BUDGET, waitMs: 0 } });
    const fill = async () => {
      for (let i = 0; i < 60; i += 1) await s.venue.read({ type: 'meta', i: s.now() + i }).catch(() => null);
    };
    const asked: string[] = [];
    for (const from = s.now(); s.now() - from < 700_000; await s.pass(4_000)) {
      await fill();
      s.calls.length = 0;
      await s.venue.read(STATE).catch(() => null);
      await s.venue.read(ORDERS);
      asked.push(...s.calls);
    }
    expect(asked).toContain('orderStatus');
    expect(asked).not.toContain('frontendOpenOrders');
  });

  // Catches: an order placed at the exchange itself that comes five minutes later than it could, because nobody asks again for a list that found no room.
  it('are read whole behind the page as soon as that is due and has room, and the next look has it', async () => {
    const s = await began([waits(1)], { budget: { ...BOX_WEIGHT_BUDGET, waitMs: 0 } });
    const all = [waits(2), waits(1)];
    s.account.orders = all;
    let isWhole = false;
    for (const from = s.now(); s.now() - from < 600_000 && !isWhole; await s.pass(4_000)) {
      for (let i = 0; i < 3; i += 1) await s.venue.read({ type: 'meta', i: s.now() + i }).catch(() => null);
      await s.venue.read(STATE).catch(() => null);
      isWhole = JSON.stringify(await s.venue.read(ORDERS)) === JSON.stringify(all);
    }
    expect(isWhole).toBe(true);
  });

  // Catches: the page, or the watch, given what an exit read a moment ago, for which nobody looked whether a stop is missing from it.
  it.each(['person', 'watch'] as const)(
    'are read as a list for a %s right after an exit asked for each, where no stop covers the trade',
    async (lane) => {
      const s = await began([], { held: true });
      await s.pass(20_000);
      s.venue.orders([]);
      const all = [waits(1)];
      s.account.orders = all;
      s.caller.lane = 'exit';
      expect(await s.venue.read(ORDERS)).toEqual([]);
      s.caller.lane = lane;
      expect(await s.look(ORDERS)).toEqual(['frontendOpenOrders']);
      expect(await s.venue.read(ORDERS)).toEqual(all);
    },
  );

  // Catches: somebody told that their trade has no stop, or that a part of it has none, though they had set it at the exchange itself a minute before.
  it.each([
    ['person', 'for too little', { sz: '0.5' }, true],
    ['watch', 'for too little', { sz: '0.5' }, true],
    ['watch', 'on the other side', { side: 'B' }, true],
    ['watch', 'of another market', { coin: 'BTC' }, true],
    ['watch', 'that is a target', { orderType: 'Take Profit Market' }, true],
    ['person', 'that is large enough', {}, false],
    ['watch', 'for the whole trade, whatever its size', { sz: '0.0', isPositionTpsl: true }, false],
  ] as const)('are read as a list for a %s where the only stop is one %s', async (lane, _, stop, isWhole) => {
    const known = waits(1, stop);
    const s = await began([known], { held: true });
    await s.pass(20_000);
    s.venue.orders([]);
    const all = [waits(2), known];
    s.account.orders = all;
    s.caller.lane = lane;
    expect(await s.look(ORDERS)).toEqual(isWhole ? ['orderStatus', 'frontendOpenOrders'] : ['orderStatus']);
    expect(await s.venue.read(ORDERS)).toEqual(isWhole ? all : [known]);
  });
});

describe('an order of ours that traded nothing', () => {
  const STOP = { coin: 'ETH', side: 'A', limitPx: '1800', sz: '1', origSz: '1', oid: 8, cloid: '0xb', isTrigger: true, children: [] };
  /** The answer, and what was asked of the exchange for it. */
  const list = async (s: ReturnType<typeof setup>) => {
    const asked = await s.look(ORDERS, FILLS);
    return { oids: (await s.venue.read(ORDERS)) as Json, asked };
  };

  // Catches: everybody who sets a stop or takes an order back paying 40 points for two lists, so that twenty people fill the minute, and a page
  // that goes on checking because its list is from before the press.
  it('stands in the list of what waits, or is gone from it, and only that list is asked for, order by order', async () => {
    const s = setup();
    await s.settle();
    await s.pass(3_000);
    await s.look(STATE);
    s.account.orders = [STOP, ORDER];
    s.venue.quiet({ added: STOP });
    expect(await list(s)).toEqual({ oids: [STOP, ORDER], asked: ['orderStatus', 'orderStatus'] });
    expect(s.venue.of(ORDERS)).toBe(s.now());
    await s.look(STATE);
    await s.pass(16_000);
    await s.look(STATE);
    expect(await list(s)).toEqual({ oids: [STOP, ORDER], asked: [] });
    Object.assign(s.account, { orders: [STOP], gone: [ORDER] });
    s.venue.quiet({ gone: ['7'] });
    expect(await list(s)).toEqual({ oids: [STOP], asked: ['orderStatus', 'orderStatus'] });
    await s.pass(3_000);
    await s.look(STATE);
    Object.assign(s.account, { orders: [], gone: [ORDER, STOP] });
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
    expect(await s.look(ORDERS)).toContain('orderStatus');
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
  ])('proves nothing where %s: the orders and the trades are asked for', async (_, happens) => {
    const s = setup();
    await s.settle();
    happens(s);
    await s.pass(16_000);
    const asked = await s.look(FILLS, ORDERS);
    expect(asked[0]).toBe('userFillsByTime');
    expect(['orderStatus', 'frontendOpenOrders']).toContain(asked[1]);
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
