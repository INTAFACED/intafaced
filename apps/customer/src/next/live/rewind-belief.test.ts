// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account, Hold, Known, Live, Order, Plug, Position, Quote, Who } from '../plug';
import type { CopyNow, CopyPart } from '../plug/copy';
import { attachRewindBelief, type RewindBeliefReader } from './rewind-belief';

const HOOK_SYMBOL = Symbol.for('intafaced.beta.rewind.belief');

function liveOf<T>(known: Known<T>, onWatch?: () => void): Live<T> {
  return {
    read: () => known,
    watch: () => {
      onWatch?.();
      return () => undefined;
    },
  };
}

function mountTestMarker(): HTMLDivElement {
  const el = document.createElement('div');
  el.id = 'local-test-stack-banner';
  el.hidden = true;
  el.setAttribute('data-money-mode', 'test');
  document.body.appendChild(el);
  return el;
}

function setHook(value: unknown): void {
  Reflect.set(globalThis, HOOK_SYMBOL, value);
}

function clearHook(): void {
  Reflect.deleteProperty(globalThis, HOOK_SYMBOL);
}

function captureReader(plug: Plug): RewindBeliefReader {
  const captured: RewindBeliefReader[] = [];
  setHook((fn: RewindBeliefReader) => {
    captured.push(fn);
  });
  attachRewindBelief(plug);
  expect(captured).toHaveLength(1);
  return captured[0]!;
}

function makePosition(overrides: Partial<Position> = {}): Position {
  return {
    market: 'BTC-PERP',
    side: 'long',
    size: '0.25',
    entry: '90000.5',
    mark: '91250.25',
    value: '22812.5625',
    profit: '312.4375',
    share: '0.137',
    margin: '2281.25',
    leverage: '10',
    marginMode: 'cross',
    liquidation: '81000',
    room: '0.112',
    stop: null,
    target: null,
    guardsRead: 'known',
    paid: null,
    openedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function makeOrder(id: string, market = 'BTC-PERP'): Order {
  return {
    id,
    market,
    side: 'buy',
    kind: 'limit',
    size: '0.1',
    filled: '0',
    price: '88000',
    trigger: null,
    closesOnly: false,
    at: 1_700_000_000_000,
  };
}

function makeQuote(overrides: Partial<Quote> = {}): Quote {
  return {
    mark: '91250.25',
    last: '91251',
    index: '91249',
    bid: '91249.5',
    ask: '91250.5',
    change24h: '0.021',
    high24h: '92000',
    low24h: '89000',
    volume24h: '12000000',
    openInterest: '5000000',
    funding: null,
    ...overrides,
  };
}

interface FakePlugOptions {
  mode?: Plug['mode'];
  who?: Known<Who>;
  account?: Known<Account>;
  positions?: Known<readonly Position[]>;
  orders?: Known<readonly Order[]>;
  holds?: Known<readonly Hold[]>;
  copyNow?: Known<CopyNow>;
  quotes?: Record<string, Known<Quote>>;
  onWatch?: () => void;
  forbiddenAccess?: string[];
}

function makePlug(opts: FakePlugOptions = {}): Plug {
  const forbidden = opts.forbiddenAccess ?? [];
  const defaultAccount: Account = {
    equity: '12345.67',
    free: '9876.54',
    withdrawable: '8765.43',
    marginUsed: '2469.13',
    openProfit: '312.4375',
  };
  const quotes = opts.quotes ?? { 'BTC-PERP': { is: 'known', value: makeQuote(), at: 1 } };
  const partialCopy: Partial<CopyPart> | undefined = opts.copyNow === undefined ? undefined : { now: liveOf(opts.copyNow, opts.onWatch) };
  const copyPart: CopyPart | undefined = partialCopy === undefined ? undefined : (partialCopy as CopyPart);

  const plug: Partial<Plug> = {
    mode: opts.mode ?? 'practice',
    who: liveOf<Who>(opts.who ?? { is: 'known', value: { as: 'person', name: 'alice_secret_handle', blocked: null }, at: 1 }, opts.onWatch),
    account: liveOf<Account>(opts.account ?? { is: 'known', value: defaultAccount, at: 1 }, opts.onWatch),
    positions: liveOf<readonly Position[]>(opts.positions ?? { is: 'known', value: [makePosition()], at: 1 }, opts.onWatch),
    orders: liveOf<readonly Order[]>(opts.orders ?? { is: 'known', value: [makeOrder('ord-1'), makeOrder('ord-2')], at: 1 }, opts.onWatch),
    holds: liveOf<readonly Hold[]>(
      opts.holds ?? { is: 'known', value: [{ market: 'BTC-PERP', since: 1, words: 'sensitive hold text' }], at: 1 },
      opts.onWatch,
    ),
    ...(copyPart ? { copy: copyPart } : {}),
    quote: (market: string) => liveOf<Quote>(quotes[market] ?? { is: 'unknown', why: 'missing' }, opts.onWatch),
  };

  for (const field of ['person', 'told', 'became', 'money', 'looking', 'shared', 'daily', 'rest', 'kept'] as const) {
    Object.defineProperty(plug, field, {
      enumerable: true,
      get() {
        forbidden.push(field);
        throw new Error(`Forbidden plug.${field} access`);
      },
    });
  }

  return plug as Plug;
}

afterEach(() => {
  vi.unstubAllEnvs();
  clearHook();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-phone');
  history.replaceState(null, '', '/home');
});

describe('attachRewindBelief', () => {
  // Catches: belief probe attaching outside test-money beta pages or leaking into real-money builds; types and lint cannot verify build/runtime gate enforcement.
  it('is a no-op when marker, hook symbol, or non-real build gate is absent', () => {
    const register = vi.fn();
    const watchSpy = vi.fn();
    const plug = makePlug({ onWatch: watchSpy });

    // Marker absent, hook present
    setHook(register);
    attachRewindBelief(plug);
    expect(register).not.toHaveBeenCalled();

    // Marker present, hook absent or non-function
    mountTestMarker();
    clearHook();
    attachRewindBelief(plug);
    setHook('not-a-function');
    attachRewindBelief(plug);

    // Real-money build gate blocks even when marker and hook are present
    setHook(register);
    vi.stubEnv('VITE_MONEY', 'real');
    attachRewindBelief(plug);
    expect(register).not.toHaveBeenCalled();
    expect(watchSpy).not.toHaveBeenCalled();
  });

  // Catches: mismatched Plug field mappings, float corruption, unread-as-zero dishonesty, or unbounded position/order lists in REWIND belief snapshots.
  it('attaches when marker and hook are present and returns the exact allowlisted snapshot', () => {
    mountTestMarker();
    history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');

    const watchSpy = vi.fn();
    const manyPositions = Array.from({ length: 25 }, (_, i) =>
      makePosition({
        market: i === 0 ? 'BTC-PERP' : `MKT${i}-PERP`,
        size: `0.${i + 1}`,
        profit: `${i}.25`,
      }),
    );
    const manyOrders = Array.from({ length: 24 }, (_, i) => makeOrder(`order-${i + 1}`));
    const plug = makePlug({
      mode: 'test',
      positions: { is: 'known', value: manyPositions, at: 1 },
      orders: { is: 'known', value: manyOrders, at: 1 },
      copyNow: { is: 'known', value: { at: 'reading', ahead: 2, made: null }, at: 1 },
      quotes: {
        'ETH-PERP': { is: 'known', value: makeQuote({ mark: '3200.125', bid: '3200.00', ask: '3200.25' }), at: 1 },
      },
      onWatch: watchSpy,
    });

    const reader = captureReader(plug);
    expect(watchSpy).not.toHaveBeenCalled();

    const snap = reader();
    expect(snap).toEqual({
      route: '/trade/futures',
      product: 'desk',
      mode: 'test',
      signedIn: true,
      account: {
        equity: '12345.67',
        cash: '8765.43',
        free: '9876.54',
      },
      positions: manyPositions.slice(0, 20).map((p) => ({
        symbol: p.market,
        side: p.side,
        size: p.size,
        entry: p.entry,
        mark: p.mark,
        unrealisedPnl: p.profit,
      })),
      ordersCount: 24,
      openOrderIds: manyOrders.slice(0, 20).map((o) => o.id),
      holdsCount: 1,
      copyAt: 'reading',
      market: 'ETH-PERP',
      quote: {
        symbol: 'ETH-PERP',
        mark: '3200.125',
        bid: '3200.00',
        ask: '3200.25',
      },
    });
    expect(watchSpy).not.toHaveBeenCalled();

    // Phone attribute overrides route product detection, and unread fields report null (never "0")
    document.documentElement.setAttribute('data-phone', '');
    history.replaceState(null, '', '/home');
    const unreadPlug = makePlug({
      who: { is: 'known', value: { as: 'visitor', name: null, blocked: 'Sign in' }, at: 1 },
      account: {
        is: 'known',
        value: {
          equity: '0',
          free: '500.00',
          withdrawable: '0',
          marginUsed: '0',
          openProfit: '0',
          unread: ['equity', 'withdrawable'],
        },
        at: 1,
      },
      positions: { is: 'known', value: [makePosition({ market: 'SOL-PERP' })], at: 1 },
      quotes: { 'SOL-PERP': { is: 'known', value: makeQuote({ mark: '185.5', bid: null, ask: null }), at: 1 } },
    });
    const reader2 = captureReader(unreadPlug);
    const snap2 = reader2();
    expect(snap2).toMatchObject({
      route: '/home',
      product: 'phone',
      signedIn: false,
      account: { equity: null, cash: null, free: '500.00' },
      copyAt: 'none',
      market: 'SOL-PERP',
      quote: { symbol: 'SOL-PERP', mark: '185.5', bid: null, ask: null },
    });
  });

  // Catches: privacy regression reading plug.person, user handles, DOM text, query tokens, or hash fragments into REWIND snapshots.
  it('never touches plug.person or other private getters and strips query tokens and hash fragments', () => {
    mountTestMarker();
    const secretNode = document.createElement('p');
    secretNode.textContent = 'user@example.com 0xdeadbeef00000000000000000000000000001234 seed phrase';
    document.body.appendChild(secretNode);

    history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&token=tok_secret_999&invite=inv_888#access_token=hash_secret_777');

    const forbiddenAccess: string[] = [];
    const whoValue: Partial<Who> = { as: 'person', blocked: null };
    Object.defineProperty(whoValue, 'name', {
      enumerable: true,
      get() {
        forbiddenAccess.push('who.name');
        throw new Error('Forbidden who.name handle access');
      },
    });

    const plug = makePlug({
      who: { is: 'known', value: whoValue as Who, at: 1 },
      forbiddenAccess,
    });

    const reader = captureReader(plug);
    const snap = reader();
    expect(snap).not.toBeNull();
    expect(forbiddenAccess).toEqual([]);
    expect(snap!.route).toBe('/trade/futures');
    expect(snap!.market).toBe('BTC-PERP');

    const serialised = JSON.stringify(snap);
    expect(serialised).not.toContain('tok_secret_999');
    expect(serialised).not.toContain('inv_888');
    expect(serialised).not.toContain('hash_secret_777');
    expect(serialised).not.toContain('user@example.com');
    expect(serialised).not.toContain('0xdeadbeef');
    expect(serialised).not.toContain('seed phrase');
    expect(serialised).not.toContain('sensitive hold text');

    // Invalid ?symbol= query value is rejected and falls back to first position symbol
    history.replaceState(null, '', '/trade/futures?symbol=secret/token!invalid_12345678901234567890');
    const snapFallback = reader();
    expect(snapFallback!.market).toBe('BTC-PERP');
    expect(JSON.stringify(snapFallback)).not.toContain('secret/token');
  });
});
