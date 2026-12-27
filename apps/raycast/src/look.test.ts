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
const { safeText } = await import('./words');

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 26, 9, 30);
const ME = `0x${'ab'.repeat(20)}`;
const OTHER = `0x${'cd'.repeat(20)}`;

interface Sent {
  method: string;
  id?: number;
  request?: { type: string; payload: { type: string; user?: string; coin?: string } };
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

/** One long BTC trade of 0.5 at 100,000 on 20,000 dollars, bought at 98,000. */
class Wire {
  readonly sent: { url: string; text: string }[] = [];
  stop: number | null = null;
  /** A second one: 20 ETH at 2,000 each, whose worst day fell by 30%. */
  two = false;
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
          { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40, marginTableId: 40 }, { name: 'ETH', szDecimals: 4, maxLeverage: 25, marginTableId: 25 }], marginTables: [], collateralToken: 0 }, // prettier-ignore
          [this.price(), this.price('ETH')],
        ];
      case 'l2Book':
        return coin === 'ETH'
          ? { coin, time: Date.now(), levels: [[{ px: '1999', sz: '9000' }], [{ px: '2001', sz: '9000' }]] }
          : { coin: 'BTC', time: Date.now(), levels: [[{ px: '99990', sz: '900' }], [{ px: '100010', sz: '900' }]] };
      case 'candleSnapshot':
        if (coin === 'ETH') return this.days(2_000, 1_400);
        return this.days(100_000, 86_000);
      default:
        return null;
    }
  }
  /** A year at one price, with one day that fell to `low`. */
  days = (price: number, low: number) => Array.from({ length: 365 }, (_, i) => ({ t: NOW - (NOW % DAY) - (364 - i) * DAY, o: String(price), h: String(price * 1.01), l: String(i === 200 ? low : price * 0.99), c: String(price) })); // prettier-ignore
  price = (coin = 'BTC') => coin === 'ETH' ? { markPx: '2000', oraclePx: '2000', funding: '0.00001', prevDayPx: '1990' } : { markPx: '100000', oraclePx: '100000', funding: '0.00001', prevDayPx: '99000' }; // prettier-ignore
  account(user: string) {
    const position = { coin: 'BTC', szi: '0.5', leverage: { type: 'cross', value: 10 }, entryPx: '98000', positionValue: '50000', unrealizedPnl: '1000', liquidationPx: this.two ? '62379.7' : '61000', marginUsed: '5000' }; // prettier-ignore
    const eth = { ...position, coin: 'ETH', szi: '20', entryPx: '2000', positionValue: '40000', unrealizedPnl: '0', liquidationPx: '1052.3', marginUsed: '4000' }; // prettier-ignore
    const state = { time: Date.now(), crossMarginSummary: { accountValue: '20000' }, marginSummary: { accountValue: '20000' }, assetPositions: [{ type: 'oneWay', position }, ...(this.two ? [{ type: 'oneWay', position: eth }] : [])] }; // prettier-ignore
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

  // Catches: naming the bigger trade after a flat 10%, where the app names the one whose own worst day costs more.
  it('of two trades without a stop it names the one the app names, once both histories are here', async () => {
    await keepAddress(ME);
    wire.two = true;
    // 10% of each: BTC 5,000 and ETH 4,000. The first minute has room for one history.
    expect(words(await shown())).toMatch(
      /^# No\n\n\*\*Your BTC trade has no auto-sell; this year’s worst drop would cost \$7,000\. Want one\?\*\*/,
    );
    expect(wire.most).toBeLessThanOrEqual(220);
    await pass(60_000);
    // 30% of 40,000.
    expect(words(await shown())).toMatch(
      /^# No\n\n\*\*Your ETH trade has no auto-sell; this year’s worst drop would cost \$12,000\. Want one\?\*\*\n\nOn your ETH long, set an auto-sell/,
    );
    await pass(60_000);
    wire.weights.length = 0;
    expect(words(await shown())).toMatch(/Your ETH trade has no auto-sell/);
    expect(wire.weights.some(({ weight }) => weight === 27)).toBe(false);
    expect(wrongWith(wire.sent, ME)).toEqual([]);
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
