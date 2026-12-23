// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueIntent, VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { savePreferences } from '../../../../shared/preferences';
import { FlattenHold, type FlattenHoldHandle } from './VenueFlatten';
import { closeWorstPrice } from './VenueFuturesDesk';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const venueReads = {
  positions: [] as unknown[],
  orders: [] as unknown[],
  byClientId: null as unknown,
  protections: [] as unknown[],
  silent: false,
  asOf: '2026-11-28T05:00:00.000Z',
};
const unread = { ok: false, reason: 'unreachable', message: 'TEST venue silent' } as const;
const venueApiProps = {
  positions: () => Promise.resolve(venueReads.silent ? unread : { ok: true, data: { asOf: venueReads.asOf, value: venueReads.positions } }),
  openOrders: () => Promise.resolve({ ok: true, data: { asOf: venueReads.asOf, value: venueReads.orders } }),
  orderByClientId: () => Promise.resolve({ ok: true, data: { asOf: venueReads.asOf, value: venueReads.byClientId } }),
  protections: () => Promise.resolve({ ok: true, data: { protections: venueReads.protections } }),
  preview: () =>
    Promise.resolve({
      ok: true,
      data: {
        venueId: 'v',
        asOf: venueReads.asOf,
        value: {
          venueFee: { known: true, value: { amount: '1.35', asset: 'USDC' } },
          builderFee: { known: true, value: { amount: '0.3', asset: 'USDC' } },
        },
      },
    }),
};

const market = (symbol: string) =>
  ({
    symbol,
    baseAsset: symbol.split('-')[0],
    quoteAsset: 'USDC',
    orderTypes: ['market', 'limit'],
    tickSize: '0.1',
    lotSize: '0.001',
  }) as VenueMarket;
const position = (symbol: string, side: 'long' | 'short', size: string) =>
  ({ symbol, side, size, entryPrice: '59000', markPrice: '60000', unrealisedPnl: '10' }) as VenuePosition;
const order = (symbol: string, id: string) =>
  ({ symbol, venueClientOrderId: id, side: 'buy', price: '50000', amount: '0.1', remaining: '0.1', status: 'open' }) as VenueOrder;
let turn = 0;
let owner = '';
const symbolOf = (intent: VenueIntent) => ('symbol' in intent ? intent.symbol : null);
const keyOf = (intent: VenueIntent) => (intent.kind === 'place_order' ? intent.clientOrderKey : null);
const filled: ActionResult = {
  kind: 'outcome',
  reused: false,
  clientOrderId: '0xc',
  nonce: '1',
  outcome: { definite: true, accepted: true, venueRef: null, order: { status: 'filled' }, asOf: new Date() } as never,
};
const cancelled: ActionResult = {
  ...filled,
  outcome: {
    definite: true,
    accepted: true,
    venueRef: null,
    order: null,
    legs: [{ definite: true, accepted: true }],
    asOf: new Date(),
  } as never,
};
const refused = (detail: string): ActionResult => ({
  kind: 'outcome',
  reused: false,
  clientOrderId: '0xc',
  nonce: '1',
  outcome: { definite: true, accepted: false, refusal: { venueId: 'v', code: 'venue_rejected', detail }, asOf: new Date() } as never,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  turn += 1;
  owner = `0x${String(turn).padStart(40, '1')}`;
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  venueReads.positions = [];
  venueReads.orders = [];
  venueReads.byClientId = null;
  venueReads.protections = [];
  venueReads.silent = false;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const keyNamed = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === name);
const button = () => (keyNamed('Flatten everything') ?? keyNamed('Flattening…'))!;
const press = (type: string) => act(() => void button().dispatchEvent(new PointerEvent(type, { bubbles: true })));
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const hold = async () => {
  press('pointerdown');
  await pass(650);
  press('pointerup');
  await pass(10);
};
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-flatten-review"]');
const confirm = async () => {
  await pass(700);
  await act(async () => {
    keyNamed('Confirm flatten')!.click();
    await vi.advanceTimersByTimeAsync(10);
  });
};
const flatten = async () => {
  await hold();
  await confirm();
};
const retry = async (symbol: string) => {
  await act(async () => {
    keyNamed(`Retry ${symbol}`)!.click();
    await vi.advanceTimersByTimeAsync(10);
  });
};
const verdict = () => host.querySelector('[data-testid="venue-flatten-verdict"]');
const lines = () => [...host.querySelectorAll('[data-testid="venue-flatten-legs"] li')];

function render(
  run: RunAction,
  positions: VenuePosition[] | null,
  orders: VenueOrder[] = [],
  onSettled = vi.fn(),
  cancelsPerAction: number | null = 20,
  handle?: React.Ref<FlattenHoldHandle>,
  heldKey: (venueClientOrderId: string) => string | undefined = () => undefined,
) {
  venueReads.positions = positions ?? [];
  venueReads.orders = orders;
  act(() =>
    root.render(
      <TestVenueProvider api={venueApiProps}>
        <FlattenHold
          positions={positions}
          orders={orders}
          markets={[market('BTC-PERP'), market('ETH-PERP'), market('SOL-PERP')]}
          owner={owner}
          run={run}
          closeSlippageBps={1000}
          closeWorst={closeWorstPrice}
          cancelsPerAction={cancelsPerAction}
          heldKey={heldKey}
          venueName="TEST venue"
          onSettled={onSettled}
          handle={handle}
        />
      </TestVenueProvider>,
    ),
  );
}

describe('the F key over one market’s panel flattens that market alone', () => {
  it('cancels and closes ETH only, leaves BTC as it is, and reads all clear on ETH while BTC stays open', async () => {
    const run = vi.fn<RunAction>(async (intent) => {
      if (intent.kind === 'cancel_orders') {
        venueReads.orders = (venueReads.orders as VenueOrder[]).filter((o) => o.symbol !== 'ETH-PERP');
        return cancelled;
      }
      venueReads.positions = (venueReads.positions as VenuePosition[]).filter((p) => p.symbol !== symbolOf(intent));
      return filled;
    });
    const handle = createRef<FlattenHoldHandle>();
    render(
      run,
      [position('BTC-PERP', 'long', '0.5'), position('ETH-PERP', 'short', '2')],
      [order('BTC-PERP', '0xa1'), order('ETH-PERP', '0xe1')],
      vi.fn(),
      20,
      handle,
    );
    act(() => handle.current!.start('ETH-PERP'));
    await pass(650);
    act(() => handle.current!.stop());
    await pass(10);
    expect(review()?.textContent).toContain('ETH-PERP');
    expect(review()?.textContent).not.toContain('BTC-PERP');
    expect(run).not.toHaveBeenCalled();
    await confirm();
    expect(run.mock.calls.map((c) => c[0])).toEqual([
      { kind: 'cancel_orders', orders: [{ symbol: 'ETH-PERP', venueClientOrderId: '0xe1' }] },
      expect.objectContaining({ kind: 'place_order', symbol: 'ETH-PERP', side: 'buy', amount: '2', reduceOnly: true }),
    ]);
    expect(lines().map((l) => `${l.getAttribute('data-leg')} ${l.getAttribute('data-symbol')} ${l.getAttribute('data-state')}`)).toEqual([
      'cancel ETH-PERP done',
      'close ETH-PERP done',
    ]);
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
    expect(verdict()?.textContent).toContain('All clear on ETH-PERP: TEST venue reads no open position and no open order on it');
  });

  // Catches: a missing market opening a review for every position. Types cannot check a missing runtime argument, and the other holds all pass a symbol.
  it('an omitted market on the shortcut cannot open an account-wide review', async () => {
    const run = vi.fn<RunAction>();
    const handle = createRef<FlattenHoldHandle>();
    render(run, [position('BTC-PERP', 'long', '0.5'), position('ETH-PERP', 'short', '2')], [], vi.fn(), 20, handle);
    act(() => Reflect.apply(handle.current!.start, handle.current, []));
    await pass(700);
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('a market with no position and no order starts no hold', async () => {
    const run = vi.fn<RunAction>();
    const handle = createRef<FlattenHoldHandle>();
    render(run, [position('BTC-PERP', 'long', '0.5')], [], vi.fn(), 20, handle);
    act(() => handle.current!.start('ETH-PERP'));
    expect(button().hasAttribute('data-holding')).toBe(false);
    await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
    expect(run).not.toHaveBeenCalled();
  });
});

describe('Flatten everything (J-derivatives-33)', () => {
  it('#1 sends nothing when let go before 0.65 s, and fills only while held', async () => {
    const run = vi.fn<RunAction>();
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    press('pointerdown');
    expect(button().getAttribute('data-holding')).not.toBeNull();
    await act(async () => void vi.advanceTimersByTime(600));
    press('pointerup');
    expect(button().getAttribute('data-holding')).toBeNull();
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a held press dropped in silence because the desk moved the key from under it (#16908); no type or lint sees a layout move.
  it('a hold still opens the review when the key moves away and the pointer does not', async () => {
    render(vi.fn<RunAction>(), [position('BTC-PERP', 'long', '0.5')]);
    press('pointerdown');
    await pass(300);
    press('pointerout');
    await pass(400);
    expect(review()?.textContent).toContain('BTC-PERP');
  });

  // Catches: a press made before the positions are read being dropped in silence while it is still held (#16908); the other holds all start read.
  it('a press before the positions are read opens the review once they are, and only if it is still held', async () => {
    const run = vi.fn<RunAction>();
    const held = [position('BTC-PERP', 'long', '0.5')];
    render(run, null);
    press('pointerdown');
    press('pointerup');
    render(run, held);
    await pass(700);
    expect(review()).toBeNull();
    render(run, null);
    press('pointerdown');
    await pass(700);
    expect(review()).toBeNull();
    render(run, held);
    await pass(700);
    expect(review()?.textContent).toContain('BTC-PERP');
    expect(run).not.toHaveBeenCalled();
  });

  it('#2 #3 cancels every order, then closes every position reduce-only within 10% of the mark; all clear only from the venue read', async () => {
    const onSettled = vi.fn();
    const run = vi.fn<RunAction>(async (intent) => {
      if (intent.kind === 'cancel_orders') {
        venueReads.orders = [];
        return cancelled;
      }
      venueReads.positions = (venueReads.positions as VenuePosition[]).filter((p) => p.symbol !== symbolOf(intent));
      return filled;
    });
    render(run, [position('BTC-PERP', 'long', '0.5'), position('ETH-PERP', 'short', '2')], [order('BTC-PERP', '0xa1')], onSettled);
    await hold();
    expect(review()?.textContent).toContain('BTC-PERP');
    expect(review()?.textContent).toContain('ETH-PERP');
    expect(run).not.toHaveBeenCalled();
    await confirm();
    expect(run).toHaveBeenCalledTimes(3);
    const [cancel, btc, eth] = run.mock.calls.map((c) => c[0] as Record<string, unknown>) as [
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(cancel).toMatchObject({ kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP', venueClientOrderId: '0xa1' }] });
    expect(btc).toMatchObject({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'market',
      amount: '0.5',
      price: '54000',
      reduceOnly: true,
      timeInForce: 'IOC',
    });
    expect(eth).toMatchObject({ symbol: 'ETH-PERP', side: 'buy', amount: '2', price: '66000', reduceOnly: true });
    expect(btc.clientOrderKey).toMatch(/^close:/);
    expect(btc.clientOrderKey).not.toBe(eth.clientOrderKey);
    expect(lines().map((l) => l.getAttribute('data-state'))).toEqual(['done', 'done', 'done']);
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
    expect(verdict()?.querySelector('time')?.getAttribute('dateTime')).toBe(venueReads.asOf);
    expect(onSettled).toHaveBeenCalled();
  });

  it("All clear says the time it was read in the trader's own zone, not as a UTC code (#13366)", async () => {
    savePreferences({ timeZone: 'UTC+8' });
    try {
      render(
        vi.fn<RunAction>(async () => ((venueReads.positions = []), filled)),
        [position('BTC-PERP', 'long', '0.5')],
      );
      await flatten();
      expect(verdict()?.querySelector('time')?.textContent).toMatch(/^28 Nov( 2026)?, 13:00 UTC\+8$/);
    } finally {
      savePreferences({ timeZone: 'device' });
    }
  });

  it('#3 every leg answered but the venue still lists a position: not all clear, never all clear', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue(filled);
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    expect(lines()[0]?.getAttribute('data-state')).toBe('done');
    expect(verdict()?.getAttribute('data-verdict')).toBe('not_clear');
    expect(verdict()?.textContent).toContain('BTC-PERP');
  });

  it('#4 #5 a refused close names the market and the venue reason; Retry sends only it, under the same client order key', async () => {
    const run = vi.fn<RunAction>(async (intent, opts) => {
      if (symbolOf(intent) === 'ETH-PERP' && !opts?.retryRefused) return refused('TEST close refused (TEST switch)');
      venueReads.positions = (venueReads.positions as VenuePosition[]).filter((p) => p.symbol !== symbolOf(intent));
      return filled;
    });
    render(run, [position('BTC-PERP', 'long', '0.5'), position('ETH-PERP', 'short', '2'), position('SOL-PERP', 'long', '3')]);
    await flatten();
    expect(lines().map((l) => [l.getAttribute('data-symbol'), l.getAttribute('data-state')])).toEqual([
      ['BTC-PERP', 'done'],
      ['ETH-PERP', 'failed'],
      ['SOL-PERP', 'done'],
    ]);
    expect(verdict()?.getAttribute('data-verdict')).toBe('not_clear');
    expect(verdict()?.textContent).toContain('ETH-PERP (TEST close refused (TEST switch))');
    const firstKey = keyOf(run.mock.calls[1]![0]);
    expect([...host.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Retry'))).toHaveLength(1);
    await retry('ETH-PERP');
    expect(review()?.textContent).toContain('ETH-PERP');
    expect(review()?.textContent).not.toContain('SOL-PERP');
    expect(run).toHaveBeenCalledTimes(3);
    await confirm();
    expect(run).toHaveBeenCalledTimes(4);
    expect(run.mock.calls[3]![0]).toMatchObject({ symbol: 'ETH-PERP', clientOrderKey: firstKey, reduceOnly: true });
    expect(run.mock.calls[3]![1]).toEqual({ whole: true, retryRefused: true, onSigned: expect.any(Function) });
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
  });

  it('#6 a hold while a flatten runs starts nothing: each leg is sent once', async () => {
    let answer: (r: ActionResult) => void = () => undefined;
    const run = vi.fn<RunAction>(() => new Promise<ActionResult>((r) => (answer = r)));
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    await hold();
    expect(review()).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    venueReads.positions = [];
    await act(async () => {
      answer(filled);
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
  });

  it('#2 a leg the wallet has not signed yet is not marked sent: it waits for the wallet, then reads sent (#12325)', async () => {
    let signed: () => void = () => undefined;
    let answer: (r: ActionResult) => void = () => undefined;
    const run = vi.fn<RunAction>(async (_intent, opts) => {
      await new Promise<void>((r) => (signed = r));
      opts?.onSigned?.();
      return new Promise<ActionResult>((r) => (answer = r));
    });
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    expect(lines()[0]?.getAttribute('data-state')).toBe('signing');
    expect(lines()[0]?.textContent).toContain('waiting for your wallet to sign');
    await act(async () => {
      signed();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(lines()[0]?.getAttribute('data-state')).toBe('sent');
    venueReads.positions = [];
    await act(async () => {
      answer(filled);
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(lines()[0]?.getAttribute('data-state')).toBe('done');
  });

  it('an answer not known is read back from the venue; the next hold reads the same close, never a new one', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue({ kind: 'unknown', clientOrderId: '0xc', nonce: null });
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    expect(lines()[0]?.getAttribute('data-state')).toBe('unknown');
    await flatten();
    expect(run).toHaveBeenCalledTimes(2);
    expect(keyOf(run.mock.calls[0]![0])).toBe(keyOf(run.mock.calls[1]![0]));
  });

  it('#2 #3 cancels the exits attached to an entry by the key our door placed them under, on a venue with no batch cancel (#12195)', async () => {
    const exit = (kind: string, id: string) => ({
      id: `p-${id}`,
      kind,
      restsOn: 'venue',
      symbol: 'ETH-PERP',
      status: 'armed',
      venueClientOrderId: id,
      clientOrderId: `c${id.slice(2)}`,
      actionKey: `protection:${owner}:${kind}:c${id.slice(2)}`,
    });
    venueReads.protections = [exit('stop_loss', '0xe1'), exit('take_profit', '0xe2')];
    const run = vi.fn<RunAction>(async (intent) => {
      if (intent.kind === 'cancel_order') {
        venueReads.orders = (venueReads.orders as VenueOrder[]).filter(
          (o) => !intent.clientOrderKey.endsWith(o.venueClientOrderId!.slice(2)),
        );
        return cancelled;
      }
      venueReads.positions = [];
      return filled;
    });
    render(run, [position('ETH-PERP', 'long', '1')], [order('ETH-PERP', '0xe1'), order('ETH-PERP', '0xe2')], vi.fn(), null);
    await flatten();
    expect(run.mock.calls.map((c) => c[0])).toMatchObject([
      { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `protection:${owner}:stop_loss:ce1` },
      { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `protection:${owner}:take_profit:ce2` },
      { kind: 'place_order', symbol: 'ETH-PERP', side: 'sell', reduceOnly: true },
    ]);
    expect(lines().map((l) => l.getAttribute('data-state'))).toEqual(['done', 'done', 'done']);
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
    expect([...host.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Retry'))).toHaveLength(0);
  });

  it('#3 a cancel that failed on an order the venue then reads as gone is not left failed beside All clear (#12195)', async () => {
    const run = vi.fn<RunAction>(async () => {
      venueReads.positions = [];
      venueReads.orders = [];
      return filled;
    });
    render(run, [position('ETH-PERP', 'long', '1')], [order('ETH-PERP', '0xf1')], vi.fn(), null);
    await flatten();
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
    expect(lines().map((l) => l.getAttribute('data-state'))).toEqual(['done', 'done']);
    expect([...host.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Retry'))).toHaveLength(0);
  });

  it('#2 cancels an order whose cancel elsewhere got no definite answer: Flatten sends its own, never reads back that one (#12586)', async () => {
    const held = `order:${owner}:purr-usdc:d1`;
    const desk = `cancel:${held}`;
    venueReads.orders = [order('PURR-USDC', '0xb1')];
    const unknown: ActionResult = { kind: 'unknown', clientOrderId: null, nonce: '1' };
    const run = vi.fn<RunAction>(async (intent, opts) => {
      if (intent.kind !== 'cancel_order') return filled;
      if ((opts?.actionKey ?? desk) === desk) return unknown;
      venueReads.orders = [];
      return cancelled;
    });
    venueReads.byClientId = order('PURR-USDC', '0xb1');
    render(run, [], [order('PURR-USDC', '0xb1')], vi.fn(), 20, undefined, (id) => (id === '0xb1' ? held : undefined));
    venueReads.byClientId = order('PURR-USDC', '0xb1');
    await flatten();
    const [intent, opts] = run.mock.calls[0]!;
    expect(intent).toMatchObject({ kind: 'cancel_order', symbol: 'PURR-USDC', clientOrderKey: held });
    expect(opts?.actionKey).toMatch(new RegExp(`^${desk}:flat`));
    expect(lines().map((l) => l.getAttribute('data-state'))).toEqual(['done']);
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
  });

  it('#2 a second Flatten after a cancel with no definite answer sends that cancel again under a key of its own (#12586)', async () => {
    const run = vi.fn<RunAction>(async () => ({ kind: 'unknown', clientOrderId: null, nonce: '1' }));
    venueReads.byClientId = order('BTC-PERP', '0xa1');
    render(run, [], [order('BTC-PERP', '0xa1')], vi.fn(), 20);
    await flatten();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    await flatten();
    expect(run).toHaveBeenCalledTimes(2);
    const [first, second] = run.mock.calls.map((c) => c[1]?.actionKey);
    expect(first).not.toBe(second);
  });

  // Catches: Flatten cancelling a position's stop before its close, so a close the venue refuses leaves the position open with no stop; the other tests here only check that every leg is sent.
  it("#4 #5 a refused close keeps that market's stop on the venue; once Retry closes it, the stop is cancelled (#12586)", async () => {
    const stop = { ...order('BTC-PERP', '0xs1'), side: 'sell', reduceOnly: true } as VenueOrder;
    const far = "The prices in the BTC-PERP order book are too far from the venue's reference price for a market order.";
    const run = vi.fn<RunAction>(async (intent, opts) => {
      if (intent.kind === 'cancel_orders') {
        const gone = new Set(intent.orders.map((o) => o.venueClientOrderId));
        venueReads.orders = (venueReads.orders as VenueOrder[]).filter((o) => !gone.has(o.venueClientOrderId!));
        return cancelled;
      }
      if (!opts?.retryRefused) return refused(far);
      venueReads.positions = [];
      return filled;
    });
    render(run, [position('BTC-PERP', 'long', '0.001')], [stop, order('PURR-USDC', '0xb1')]);
    await flatten();
    expect(run.mock.calls.map((c) => c[0])).toMatchObject([
      { kind: 'cancel_orders', orders: [{ venueClientOrderId: '0xb1' }] },
      { kind: 'place_order', symbol: 'BTC-PERP', side: 'sell', reduceOnly: true },
    ]);
    expect(lines().map((l) => `${l.getAttribute('data-leg')} ${l.getAttribute('data-symbol')} ${l.getAttribute('data-state')}`)).toEqual([
      'cancel PURR-USDC done',
      'close BTC-PERP failed',
      'cancel BTC-PERP kept',
    ]);
    expect(lines()[2]?.textContent).toContain('kept: it still guards the position flatten could not close');
    expect(verdict()?.getAttribute('data-verdict')).toBe('not_clear');
    expect(verdict()?.textContent).toContain(`BTC-PERP (${far})`);
    expect([...host.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Retry'))).toHaveLength(1);
    await retry('BTC-PERP');
    await confirm();
    expect(run.mock.calls.slice(2).map((c) => c[0])).toMatchObject([
      { kind: 'place_order', symbol: 'BTC-PERP', reduceOnly: true },
      { kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP', venueClientOrderId: '0xs1' }] },
    ]);
    expect(lines().map((l) => l.getAttribute('data-state'))).toEqual(['done', 'done', 'done']);
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
  });

  it('is not shown with no position and no order', () => {
    render(vi.fn<RunAction>(), []);
    expect(host.querySelector('[data-testid="venue-flatten"]')).toBeNull();
  });
});

describe('one review before a flatten sends (project-state decision PR #5078)', () => {
  const closes = (run: ReturnType<typeof vi.fn<RunAction>>) => run.mock.calls.map((c) => c[0]).filter((i) => i.kind === 'place_order');
  const line = (symbol: string, name: string) =>
    review()?.querySelector(`[data-review-close="${symbol}"] [data-line="${name}"]`)?.getAttribute('data-value');

  // Catches: a hold, a held key or Escape that sends with no confirmation; types can't see that a send happens before a press.
  it('the hold sends nothing: it names each close and each cancel, and Cancel leaves all of it on the venue', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue(filled);
    render(run, [position('BTC-PERP', 'long', '0.5'), position('ETH-PERP', 'short', '2')], [order('SOL-PERP', '0xa1')]);
    await hold();
    await pass(5_000);
    expect(run).not.toHaveBeenCalled();
    expect([line('BTC-PERP', 'close-size'), line('BTC-PERP', 'close-side'), line('BTC-PERP', 'worst-price')]).toEqual([
      '0.5',
      'sell',
      '54000',
    ]);
    expect([line('ETH-PERP', 'close-size'), line('ETH-PERP', 'close-side'), line('ETH-PERP', 'worst-price')]).toEqual([
      '2',
      'buy',
      '66000',
    ]);
    expect(review()?.querySelector('[data-review-close="BTC-PERP"] [data-line="venue-fee"]')?.textContent).toContain('1.35 USDC');
    expect(review()?.querySelector('[data-review-cancel="0xa1"]')?.textContent).toContain('SOL-PERP');
    act(() => keyNamed('Cancel')!.click());
    await pass(5_000);
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(lines()).toHaveLength(0);
  });

  // Catches: two cancels that read the same, so the person can't tell which takes their stop away; a missing word fails no type.
  it('says which cancel is the stop loss and which the take profit', async () => {
    const exit = (id: string, role: 'stop_loss' | 'take_profit', price: string) =>
      ({
        ...order('BTC-PERP', id),
        side: 'sell',
        reduceOnly: true,
        trigger: { role, price, source: 'mark', state: 'waiting' },
      }) as VenueOrder;
    render(
      vi.fn<RunAction>(),
      [position('BTC-PERP', 'long', '0.5')],
      [exit('0xs1', 'stop_loss', '50000'), exit('0xt1', 'take_profit', '70000'), order('BTC-PERP', '0xa1')],
    );
    await hold();
    const cancel = (id: string) => review()?.querySelector(`[data-review-cancel="${id}"]`)?.textContent;
    expect(cancel('0xs1')).toMatch(/^Cancel BTC-PERP stop loss · Sell .* at 50,000 /);
    expect(cancel('0xt1')).toMatch(/^Cancel BTC-PERP take profit · Sell .* at 70,000 /);
    expect(cancel('0xa1')).toMatch(/^Cancel BTC-PERP · Buy /);
  });

  // Catches: a confirm that closes a size the person never saw, because the position changed while the review was open.
  it('a position or order that changed since the review refuses: nothing is sent until the new figures are confirmed', async () => {
    const run = vi.fn<RunAction>(async () => ((venueReads.positions = []), (venueReads.orders = []), filled));
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
    venueReads.positions = [position('BTC-PERP', 'long', '0.8')];
    await confirm();
    expect(run).not.toHaveBeenCalled();
    expect(line('BTC-PERP', 'close-size')).toBe('0.8');
    expect(review()?.querySelector('[role="alert"]')?.textContent).toContain('changed');
    venueReads.orders = [order('BTC-PERP', '0xb7')];
    await confirm();
    expect(run).not.toHaveBeenCalled();
    expect(review()?.querySelector('[data-review-cancel="0xb7"]')).not.toBeNull();
    await confirm();
    expect(closes(run)).toEqual([expect.objectContaining({ symbol: 'BTC-PERP', amount: '0.8' })]);
  });

  // Catches: a worst price worked out from an old mark being sent minutes later, or a review that calls its own age a change.
  it('a review left open works out the worst price from the mark now, says no change, and one Confirm closes once', async () => {
    const run = vi.fn<RunAction>(async () => ((venueReads.positions = []), filled));
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
    expect(line('BTC-PERP', 'worst-price')).toBe('54000');
    venueReads.positions = [{ ...position('BTC-PERP', 'long', '0.5'), markPrice: '50000' }];
    await pass(30_000);
    expect(run).not.toHaveBeenCalled();
    expect(line('BTC-PERP', 'worst-price')).toBe('45000');
    expect(review()?.querySelector('[role="alert"]')).toBeNull();
    await confirm();
    expect(closes(run)).toEqual([expect.objectContaining({ price: '45000' })]);
  });

  // Catches: the only way out of a position locked behind a venue that has stopped answering reads.
  it('a venue that goes silent while the review is open never takes Confirm away', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue(filled);
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
    venueReads.silent = true;
    await pass(30_000);
    await pass(31_000);
    expect(review()?.querySelector('[data-testid="flatten-review-last-figures"]')).not.toBeNull();
    await confirm();
    expect(closes(run)).toEqual([expect.objectContaining({ symbol: 'BTC-PERP', amount: '0.5', reduceOnly: true })]);
  });

  // Catches: a second close signed by a double press, or by the press that opened the review still being down.
  it('a double press sends each leg once, and a press in the moment the review appears, or a key held down, sends nothing', async () => {
    const run = vi.fn<RunAction>(() => new Promise<ActionResult>(() => undefined));
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
    expect(keyNamed('Confirm flatten')!.disabled).toBe(true);
    await pass(700);
    const confirmKey = keyNamed('Confirm flatten')!;
    expect(confirmKey.disabled).toBe(false);
    for (const pressed of [confirmKey, keyNamed('Cancel')!]) {
      const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      act(() => void pressed.dispatchEvent(held));
      expect(held.defaultPrevented).toBe(true);
    }
    expect(run).not.toHaveBeenCalled();
    await act(async () => {
      confirmKey.click();
      confirmKey.click();
      await vi.advanceTimersByTimeAsync(10);
      confirmKey.click();
    });
    await pass(1_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: Cancel pressed while the confirm still reads the account, and the close sent all the same.
  it('Cancel while the last check runs sends nothing', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue(filled);
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
    await pass(700);
    act(() => keyNamed('Confirm flatten')!.click());
    act(() => keyNamed('Cancel')!.click());
    await pass(1_000);
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: an unanswered close asked again at a new price: the server refuses that as another action, the leg reads failed, and Retry signs a second close.
  it('a close with no answer is held as unknown: after the mark moves, the next flatten only checks that same close', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue({ kind: 'unknown', clientOrderId: '0xc', nonce: null });
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    expect(lines()[0]?.getAttribute('data-state')).toBe('unknown');
    expect(verdict()?.getAttribute('data-verdict')).toBe('not_clear');
    expect(keyNamed('Retry BTC-PERP')).toBeUndefined();
    venueReads.positions = [{ ...position('BTC-PERP', 'long', '0.5'), markPrice: '58000' }];
    await hold();
    expect(review()?.querySelector('[data-review-close="BTC-PERP"]')?.getAttribute('data-checking')).toBe('true');
    expect(review()?.textContent).toContain('already sent');
    await confirm();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toEqual(run.mock.calls[0]![0]);
  });

  // Catches: an order the venue is still working on being read as "not filled", with a Retry that signs a second close.
  it('an unanswered close the venue still lists as open stays unknown, and once it reads as done the next flatten is a new close', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue({ kind: 'unknown', clientOrderId: '0xc', nonce: null });
    venueReads.byClientId = { status: 'open' };
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    expect(lines()[0]?.getAttribute('data-state')).toBe('unknown');
    venueReads.byClientId = { status: 'canceled' };
    await hold();
    expect(review()?.querySelector('[data-review-close="BTC-PERP"]')?.getAttribute('data-checking')).toBeNull();
    await confirm();
    expect(keyOf(run.mock.calls[1]![0])).not.toBe(keyOf(run.mock.calls[0]![0]));
  });

  // Catches: a review made for one wallet confirmed under the next one, with the first wallet's sizes.
  it('a review closes when another wallet takes over the desk, and nothing of it can be sent', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue(filled);
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
    await pass(700);
    owner = owner.replace('0x1', '0x2');
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await pass(10);
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    await hold();
    expect(review()).not.toBeNull();
  });

  // Catches: an unanswered close forgotten when the desk is left, so a second one is signed, or asked again for another wallet that holds the same market.
  it('an unanswered close outlives leaving the desk, and belongs to its own wallet only', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue({ kind: 'unknown', clientOrderId: '0xc', nonce: null });
    const checking = () => review()?.querySelector('[data-review-close="BTC-PERP"]')?.getAttribute('data-checking');
    const first = owner;
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    owner = owner.replace('0x1', '0x3');
    render(run, [position('BTC-PERP', 'long', '7')]);
    await hold();
    expect([checking(), line('BTC-PERP', 'close-size')]).toEqual([null, '7']);
    act(() => keyNamed('Cancel')!.click());
    act(() => root.unmount());
    root = createRoot(host);
    owner = first;
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
    expect(checking()).toBe('true');
    await confirm();
    expect(run.mock.calls[1]![0]).toEqual(run.mock.calls[0]![0]);
  });

  // Catches: Retry reading a failed account read as "no position left": it marked the close done and would cancel the stop that still guards it.
  it('a Retry that can’t read the account sends nothing and leaves the close failed, never done', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue(refused('TEST close refused'));
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    render(run, []);
    const read = venueApiProps.positions;
    venueApiProps.positions = () => Promise.resolve({ ok: false, message: 'TEST read down' }) as never;
    try {
      await retry('BTC-PERP');
    } finally {
      venueApiProps.positions = read;
    }
    expect(review()).toBeNull();
    expect(host.querySelector('[data-testid="venue-flatten-problem"]')?.textContent).toContain('nothing was sent');
    expect(lines()[0]?.getAttribute('data-state')).toBe('failed');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
