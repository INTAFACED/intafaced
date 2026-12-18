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
  asOf: '2026-11-28T05:00:00.000Z',
};
const venueApiProps = {
  positions: () => Promise.resolve({ ok: true, data: { asOf: venueReads.asOf, value: venueReads.positions } }),
  openOrders: () => Promise.resolve({ ok: true, data: { asOf: venueReads.asOf, value: venueReads.orders } }),
  orderByClientId: () => Promise.resolve({ ok: true, data: { asOf: venueReads.asOf, value: venueReads.byClientId } }),
  protections: () => Promise.resolve({ ok: true, data: { protections: venueReads.protections } }),
};

const market = (symbol: string) => ({ symbol, orderTypes: ['market', 'limit'], tickSize: '0.1', lotSize: '0.001' }) as VenueMarket;
const position = (symbol: string, side: 'long' | 'short', size: string) =>
  ({ symbol, side, size, entryPrice: '59000', markPrice: '60000', unrealisedPnl: '10' }) as VenuePosition;
const order = (symbol: string, id: string) =>
  ({ symbol, venueClientOrderId: id, side: 'buy', price: '50000', amount: '0.1', remaining: '0.1', status: 'open' }) as VenueOrder;
const OWNER = '0x1111111111111111111111111111111111111111';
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
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  venueReads.positions = [];
  venueReads.orders = [];
  venueReads.byClientId = null;
  venueReads.protections = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const button = () => host.querySelector<HTMLButtonElement>('[data-testid="venue-flatten"] button')!;
const press = (type: string) => act(() => void button().dispatchEvent(new PointerEvent(type, { bubbles: true })));
const hold = async () => {
  press('pointerdown');
  await act(async () => void (await vi.advanceTimersByTimeAsync(650)));
  press('pointerup');
  await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
};
const verdict = () => host.querySelector('[data-testid="venue-flatten-verdict"]');
const lines = () => [...host.querySelectorAll('[data-testid="venue-flatten-legs"] li')];

function render(
  run: RunAction,
  positions: VenuePosition[],
  orders: VenueOrder[] = [],
  onSettled = vi.fn(),
  cancelsPerAction: number | null = 20,
  handle?: React.Ref<FlattenHoldHandle>,
  heldKey: (venueClientOrderId: string) => string | undefined = () => undefined,
) {
  venueReads.positions = positions;
  venueReads.orders = orders;
  act(() =>
    root.render(
      <TestVenueProvider api={venueApiProps}>
        <FlattenHold
          positions={positions}
          orders={orders}
          markets={[market('BTC-PERP'), market('ETH-PERP'), market('SOL-PERP')]}
          owner={OWNER}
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
    await act(async () => void (await vi.advanceTimersByTimeAsync(650)));
    act(() => handle.current!.stop());
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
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
      await hold();
      expect(verdict()?.querySelector('time')?.textContent).toMatch(/^28 Nov( 2026)?, 13:00 UTC\+8$/);
    } finally {
      savePreferences({ timeZone: 'device' });
    }
  });

  it('#3 every leg answered but the venue still lists a position: not all clear, never all clear', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue(filled);
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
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
    await hold();
    expect(lines().map((l) => [l.getAttribute('data-symbol'), l.getAttribute('data-state')])).toEqual([
      ['BTC-PERP', 'done'],
      ['ETH-PERP', 'failed'],
      ['SOL-PERP', 'done'],
    ]);
    expect(verdict()?.getAttribute('data-verdict')).toBe('not_clear');
    expect(verdict()?.textContent).toContain('ETH-PERP (TEST close refused (TEST switch))');
    const firstKey = keyOf(run.mock.calls[1]![0]);
    const retryButton = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Retry ETH-PERP')!;
    expect([...host.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Retry'))).toHaveLength(1);
    await act(async () => {
      retryButton.click();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(run).toHaveBeenCalledTimes(4);
    expect(run.mock.calls[3]![0]).toMatchObject({ symbol: 'ETH-PERP', clientOrderKey: firstKey, reduceOnly: true });
    expect(run.mock.calls[3]![1]).toEqual({ retryRefused: true, onSigned: expect.any(Function) });
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
  });

  it('#6 a hold while a flatten runs starts nothing: each leg is sent once', async () => {
    let answer: (r: ActionResult) => void = () => undefined;
    const run = vi.fn<RunAction>(() => new Promise<ActionResult>((r) => (answer = r)));
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    press('pointerdown');
    await act(async () => void (await vi.advanceTimersByTimeAsync(650)));
    press('pointerup');
    await hold();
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
    await hold();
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
    await hold();
    expect(lines()[0]?.getAttribute('data-state')).toBe('unknown');
    await hold();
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
      actionKey: `protection:${OWNER}:${kind}:c${id.slice(2)}`,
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
    await hold();
    expect(run.mock.calls.map((c) => c[0])).toMatchObject([
      { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `protection:${OWNER}:stop_loss:ce1` },
      { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `protection:${OWNER}:take_profit:ce2` },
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
    await hold();
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
    expect(lines().map((l) => l.getAttribute('data-state'))).toEqual(['done', 'done']);
    expect([...host.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Retry'))).toHaveLength(0);
  });

  it('#2 cancels an order whose cancel elsewhere got no definite answer: Flatten sends its own, never reads back that one (#12586)', async () => {
    const held = `order:${OWNER}:purr-usdc:d1`;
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
    await hold();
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
    await hold();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    await hold();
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
    await hold();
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
    const retryButton = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Retry BTC-PERP')!;
    await act(async () => {
      retryButton.click();
      await vi.advanceTimersByTimeAsync(10);
    });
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
