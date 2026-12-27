/** The whole way: the exchange as it speaks on the wire, one look, and the words on the screen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('@raycast/api', () => ({
  LocalStorage: {
    getItem: async (key: string) => disk.get(key),
    setItem: async (key: string, value: string) => void disk.set(key, value),
    removeItem: async (key: string) => void disk.delete(key),
  },
}));
const { ask } = await import('./answer');
const { keepAddress } = await import('./keep');
const { safeText, shortly } = await import('./words');

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 26, 9, 30);
const ME = `0x${'ab'.repeat(20)}`;
const OTHER = `0x${'cd'.repeat(20)}`;

interface Sent {
  method: string;
  id?: number;
  request?: { type: string; payload: { type: string; user?: string; coin?: string; req?: { coin: string } } };
  subscription?: { type: string; user?: string; coin?: string };
}
/** What the exchange charges, as its own pages say it: 60 for the kind of account, 2 for coins and a book, 20 for the rest. */
const PRICE: Record<string, number> = { userRole: 60, spotClearinghouseState: 2, l2Book: 2, candleSnapshot: 27 };
const QUESTIONS = /^(?:userRole|userAbstraction|extraAgents|spotClearinghouseState|borrowLendUserState|subAccounts|perpConciseAnnotations|metaAndAssetCtxs|perpsAtOpenInterestCap|l2Book|candleSnapshot)$/; // prettier-ignore
const STREAMS = /^(?:allDexsClearinghouseState|openOrders|twapStates|userFills|activeAssetCtx)$/;

/** What is wrong with what left this computer, for somebody who entered `mine`. */
function wrongWith(sent: readonly { url: string; text: string }[], mine: string): string[] {
  return sent.flatMap(({ url, text }) => {
    const { method, request, subscription, ...rest } = JSON.parse(text) as Sent;
    const more = Object.keys(rest).filter((name) => name !== 'id');
    const asked = request?.payload ?? subscription;
    const known = method === 'ping' || (method === 'post' ? request?.type === 'info' && QUESTIONS.test(request.payload.type) : /^(?:un)?subscribe$/.test(method) && STREAMS.test(subscription?.type ?? '')); // prettier-ignore
    return [
      ...(/^wss:\/\/api\.hyperliquid\.[x]yz\/ws$/.test(url) ? [] : [`goes to ${url}`]),
      ...(known && more.length === 0 ? [] : ['does more than read']),
      ...(asked?.user === undefined || asked.user === mine ? [] : ['names somebody else']),
      ...(/signature|nonce|"action"|key"/i.test(text) ? ['is signed'] : []),
    ];
  });
}

/** One more trade without a stop, beside the BTC one or in place of it. `worst` is the share its price once moved against it in a day. */
interface Trade {
  coin: string;
  /** Below zero for a short. */
  size: number;
  mark: number;
  worst: number;
  /** The highest leverage of its market. */
  most: number;
  /** Money set apart for it alone. */
  own?: number;
  /** Fewer than a year for a market that is new. */
  days?: number;
}
/** 20 ETH at 2,000 each, whose worst day fell by 30%. */
const ETH: Trade = { coin: 'ETH', size: 20, mark: 2_000, worst: 0.3, most: 25 };
const BTC: Trade = { coin: 'BTC', size: 0.5, mark: 100_000, worst: 0.14, most: 40 };

/** One long BTC trade of 0.5 at 100,000 on 20,000 dollars, bought at 98,000. */
class Wire {
  readonly sent: { url: string; text: string }[] = [];
  stop: number | null = null;
  equity = 20_000;
  btc = true;
  more: readonly Trade[] = [];
  /** The exchange never answers for the history of these. */
  never: readonly string[] = [];
  refuses = false;
  silent = false;
  readonly weights: { at: number; weight: number }[] = [];
  /** The most that was asked in any one minute. */
  get most(): number {
    return Math.max(0, ...this.weights.map(({ at: from }) => this.weights.reduce((sum, { at, weight }) => (at >= from && at < from + 60_000 ? sum + weight : sum), 0))); // prettier-ignore
  }
  answer({ type, req, coin = req?.coin }: { type: string; coin?: string; req?: { coin: string } }): unknown {
    switch (type) {
      case 'userRole':
        return { role: 'user' };
      case 'userAbstraction':
        return 'default';
      case 'spotClearinghouseState':
        return { balances: [] };
      case 'borrowLendUserState':
        return { tokenToState: [] };
      case 'extraAgents':
      case 'perpsAtOpenInterestCap':
        return [];
      case 'metaAndAssetCtxs':
        return [
          { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40, marginTableId: 40 }, ...this.others.map(({ coin: name, most }) => ({ name, szDecimals: 4, maxLeverage: most, marginTableId: most }))], marginTables: [], collateralToken: 0 }, // prettier-ignore
          [this.price(), ...this.others.map((one) => this.price(one.coin))],
        ];
      case 'l2Book':
        return { coin, time: Date.now(), levels: [0.9999, 1.0001].map((at) => [{ px: String(Number((this.markOf(coin) * at).toFixed(6))), sz: '1000000' }]) }; // prettier-ignore
      case 'candleSnapshot':
        return this.days(
          this.markOf(coin),
          this.more.find((one) => one.coin === coin),
        );
      default:
        return null;
    }
  }
  /** ETH is listed also where nobody trades it. */
  private get others(): readonly Trade[] {
    return this.more.length === 0 ? [ETH] : this.more;
  }
  markOf = (coin = 'BTC'): number => this.others.find((one) => one.coin === coin)?.mark ?? 100_000;
  /** A year at one price, with one day that went far against the trade: 14% for BTC. */
  days(price: number, { size, worst, days = 365 }: Trade = BTC) {
    const [low, high] = size > 0 ? [1 - worst, 1.01] : [0.99, 1 + worst];
    const at = days - Math.ceil(days / 2);
    return Array.from({ length: days }, (_, i) => ({ t: NOW - (NOW % DAY) - (days - 1 - i) * DAY, o: String(price), h: (price * (i === at ? high : 1.01)).toFixed(8), l: (price * (i === at ? low : 0.99)).toFixed(8), c: String(price) })); // prettier-ignore
  }
  price = (coin = 'BTC') => ({ markPx: String(this.markOf(coin)), oraclePx: String(this.markOf(coin)), funding: '0.00001', prevDayPx: String(this.markOf(coin) * (coin === 'BTC' ? 0.99 : 0.995)) }); // prettier-ignore
  account(user: string) {
    const all: Trade[] = [...(this.btc ? [BTC] : []), ...this.more];
    const kept = ({ size, mark, most }: Trade) => (Math.abs(size) * mark) / 2 / most;
    const shared = all.filter(({ own }) => own === undefined).reduce((sum, one) => sum + kept(one), 0);
    const positions = all.map((one) => {
      const { coin, size, mark, most, own } = one;
      const value = Math.abs(size) * mark;
      // From the exchange's own page: where the money behind it is what all of it must keep.
      const [money, others] = own === undefined ? [this.equity, shared - kept(one)] : [own, 0];
      const forced = (size * mark - money + others) / (size - Math.abs(size) / 2 / most);
      const profit = coin === 'BTC' ? 1_000 : 0;
      return { coin, szi: String(size), leverage: { type: own === undefined ? 'cross' : 'isolated', value: Math.min(10, most) }, entryPx: String(mark - profit / size), positionValue: String(value), unrealizedPnl: String(profit), liquidationPx: forced > 0 ? forced.toFixed(6) : null, marginUsed: String(own ?? value / 10) }; // prettier-ignore
    });
    const summary = { accountValue: String(this.equity) };
    const state = {
      time: Date.now(),
      crossMarginSummary: summary,
      marginSummary: summary,
      assetPositions: positions.map((position) => ({ type: 'oneWay', position })),
    };
    return { user, clearinghouseStates: [['', state]] };
  }
  orders(user: string) {
    const stop = { coin: 'BTC', side: 'A', limitPx: String((this.stop ?? 0) * 0.9), sz: '0.0', oid: 7, timestamp: 1_000, isTrigger: true, triggerPx: String(this.stop), isPositionTpsl: true, reduceOnly: true, orderType: 'Stop Market' }; // prettier-ignore
    return { dex: 'ALL_DEXS', user, orders: this.stop === null ? [] : [stop] };
  }
}
let wire: Wire;

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    if (!wire.silent) setTimeout(() => this.onopen?.(), 5);
  }
  private say(channel: string, data: unknown): void {
    setTimeout(() => this.onmessage?.({ data: JSON.stringify({ channel, data }) }), 5);
  }
  send(text: string): void {
    wire.sent.push({ url: this.url, text });
    const { method, id, request, subscription } = JSON.parse(text) as Sent;
    if (request !== undefined) {
      wire.weights.push({ at: Date.now(), weight: PRICE[request.payload.type] ?? 20 });
      if (request.payload.type === 'candleSnapshot' && wire.never.includes(request.payload.req?.coin ?? '')) return;
      const response = wire.refuses ? { type: 'error', payload: '429 Too Many Requests' } : { type: 'info', payload: { data: wire.answer(request.payload) } }; // prettier-ignore
      return this.say('post', { id, response });
    }
    if (method !== 'subscribe' || subscription === undefined) return;
    this.say('subscriptionResponse', { method, subscription });
    const { type, user = '', coin } = subscription;
    if (type === 'allDexsClearinghouseState') this.say(type, wire.account(user));
    if (type === 'openOrders') this.say(type, wire.orders(user));
    if (type === 'twapStates') this.say(type, { user, states: [] });
    if (type === 'activeAssetCtx') this.say(type, { coin, ctx: wire.price(coin) });
  }
  close(): void {
    this.onclose?.();
  }
}

beforeEach(() => {
  disk.clear();
  wire = new Wire();
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function shown(byPerson = true) {
  let answer: Awaited<ReturnType<typeof ask>> | undefined;
  void ask(byPerson).then((one) => (answer = one));
  for (let ms = 0; ms < 40_000 && answer === undefined; ms += 50) await vi.advanceTimersByTimeAsync(50);
  if (answer === undefined) throw new Error('no answer at all');
  return answer;
}
const words = (one: Awaited<ReturnType<typeof ask>>) => (one.is === 'told' ? safeText(one.told).split('\n\n---')[0] : one);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('one look at a real account', () => {
  it('says what the app says, with the worst day of the past year', async () => {
    await keepAddress(ME);
    // 14% of 50,000.
    expect(words(await shown())).toMatch(/^# No\n\n\*\*Your BTC trade has no auto-sell; this year’s worst drop would cost \$7,000\. Want one\?\*\*\n\nOn your BTC long, set an auto-sell/); // prettier-ignore
    expect(wire.most).toBeLessThanOrEqual(220);

    // Set in the app: the next look sees it.
    await pass(60_000);
    wire.stop = 95_000;
    const now = await shown();
    expect(words(now)).toMatch(/^# If your auto-sell is hit, your account drops by about \$2,5\d\d from here\.\n\n.*\n\nYou have \$20,000\.00 there now\.$/); // prettier-ignore
  });

  // Catches: naming the bigger trade after a flat 10%, where the app names the one whose own worst day costs more, and an answer that
  // sounds final although it isn't.
  it('of two trades without a stop it says that one isn’t compared yet, and that goes away by itself', async () => {
    await keepAddress(ME);
    wire.more = [ETH];
    // The first minute has room for one history. 30% of 40,000.
    const first = words(await shown());
    expect(first).toMatch(
      /^# No\n\n\*\*Your ETH trade has no auto-sell; this year’s worst drop would cost \$12,000\. Want one\?\*\*\n\nOn your ETH long, set an auto-sell/,
    );
    expect(first).toMatch(/\n\nSo far: 1 of 2 trades compared\. The rest comes by itself in about a minute\.$/);
    expect(wire.most).toBeLessThanOrEqual(220);
    await pass(60_000);
    const final = words(await shown());
    expect(final).toMatch(/Your ETH trade has no auto-sell; this year’s worst drop would cost \$12,000/);
    expect(final).not.toContain('So far');
    await pass(60_000);
    wire.weights.length = 0;
    expect(words(await shown())).toBe(final);
    expect(wire.weights.some(({ weight }) => weight === 27)).toBe(false);
    expect(wrongWith(wire.sent, ME)).toEqual([]);
  });

  it('says it for five trades too, on the card as well, and never asks more for it', async () => {
    await keepAddress(ME);
    wire.equity = 60_000;
    wire.more = [
      ETH,
      { coin: 'SOL', size: 200, mark: 150, worst: 0.35, most: 20 },
      { coin: 'AVAX', size: -500, mark: 20, worst: 0.9, most: 10 },
      { coin: 'WIF', size: 9_000, mark: 1, worst: 0.6, most: 5 },
    ];
    const first = await shown();
    expect(words(first)).toMatch(/So far: 1 of 5 trades compared\. The rest comes by itself in about a minute\.$/);
    expect(first.is === 'told' && shortly(first.told)[1]).toMatch(/^So far: 1 of 5 trades compared\. Checked at /);
    expect(wire.most).toBeLessThanOrEqual(220);
    await pass(60_000);
    const final = words(await shown());
    // 35% of 30,000 is less than 30% of 40,000.
    expect(final).toMatch(/Your ETH trade has no auto-sell; this year’s worst drop would cost \$12,000/);
    expect(final).not.toContain('So far');
    await pass(60_000);
    expect(words(await shown())).toBe(final);
    wire.weights.splice(
      0,
      wire.weights.findIndex(({ at }) => at >= NOW + 60_000),
    );
    expect(wire.most).toBeLessThanOrEqual(200);
  });

  // Catches: a promise that the rest comes, where the exchange doesn't send it, and an answer that sounds final without it.
  it('keeps saying it while a history never comes, and holds the other one back for nothing', async () => {
    await keepAddress(ME);
    wire.more = [ETH];
    wire.never = ['ETH'];
    const some = /So far: \d of 2 trades compared\. Hyperliquid didn’t send the rest\. I ask again in about a minute\.$/;
    expect(words(await shown())).toMatch(some);
    for (let i = 0; i < 3; i++) {
      await pass(60_000);
      expect(words(await shown())).toMatch(some);
    }
    expect(words(await shown())).toContain('So far: 1 of 2');
    wire.never = [];
    await pass(60_000);
    expect(words(await shown())).toMatch(/Your ETH trade has no auto-sell; this year’s worst drop would cost \$12,000[^]*(?<!minute\.)$/);
  });

  // Catches: one missing trade that hides another. At its worst DOGE would cost most, and the app can't name it. ETH costs more than BTC.
  it('takes no answer for the final one while any single missing trade could still be named', async () => {
    await keepAddress(ME);
    wire.equity = 53_609;
    wire.btc = false;
    wire.more = [
      { ...BTC, size: 0.8398, worst: 0.1376 },
      { coin: 'DOGE', size: 157_920.5641, mark: 0.2, worst: 0.2876, most: 10 },
      { coin: 'HYPE', size: 124.0432, mark: 30, worst: 0.2944, most: 10 },
      { coin: 'ADA', size: -23_134.1228, mark: 0.8, worst: 0.2482, most: 10 },
      { coin: 'XRP', size: -737.7115, mark: 2, worst: 0.1542, most: 20 },
      { ...ETH, size: 20.1156, worst: 0.2978, own: 15_789.14 },
    ];
    const said: unknown[] = [];
    for (let i = 0; i < 4; i++) {
      said.push(words(await shown()));
      await pass(60_000);
    }
    expect(said.at(-1)).toMatch(/Your ETH trade has no auto-sell; this year’s worst drop would cost \$11,981/);
    expect(said.filter((one) => !String(one).includes('So far') && one !== said.at(-1))).toEqual([]);
  });

  it('asks no more for a history that can’t change the answer, and says nothing about it', async () => {
    await keepAddress(ME);
    // Whatever ETH did: with 1,000 set apart for it alone, it can't cost more than that, and BTC costs 7,000.
    wire.more = [{ ...ETH, size: 2, own: 1_000 }];
    const first = words(await shown());
    expect(first).toMatch(/Your BTC trade has no auto-sell; this year’s worst drop would cost \$7,000/);
    expect(first).not.toContain('So far');
    await pass(60_000);
    expect(words(await shown())).toBe(first);
    expect(wire.weights.filter(({ weight }) => weight === 27)).toHaveLength(1);
  });

  // Catches: an order, a signature, another host or somebody else's account, on the wire itself.
  it('sends nothing but its questions, to one host, about the one address', async () => {
    await keepAddress(ME);
    expect(await shown()).toMatchObject({ is: 'told' });
    expect(wire.sent.length).toBeGreaterThan(10);
    expect(wrongWith(wire.sent, ME)).toEqual([]);
    const { url } = wire.sent[0]!;
    const ask1 = { method: 'post', id: 1, request: { type: 'info', payload: { type: 'userRole', user: ME } } };
    const plant = (to: string, message: object) => wrongWith([{ url: to, text: JSON.stringify(message) }], ME);
    expect(plant(url, ask1)).toEqual([]);
    expect(plant('wss://example.com/ws', ask1)).toEqual(['goes to wss://example.com/ws']);
    expect(plant(url, { ...ask1, request: { type: 'action', payload: { type: 'order' } } })).toContain('does more than read');
    expect(plant(url, { ...ask1, signature: {} })).toEqual(['does more than read', 'is signed']);
    expect(plant(url, { ...ask1, request: { type: 'info', payload: { type: 'userRole', user: OTHER } } })).toEqual(['names somebody else']);
    expect(plant(url, { method: 'subscribe', subscription: { type: 'openOrders', user: OTHER } })).toEqual(['names somebody else']);
  });

  it('costs little the next time, and never more than 200 in a minute after the first look', async () => {
    await keepAddress(ME);
    await shown();
    await pass(60_000);
    wire.weights.length = 0;
    await shown();
    expect(wire.most).toBe(22);
    await pass(300_000);
    wire.weights.length = 0;
    for (let i = 0; i < 20; i++) await shown();
    expect(wire.most).toBeGreaterThan(150);
    expect(wire.most).toBeLessThanOrEqual(200);
  });

  it('two that look at the same moment ask the common part once', async () => {
    await keepAddress(ME);
    await shown();
    await pass(400_000);
    wire.weights.length = 0;
    const both = [ask(true), ask(false)];
    await pass(20_000);
    expect((await Promise.all(both)).map(({ is }) => is)).toEqual(['told', 'told']);
    expect(wire.weights.filter(({ weight }) => weight === 20).length).toBe(5 + 2);
    expect(wire.most).toBeLessThanOrEqual(200);
  });

  it('a second address right after the first waits for the next minute, and is then read', async () => {
    await keepAddress(ME);
    await shown();
    await keepAddress(OTHER);
    wire.sent.length = 0;
    const second = await shown();
    if (second.is !== 'wait') throw new Error(second.is);
    expect(wire.most).toBeLessThanOrEqual(220);
    await pass(second.until - Date.now());
    expect(words(await shown())).toMatch(/^# No/);
    expect(wire.most).toBeLessThanOrEqual(220);
    expect(wrongWith(wire.sent, OTHER)).toEqual([]);
  });

  it('asks nothing more once the exchange is too busy, until a person does', async () => {
    await keepAddress(ME);
    wire.refuses = true;
    expect(await shown()).toMatchObject({ is: 'no answer', words: expect.stringContaining('too busy') });
    const asked = wire.sent.length;
    await pass(600_000);
    expect(await shown(false)).toMatchObject({ is: 'no answer', words: expect.stringContaining('too busy') });
    expect(wire.sent).toHaveLength(asked);
    wire.refuses = false;
    expect(await shown()).toMatchObject({ is: 'told' });
    await pass(60_000);
    expect(await shown(false)).toMatchObject({ is: 'told' });
  });

  it('can’t tell when nobody answers, and never shows the answer from before', async () => {
    await keepAddress(ME);
    expect(await shown()).toMatchObject({ is: 'told' });
    await pass(60_000);
    wire.silent = true;
    expect(await shown()).toMatchObject({ is: 'no answer', words: expect.stringContaining('didn’t answer') });
  });

  it('remembers no amount, no price and no trade', async () => {
    await keepAddress(ME);
    await shown();
    const kept = Object.keys(JSON.parse(disk.get('notes')!).answers).map((question) => JSON.parse(question).of);
    expect(kept.sort()).toEqual(['book', 'fullMarkets', 'loans', 'marginMode', 'role', 'subAccounts', 'tradingKeys']);
    await keepAddress(OTHER);
    expect([...disk.values()].join()).not.toContain(ME);
  });
});
