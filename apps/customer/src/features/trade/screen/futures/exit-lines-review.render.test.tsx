// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProtectionRequest, TriggerMoveRequest, VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { ChartLookContext, DEFAULT_CHART_LOOK } from '../../../charts';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { DeskViewProvider } from './desk-view';
import { ExitLines } from './ExitLines';
import type { StartTrade } from './PointedTrade';
import { acceptedMoves } from './accepted-moves';
import { feeBasis, type FeeBasis } from './exit-figures';
import { dec, str } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import { fakeHost } from './exit-lines-host.test-util';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asOf = '2026-12-19T10:00:00.000Z';
type Answer = 'accepted' | 'unknown' | 'refused';
const signed: string[] = [];
let answers: Answer[] = [];
const answerOf = (answer: Answer) =>
  answer === 'unknown'
    ? { ok: false, reason: 'uncertain', message: 'TEST no answer' }
    : {
        ok: true,
        data: {
          outcome:
            answer === 'accepted'
              ? { definite: true, accepted: true, venueRef: null, order: null, asOf }
              : { definite: true, accepted: false, refusal: { venueId: 'v', code: 'venue_rejected', detail: 'TEST no' }, asOf },
        },
      };
const preparedFor = (venueClientOrderId: string) => ({
  digest: '0xTEST',
  nonce: '1',
  venueClientOrderId,
  signer: { role: 'owner', address: owner },
  typedData: { domain: {}, types: {}, primaryType: 'Order', message: {} },
});
const sign = () => Promise.resolve({ status: 'signed', signature: '0xTEST' });

type Recorded = Awaited<ReturnType<typeof recordedVenueAccount>>;
let market: VenueMarket;
let position: VenuePosition;
let recordedExits: Recorded['orders'] = [];
const exit = (role: 'stop_loss' | 'take_profit', price: string): VenueOrder => {
  const row = recordedExits.find((o) => o.trigger?.role === role)!;
  return { ...row, amount: '0.5', remaining: '0.5', venueClientOrderId: `0x${role}`, trigger: { ...row.trigger!, price } };
};

let turn = 0;
let owner = '';
let held: { orders: VenueOrder[]; positions: VenuePosition[] };
const moves: TriggerMoveRequest[] = [];
let moveAnswers: ('place' | 'cancel' | { message: string; code: string })[] = [];
const spent = { message: 'TEST the venue takes no reads for 10 s more', code: 'venue_down' };
const stops: ProtectionRequest[] = [];
const cancels: { intent: { kind: string; orders?: { venueClientOrderId: string }[] }; removesStop?: boolean }[] = [];
const api = {
  positions: () => Promise.resolve({ ok: true, data: { asOf, value: held.positions } }),
  openOrders: () => Promise.resolve({ ok: true, data: { asOf, value: held.orders } }),
  protections: () => Promise.resolve({ ok: true, data: { protections: [] } }),
  status: () => Promise.resolve({ ok: true, data: { enabled: true, available: true, cancelsPerAction: 10 } }),
  orderByClientId: () => Promise.resolve({ ok: true, data: { asOf, value: null } }),
  moveTrigger: (input: TriggerMoveRequest) => {
    moves.push(input);
    const step = moveAnswers.shift();
    if (typeof step === 'object') return Promise.resolve({ ok: false, reason: 'refused', ...step });
    const actionKey = `${step ?? 'move'}:${input.venueClientOrderId}:${input.triggerPrice}`;
    const next = step === 'place' ? 'call_again' : 'done';
    return Promise.resolve({
      ok: true,
      data: { actionKey, does: step ?? 'move', next, prepared: preparedFor(input.venueClientOrderId) },
    });
  },
  createProtection: (input: ProtectionRequest) => {
    stops.push(input);
    return Promise.resolve({
      ok: true,
      data: { actionKey: `stop:${input.clientOrderId}`, restsOn: 'venue', prepared: preparedFor(`0x${input.clientOrderId}`) },
    });
  },
  prepare: (input: (typeof cancels)[number]) => {
    cancels.push(input);
    const actionKey = `take off ${input.intent.orders?.[0]?.venueClientOrderId}`;
    return Promise.resolve({
      ok: true,
      data: { actionKey, prepared: preparedFor(''), reused: false, signed: false, lastOutcome: null },
    });
  },
  submit: (actionKey: string) => {
    signed.push(actionKey);
    const answer = answers.shift() ?? 'accepted';
    if (answer === 'accepted') held.orders = held.orders.filter((o) => actionKey !== `take off ${o.venueClientOrderId}`);
    return Promise.resolve(answerOf(answer));
  },
};

let host: HTMLDivElement;
let root: Root;
let chart = fakeHost();
beforeEach(async () => {
  acceptedMoves.clear();
  vi.useFakeTimers({ now: new Date(asOf) });
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  position = { ...recorded.positions[0]!, size: '0.5', entryPrice: '3000', markPrice: '3100' };
  market = { ...recorded.markets.find((m) => m.symbol === position.symbol)!, tickSize: '1' };
  recordedExits = recorded.orders;
  turn += 1;
  owner = `0x${String(turn).padStart(40, '1')}`;
  signed.length = 0;
  moves.length = 0;
  stops.length = 0;
  cancels.length = 0;
  answers = [];
  moveAnswers = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  chart = fakeHost();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const NO_FEES: FeeBasis = { ok: true, openingFees: 0n, closeFeeBps: 0n, trade: null };
function render(
  orders: VenueOrder[],
  { basis = NO_FEES, at = position as VenuePosition | null, startTrade = null as StartTrade | null, markets = [market] } = {},
) {
  held = { orders, positions: at ? [at] : [] };
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api: {} }}>
        <TestVenueProvider wallet={{ status: 'connected', address: owner, guard: null, wallets: [], sign }} api={api}>
          <ChartLookContext.Provider value={{ ...DEFAULT_CHART_LOOK, openPositions: true }}>
            <DeskViewProvider value={{ hideBalances: false }}>
              <ExitLines
                host={chart}
                market={market}
                owner={owner}
                position={at}
                openOrders={orders}
                account={{ positions: held.positions, markets }}
                basis={basis}
                breakeven={vi.fn()}
                breakevenBusy={false}
                breakevenNote={null}
                startTrade={startTrade}
                onChanged={vi.fn()}
              />
            </DeskViewProvider>
          </ChartLookContext.Provider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
}
const line = (kind: 'stop' | 'target' | 'entry') => document.querySelector<HTMLButtonElement>(`[data-testid="exit-line-${kind}"]`)!;
const review = () => document.querySelector<HTMLElement>('[data-testid="exit-line-review"]');
const note = () => document.querySelector<HTMLElement>('[data-testid="exit-lines-note"]');
const value = (name: string) => review()?.querySelector(`[data-line="${name}"]`)?.getAttribute('data-value');
const keyNamed = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === name);
async function drag(kind: 'stop' | 'target' | 'entry', from: number, to: number) {
  const at = (price: number) => ({ bubbles: true, pointerId: 1, clientY: 4000 - price });
  const el = line(kind);
  el.setPointerCapture = () => undefined;
  act(() => void el.dispatchEvent(new PointerEvent('pointerdown', at(from))));
  act(() => void el.dispatchEvent(new PointerEvent('pointermove', at(to))));
  act(() => void el.dispatchEvent(new PointerEvent('pointerup', at(to))));
  await pass(10);
}
async function confirm(name: 'Confirm move' | 'Confirm stop') {
  await pass(700);
  await act(async () => {
    keyNamed(name)!.click();
    await vi.advanceTimersByTimeAsync(10);
  });
}

describe('a result at a price counts the orders that fill before the market gets there', () => {
  const waits = (id: string, side: 'buy' | 'sell', price: string, amount = '0.2'): VenueOrder => ({
    ...recordedExits[0]!,
    venueClientOrderId: id,
    side,
    type: 'limit',
    price,
    amount,
    remaining: amount,
    status: 'open',
    reduceOnly: false,
    trigger: null,
  });
  const pointed = () => document.querySelector<HTMLElement>('[data-testid="pointed-price"]');
  /** Puts the pointer on a price of the chart, as the chart itself reports it. */
  function pointAt(orders: VenueOrder[], price: number, more: { at?: VenuePosition; basis?: FeeBasis; markets?: VenueMarket[] } = {}) {
    const heard: Parameters<typeof chart.chart.subscribeCrosshairMove>[0][] = [];
    chart = fakeHost();
    chart.chart.subscribeCrosshairMove = (hear) => void heard.push(hear);
    render(orders, { startTrade: vi.fn(), ...more });
    act(() => heard.forEach((hear) => hear({ point: { x: 200, y: 4000 - price }, seriesData: new Map() } as never)));
    return [pointed()?.dataset.net, pointed()?.textContent ?? null];
  }

  // Catches: a tag that gives the result of what is held now, though an order that waits on the way makes it another one; both are valid figures.
  // Catches: a result shown at a price the position never gets to, because its own stop closes it before.
  const part = (price: string, amount: string, more: Partial<VenueOrder> = {}): VenueOrder => ({
    ...exit('stop_loss', price),
    amount,
    remaining: amount,
    venueClientOrderId: `0x${price}`,
    ...more,
  });

  // Catches: a tag that gives what the first stop closes as the result of the whole position; that figure is right for its part, and only
  // the sum by hand differs.
  it.each([
    ['one stop on a part', [['2900', '0.2']], 2800, '-80', 'Your stop at 2,900 closes 0.2 of 0.5 · at 2,800 −80.00 USDCMove it here'],
    [
      'two stops on all of it',
      [
        ['2900', '0.2'],
        ['2850', '0.3'],
      ],
      2800,
      '-65',
      'Your 2 stops come first · −65.00 USDC',
    ],
    [
      'two stops, and only one comes before',
      [
        ['2900', '0.2'],
        ['2850', '0.3'],
      ],
      2870,
      '-59',
      'Your stop at 2,900 closes 0.2 of 0.5 · at 2,870 −59.00 USDC',
    ],
    [
      'two stops, and none comes before',
      [
        ['2900', '0.2'],
        ['2850', '0.3'],
      ],
      2950,
      '-25',
      '2 stops are set already · at 2,950 −25.00 USDC',
    ],
    [
      'a stop the exchange writes with size 0, for all of it',
      [['2900', '0']],
      2800,
      '-50',
      'Your stop at 2,900 comes first · −50.00 USDCMove it here',
    ],
  ] as const)('with %s the tag says what the whole position makes', (_name, stops, to, net, words) => {
    expect(
      pointAt(
        stops.map(([price, amount]) => part(price, amount)),
        to,
      ),
    ).toEqual([net, expect.stringContaining(words)]);
  });

  // Catches: a stop on a part of the position moved as if it closed all of it: the tag and the review each showed right figures for the part.
  it('a stop that covers a part says so on the tag, and its review adds the whole position and the part without a stop', async () => {
    const [net, words] = pointAt([part('2900', '0.2')], 2950);
    expect([net, words]).toEqual(['-25', expect.stringContaining('Stop here 2,950 · −25.00 USDC · covers 0.2 of 0.5')]);
    act(() => pointed()!.querySelector('button')!.click());
    await pass(10);
    expect([value('size'), value('result'), value('whole')]).toEqual(['0.2', '-10', '-25']);
    const covered = () => review()!.querySelector('[data-testid="stops-cover-after"]')?.textContent;
    expect(covered()).toBe('The stops cover 0.2 of 0.5. The rest has no stop.');
    act(() => keyNamed('Cancel')!.click());
    await pass(10);
    pointAt([part('2900', '0.5')], 2950);
    act(() => pointed()!.querySelector('button')!.click());
    await pass(10);
    expect([value('result'), value('whole'), covered()]).toEqual(['-25', undefined, undefined]);
  });

  // Catches: a smaller loss after a stop is set than before, because the order that adds on the way is left out from then on.
  it('an order that adds on the way counts the same before and after the stop is set', () => {
    const at = { ...position, side: 'short', markPrice: '2950' } as VenuePosition;
    const adds = waits('0xmore', 'sell', '3100');
    const stop = part('3200', '0.5', { side: 'buy' });
    expect(pointAt([adds], 3200, { at })).toEqual([
      '-120',
      expect.stringContaining('Stop here 3,200 · −120.00 USDC with your sell at 3,100 · covers 0.5 of 0.7'),
    ]);
    const after = 'Your stop at 3,200 closes 0.5 of 0.7 · at ';
    expect(pointAt([adds, stop], 3200, { at })).toEqual(['-120', `${after}3,200 −120.00 USDC with your sell at 3,100`]);
    expect(pointAt([adds, stop], 3300, { at })).toEqual(['-140', `${after}3,300 −140.00 USDC with your sell at 3,100Move it here`]);
  });

  // Catches: a stop on a part that hides the liquidation of the rest.
  it('past the liquidation, a stop on a part says what is liquidated after it and what both cost', () => {
    const at = { ...position, marginMode: 'isolated', margin: '150', unrealisedPnl: '50' } as VenuePosition;
    const held = { ...at, liquidationPrice: { known: true, value: '2800' } } as VenuePosition;
    const first = 'Your stop at 2,900 closes 0.2 of 0.5 · ';
    expect(pointAt([part('2900', '0.2')], 2700, { at: held })).toEqual(['', `${first}then liquidated at 2,800 · −160.00 USDC from now`]);
    expect(pointAt([part('2900', '0.2'), waits('0xdip', 'buy', '2950')], 2700, { at: held })).toEqual([
      '',
      'Your stop at 2,900 closes 0.2 of 0.7 · Liquidation at 2,800 now · not known with your buy at 2,950',
    ]);
  });

  // Catches: what a stop for a part leaves open said to be liquidated where the whole position is now, which comes before its own.
  it('with a shared margin, a stop on a part moves where the rest is liquidated, and what isn’t known is said to be so', () => {
    // Worth 220 at 3,100, because 220 - 0.5 x 300 = 5% of 0.5 x 2,800. At 2,900 that is 120, and 120 - 0.3 x (2,900 - p) = 5% of 0.3 x p at 2,631.58.
    const shared = {
      ...position,
      marginMode: 'cross',
      markPrice: '3100',
      liquidationPrice: { known: true, value: '2800' },
    } as VenuePosition;
    const known = { ...market, marginTiers: { known: true, value: [{ maintenanceRate: '0.05' }] } } as VenueMarket;
    const at = (price: number, markets = [known], stop = '2900') => pointAt([part(stop, '0.2')], price, { at: shared, markets })[1];
    const first = 'Your stop at 2,900 closes 0.2 of 0.5 · ';
    expect(at(2750)).toBe(`${first}at 2,750 −95.00 USDC`);
    expect(at(2650)).toBe(`${first}at 2,650 −125.00 USDC`);
    expect(at(2600)).toBe(`${first}then liquidated at 2,632 · −220.00 USDC from now`);
    expect(at(2600, [{ ...known, marginTiers: { known: false } }])).toBe(`${first}the liquidation of what is left is not known`);
    expect(at(2750, [known], '2790')).toContain('Liquidated at 2,800 first');
  });

  // Catches: a stop offered, or a smaller loss promised, at a price the exchange liquidates the position before; every figure in it is a valid one.
  it.each([
    ['long', '50', '2800', { good: '2900', late: '2750', between: 2780, past: 2700 }, '200'],
    ['short', '-50', '3400', { good: '3300', late: '3500', between: 3450, past: 3600 }, '100'],
  ] as const)('past the liquidation of a %s the tag says so with what it costs, and offers no stop there', (side, made, end, to, takes) => {
    const at = { ...position, side, marginMode: 'isolated', margin: '150', unrealisedPnl: made } as const;
    const held = { ...at, liquidationPrice: { known: true, value: end } } as VenuePosition;
    const stopAt = (price: string) => ({ ...exit('stop_loss', price), side: side === 'long' ? 'sell' : 'buy' }) as VenueOrder;
    const said = ['', `Liquidated at ${displayAmount(end)} first · takes its whole margin, ${takes}.00 USDC`];
    expect(pointAt([], to.past, { at: held })).toEqual(said);
    expect(pointAt([stopAt(to.late)], to.past, { at: held })).toEqual(said);
    expect(pointAt([stopAt(to.late)], to.between, { at: held })).toEqual(said);
    expect(pointed()!.querySelectorAll('button')).toHaveLength(0);
    expect(pointAt([stopAt(to.late)], Number(to.good), { at: held })[1]).toContain(`Stop here ${displayAmount(to.good)}`);
    const [, first] = pointAt([stopAt(to.good)], to.past, { at: held });
    expect(first).toMatch(new RegExp(`^Your stop at ${displayAmount(to.good)} comes first · \\S+ USDC$`));
  });

  // Catches: the loss at a liquidation given for a position that an order on the way makes another one, with another liquidation.
  it('with an order that fills before the liquidation, the tag says that the result is not known', () => {
    const at = { ...position, marginMode: 'isolated', liquidationPrice: { known: true, value: '2800' } } as VenuePosition;
    expect(pointAt([waits('0xdip', 'buy', '2950')], 2700, { at })).toEqual([
      '',
      'Liquidation at 2,800 now · not known with your buy at 2,950',
    ]);
  });

  // Catches: one result with two different R: the dollars count the order that fills on the way, the risk only what is sold here.
  it('a half counts its R over all that is closed by then, and from no stop behind the liquidation', async () => {
    const basis: FeeBasis = { ...NO_FEES, trade: '2026-12-19T09:00:00.000Z' };
    const orders = [exit('stop_loss', '2900'), waits('0xtrim', 'sell', '3200', '0.25')];
    const takes = async (key: RegExp, at: VenuePosition) => {
      pointAt(orders, 3300, { at, basis });
      act(() => [...pointed()!.querySelectorAll('button')].find((one) => key.test(one.textContent!))!.click());
      await pass(10);
      const says = review()!.querySelector('[data-line="result"]')!.textContent;
      act(() => keyNamed('Cancel')!.click());
      return says;
    };
    const near = { ...position, liquidationPrice: { known: true, value: '2500' } } as VenuePosition;
    expect([await takes(/Take profit/, near), await takes(/Take half/, near)]).toEqual(['+125.00 USDC · +2.50R', '+125.00 USDC · +2.50R']);
    const late = { ...position, liquidationPrice: { known: true, value: '2950' } } as VenuePosition;
    expect(await takes(/Take half/, late)).toBe('+125.00 USDC · R not known');
  });

  // Catches: a stop's own line that shows the loss of an order waiting before it, though the stop closes only what it was placed for.
  it('the line of a stop shows what that stop closes, and the review of its move says what stays open', async () => {
    const stop = { ...exit('stop_loss', '2900'), amount: '0.5', remaining: '0.5' };
    render([stop, waits('0xdip', 'buy', '2950')]);
    expect(line('stop').dataset.net).toBe('-50');
    await drag('stop', 2900, 2800);
    expect([value('result'), value('counted'), value('left')]).toEqual(['-100', undefined, '0.2']);
    expect(review()!.querySelector('[data-line="left"]')!.textContent).not.toContain('counted as closed');
    act(() => keyNamed('Cancel')!.click());
    render([{ ...stop, amount: '0.7', remaining: '0.7' }, waits('0xdip', 'buy', '2950')]);
    expect(line('stop').dataset.net).toBe('-60');
  });

  // Catches: a review that repeats the figure of the tag without the order it counts, or sends on a figure that order has changed since.
  it('the review counts the same order, says what stays open after it, and asks again once that order changed', async () => {
    render([waits('0xdip', 'buy', '2950')]);
    await drag('entry', 3000, 2800);
    expect([value('result'), value('counted'), value('left')]).toEqual(['-130', '1', '0.2']);
    held.orders = [waits('0xdip', 'buy', '2950', '0.1')];
    await confirm('Confirm stop');
    expect([signed, value('result'), value('left')]).toEqual([[], '-115', '0.1']);
    await confirm('Confirm stop');
    expect(signed).toHaveLength(1);
  });
});

describe('one review before a dragged exit line sends (project-state decision PR #5078)', () => {
  // Catches: letting go of a dragged line sending the new stop; nothing but a test sees that the send waits for a press.
  it('letting go sends nothing: the line stays a draft at the new price under a review, and Cancel puts it back', async () => {
    render([exit('stop_loss', '2900'), exit('take_profit', '3300')]);
    await drag('stop', 2900, 2950);
    await pass(5_000);
    expect(moves).toEqual([]);
    expect(line('stop').dataset.price).toBe('2950');
    expect(line('stop').textContent).toContain('not sent');
    expect([value('from'), value('to'), value('size')]).toEqual(['2900', '2950', '0.5']);
    expect(review()?.textContent).toContain('reduce-only');
    act(() => keyNamed('Cancel')!.click());
    await pass(5_000);
    expect(review()).toBeNull();
    expect(line('stop').dataset.price).toBe('2900');
    expect(line('stop').textContent).not.toContain('not sent');
    expect([moves, signed]).toEqual([[], []]);
  });

  // Catches: a line dragged between two prices the venue takes, which the venue then refuses for its sixth significant figure; only a market with the venue's own finer tick shows it.
  it('a line let go of between two prices the venue takes is reviewed and sent at the nearest one it takes', async () => {
    market = { ...market, tickSize: '0.01', priceSignificantFigures: 5 };
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950.37);
    expect([line('stop').dataset.price, value('to')]).toEqual(['2950.4', '2950.4']);
    await confirm('Confirm move');
    render([]);
    await drag('entry', 3000, 2812.74);
    expect(value('to')).toBe('2812.7');
    await confirm('Confirm stop');
    expect([moves[0]?.triggerPrice, stops[0]?.triggerPrice]).toEqual(['2950.4', '2812.7']);
  });

  // Catches: a review of a stop with a limit price that never names the limit it will rest at; only its figures show the gap.
  it('a stop with a limit price names the limit that moves with it', async () => {
    render([{ ...exit('stop_loss', '2900'), type: 'limit', price: '2890' }]);
    await drag('stop', 2900, 2950);
    expect([value('to'), value('limit')]).toEqual(['2950', '2940']);
    render([exit('stop_loss', '2900')]);
    act(() => keyNamed('Cancel')!.click());
    await drag('stop', 2900, 2950);
    expect([value('to'), value('limit')]).toEqual(['2950', undefined]);
  });

  // Catches: a stop the exchange can't reach reviewed as if it protected: the price is valid and rests, so nothing else says it.
  // Catches: a double press signing the same move twice; no type or lint sees how often a key is pressed.
  it('Confirm sends that move once, however often it is pressed', async () => {
    render([exit('stop_loss', '2900'), exit('take_profit', '3300')]);
    await drag('target', 3300, 3400);
    await pass(700);
    const confirmKey = keyNamed('Confirm move')!;
    await act(async () => {
      confirmKey.click();
      confirmKey.click();
      await vi.advanceTimersByTimeAsync(10);
      confirmKey.click();
    });
    await pass(1_000);
    expect(moves).toEqual([
      {
        owner,
        symbol: position.symbol,
        venueClientOrderId: '0xtake_profit',
        triggerPrice: '3400',
        signer: { role: 'owner', address: owner },
      },
    ]);
    expect(note()?.textContent).toBe('The venue holds your target at 3,400.');
  });

  // Catches: a confirm that moves an order the person never reviewed: its price, its size or the position changed meanwhile.
  it('an order or position that changed since refuses until the new figures are confirmed, and one left open reads them by itself', async () => {
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950);
    held.orders = [exit('stop_loss', '2800')];
    await confirm('Confirm move');
    expect(moves).toEqual([]);
    expect(value('from')).toBe('2800');
    expect(document.querySelector('[data-testid="send-review-changed"]')).not.toBeNull();
    held.positions = [{ ...position, size: '0.2' }];
    await confirm('Confirm move');
    expect(moves).toEqual([]);
    expect(value('size')).toBe('0.2');
    held.positions = [{ ...position, size: '0.3' }];
    await pass(30_250);
    expect(value('size')).toBe('0.3');
    expect(document.querySelector('[data-testid="send-review-changed"]')).not.toBeNull();
    expect(moves).toEqual([]);
    await confirm('Confirm move');
    expect(moves).toHaveLength(1);
  });

  // Catches: a stop signed as protection after the liquidation moved past it (margin taken out, funding paid): its size, its price and the entry are unchanged.
  it('a liquidation that passed the stop while its review was open shows the review again and sends nothing', async () => {
    render([exit('stop_loss', '2900')], { at: { ...position, liquidationPrice: { known: true, value: '2500' } } });
    await drag('stop', 2900, 2950);
    expect(review()!.querySelector('[data-testid="late-stop"]')).toBeNull();
    held.positions = [{ ...position, liquidationPrice: { known: true, value: '2960' } }];
    await confirm('Confirm move');
    expect(moves).toEqual([]);
    expect(review()!.querySelector('[data-testid="late-stop"]')).not.toBeNull();
  });

  // Catches: a stop the price has already passed sent as protection: the position and the order are unchanged, so the check for changes lets it through.
  it('a stop the price passed while its review was open is not sent, and the review says it would fire at once', async () => {
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950);
    held.positions = [{ ...position, markPrice: '2940' }];
    await confirm('Confirm move');
    expect([moves, signed]).toEqual([[], []]);
    expect(document.querySelector('[data-testid="send-review-problem"]')?.textContent).toBe(
      'The mark price is 2,940 now, so a stop loss at 2,950 would fire at once. It has to be below the mark. Nothing was sent.',
    );
  });

  // Catches: a review opened for a stop dragged past the price, which offers a Confirm that the venue refuses or fires.
  // Catches: a confirm that asks the venue to move an order it no longer holds, worded as sent.
  it('an order gone from the venue since the drag is refused in the review, with nothing sent', async () => {
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950);
    held.orders = [];
    await confirm('Confirm move');
    expect([moves, signed]).toEqual([[], []]);
    expect(document.querySelector('[data-testid="send-review-problem"]')?.textContent).toContain('nothing was sent');
  });

  // Catches: an unanswered move worded as refused ("your order stays where it was"), and a second move signed at another price while it can still land.
  it('a move with no answer is said to be unknown, and no other move of that order is signed until it is answered', async () => {
    answers = ['unknown', 'unknown', 'accepted', 'accepted'];
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950);
    await confirm('Confirm move');
    expect(note()?.dataset.tone).toBe('bad');
    expect(note()?.textContent).toContain('has not said whether your stop loss moved to 2,950');
    expect(note()?.textContent).not.toContain('refused');
    await drag('stop', 2900, 2990);
    await confirm('Confirm move');
    expect(moves.map((m) => m.triggerPrice)).toEqual(['2950', '2950']);
    expect(note()?.textContent).toContain('moved to 2,950');
    await drag('stop', 2900, 2990);
    await confirm('Confirm move');
    expect(moves.map((m) => m.triggerPrice)).toEqual(['2950', '2950', '2950', '2990']);
    expect(note()?.textContent).toBe('The venue holds your stop at 2,990.');
  });

  // Catches: an unanswered move that did land staying "unknown" for good, which locks that line.
  it('once the venue’s open orders show the unanswered move, the line says it is held there', async () => {
    answers = ['unknown'];
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950);
    await confirm('Confirm move');
    render([exit('stop_loss', '2950')]);
    await pass(10);
    expect(note()?.textContent).toBe('The venue holds your stop at 2,950.');
  });

  // Catches: a move that placed the new stop and then gave up on the old one; only the order of the two sends and a refusal between them shows it.
  it('when the old stop cannot be cancelled at once, the same move is asked again until it is, and the new stop is placed once', async () => {
    moveAnswers = ['place', spent, 'cancel'];
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950);
    await confirm('Confirm move');
    expect(note()?.textContent).toContain('Both rest now: the new stop loss at 2,950 and the old one at 2,900');
    expect(note()?.textContent).toContain('We are trying it again.');
    await pass(3_000);
    expect(signed).toEqual([`place:0xstop_loss:2950`, `cancel:0xstop_loss:2950`]);
    expect(new Set(moves.map((m) => m.triggerPrice))).toEqual(new Set(['2950']));
    expect(note()?.textContent).toBe('The venue holds your stop at 2,950.');
  });

  // Catches: two stops left resting after a half-finished move while the desk says the order stays where it was.
  it('when the old stop still cannot be cancelled, the note says both rest, and the next move goes out', async () => {
    moveAnswers = ['place', spent, spent, spent];
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950);
    await confirm('Confirm move');
    await pass(15_000);
    expect(signed).toEqual([`place:0xstop_loss:2950`]);
    expect(note()?.dataset.tone).toBe('bad');
    expect(note()?.textContent).toContain('Both rest now');
    expect(note()?.textContent).toContain('2,950');
    expect(note()?.textContent).toContain('2,900');
    expect(note()?.textContent).toContain(spent.message);
    moveAnswers = ['cancel'];
    await drag('stop', 2900, 2990);
    await confirm('Confirm move');
    expect(moves.at(-1)?.triggerPrice).toBe('2990');
    expect(note()?.textContent).toBe('The venue holds your stop at 2,990.');
  });

  // Catches: a note that both rest with no way to end it, one that hands on words meant for a program, a press that sends the same
  // refused cancel again, or one that takes the old stop off while the new one isn't there.
  it.each([
    ['long', 'sell', 2900, 2950],
    ['short', 'buy', 3100, 3050],
  ] as const)('of a %s whose old stop stays, one press takes it off, and only while the new one rests', async (side, closing, was, to) => {
    position = { ...position, side, markPrice: side === 'long' ? '3100' : '2900' };
    const stopAt = (price: number, id: string) =>
      ({ ...exit('stop_loss', String(price)), side: closing, remaining: '0.2', amount: '0.2', venueClientOrderId: id }) as VenueOrder;
    const kept = { code: 'trade.venue_stop_left_open', message: 'TEST place the new stop first, or send removesStop to take it off' };
    moveAnswers = ['place', kept, kept, kept];
    render([stopAt(was, '0xold')]);
    await drag('stop', was, to);
    await confirm('Confirm move');
    const both = `Both rest now: the new stop loss at ${displayAmount(String(to))} and the old one at ${displayAmount(String(was))}`;
    expect(note()?.textContent).toContain(both);
    expect(note()?.textContent).not.toContain('removesStop');
    const press = () => act(async () => void keyNamed(`Take off the one at ${displayAmount(String(was))}`)!.click());
    const resting = () => held.orders.map((o) => o.venueClientOrderId);

    // The exchange shows only the old one: it stays.
    await press();
    expect([cancels, resting()]).toEqual([[], ['0xold']]);
    expect(note()?.textContent).toContain('no longer rests, so the one at');

    await pass(15_000);
    moveAnswers = [kept];
    await drag('stop', was, to);
    await confirm('Confirm move');
    expect(note()?.textContent).toBe('An earlier move of it is still going on, so nothing was sent. Try again in a moment.');
    moveAnswers = ['place', kept, kept, kept];
    await drag('stop', was, to);
    await confirm('Confirm move');
    held.orders = [stopAt(was, '0xold'), stopAt(to, '0xnew')];
    answers = ['refused'];
    await press();
    expect(note()?.textContent).toContain('which could not be taken off. The reason: TEST no');
    await press();
    expect(cancels.map(({ intent, removesStop }) => [intent.orders?.[0]?.venueClientOrderId, removesStop])).toEqual([
      ['0xold', true],
      ['0xold', true],
    ]);
    expect(resting()).toEqual(['0xnew']);
    const done = `The venue holds your stop at ${displayAmount(String(to))}.`;
    expect(note()?.textContent).toBe(done);
    // The move itself was still trying: what it hears after this says nothing about the old one.
    await pass(15_000);
    expect(note()?.textContent).toBe(done);
  });

  // Catches: the old stop drawn again for a second or two between the venue's yes and the next read of the orders.
  // Catches: a stop line drawn where the trader dropped it while the venue still holds the old price.
  // Catches: "the venue holds your stop at 2,950" staying on the chart after that stop was cancelled or had closed the position.
  // Catches: a review of one market's stop staying open, and confirmable, over the next market the desk shows.
  it('the review closes when the desk shows another market, and nothing is sent', async () => {
    render([exit('stop_loss', '2900')]);
    await drag('stop', 2900, 2950);
    await pass(700);
    market = { ...market, symbol: 'OTHER-PERP' };
    render([exit('stop_loss', '2900')]);
    await pass(10);
    expect(review()).toBeNull();
    expect([moves, signed]).toEqual([[], []]);
  });

  // Catches: the new stop from the entry line keeping its own path that sends on letting go.
  // Catches: a second drag placing a second stop, under a new client id, while the first may still land.
  it('a new stop with no answer is held as unknown: the next drag asks for that same stop and never places a second', async () => {
    answers = ['unknown', 'accepted'];
    render([]);
    await drag('entry', 3000, 2900);
    await confirm('Confirm stop');
    expect(note()?.textContent).toContain('has not said whether your new stop at 2,900 rests');
    await drag('entry', 3000, 2800);
    await confirm('Confirm stop');
    expect(stops.map((s) => s.triggerPrice)).toEqual(['2900', '2900']);
    expect(new Set(stops.map((s) => s.clientOrderId)).size).toBe(1);
    expect(note()?.textContent).toContain('2,900');
    expect(note()?.textContent).toContain('nothing new was sent');
  });
});

describe('each exit line counts the size it closes, the same on the chart, while dragged and in the review (#16302)', () => {
  const sized = (role: 'stop_loss' | 'take_profit', price: string, remaining: string, side?: 'buy' | 'sell'): VenueOrder => ({
    ...exit(role, price),
    remaining,
    amount: remaining,
    ...(side ? { side } : {}),
  });
  const shown = (kind: 'stop' | 'target') => line(kind).dataset.net;

  // Catches: a stop or target resting for 0.1 of a 0.5 position valued on the chart, while dragged and in the review as if it closed all 0.5; the types allow any size and every other exit fixture rests for the whole position.
  it.each([
    ['long stop for part', 'long', 'stop', '0.1', 2900, 2950, '-10', '-5'],
    ['long target for part', 'long', 'target', '0.1', 3300, 3200, '30', '20'],
    ['long stop for all', 'long', 'stop', '0.5', 2900, 2950, '-50', '-25'],
    ['long target for all', 'long', 'target', '0.5', 3300, 3200, '150', '100'],
    ['long stop for more than is held', 'long', 'stop', '0.8', 2900, 2950, '-50', '-25'],
    ['short stop for part', 'short', 'stop', '0.1', 3100, 3050, '-10', '-5'],
    ['short target for part', 'short', 'target', '0.1', 2700, 2800, '30', '20'],
  ] as const)('%s', async (_, side, kind, size, was, next, resting, dragged) => {
    position = { ...position, side, markPrice: side === 'long' ? '3100' : '2900' };
    const closing = side === 'long' ? 'sell' : 'buy';
    render([sized(kind === 'stop' ? 'stop_loss' : 'take_profit', String(was), size, closing)]);
    expect(shown(kind)).toBe(resting);
    await drag(kind, was, next);
    expect(shown(kind)).toBe(dragged);
    const closes = size === '0.8' ? '0.5' : size;
    expect([value('size'), value('result')]).toEqual([closes, dragged]);
    expect(moves).toEqual([]);
  });

  // Catches: a partial exit charged all the opening fee, or none of it, or a size that can't be read shown as a figure; the other exit fixtures carry no fees.
  it('a part exit carries its share of the opening fee, and an exit of no readable size has no figure', () => {
    position = { ...position, entryPrice: '2000' };
    render([sized('stop_loss', '1900', '0.1')], { basis: { ...NO_FEES, openingFees: dec('0.1')!, closeFeeBps: dec('5')! } });
    expect(shown('stop')).toBe('-10.115');
    render([sized('stop_loss', '1900', '')]);
    expect(shown('stop')).toBe('');
  });

  // Catches: a closed trade's opening stop counted as the risk of a new trade at the same price and size, so R says 3 where it is 1.5; the stored key had no trade in it, and only a close and reopen shows it.
  it('R keeps the opening stop through one trade, and a trade opened again after flat counts its own', () => {
    const t = (iso: string) => `2026-12-19T${iso}:00.000Z`;
    const fill = (side: 'buy' | 'sell', at: string) =>
      ({ symbol: position.symbol, side, amount: '0.5', venueFee: '0', builderFee: '0', filledAt: t(at) }) as VenueFill;
    const basisOf = (fills: VenueFill[]) =>
      feeBasis(position, fills, { takerFeeBps: { known: true, value: '0' } }, { builder: { feeBps: '0' } } as VenueUp);
    const first = basisOf([fill('buy', '08:00')]);
    const again = basisOf([fill('buy', '08:00'), fill('sell', '08:30'), fill('buy', '09:00')]);
    const target = exit('take_profit', '3300');
    render([exit('stop_loss', '2900'), target], { basis: first });
    expect(line('target').dataset.r).toBe('3.00');
    render([exit('stop_loss', '2800'), target], { basis: first });
    expect(line('target').dataset.r).toBe('3.00');
    render([], { basis: first, at: null });
    render([exit('stop_loss', '2800'), target], { basis: first });
    expect(line('target').dataset.r).toBe('3.00');
    render([], { basis: first, at: null });
    render([exit('stop_loss', '2800'), target], { basis: again });
    expect(line('target').dataset.r).toBe('1.50');
    render([exit('stop_loss', '2800'), target], { basis: NO_FEES });
    expect(line('target').dataset.r).toBe('');
  });
});

describe('R never takes its risk from the order rows arrive in (#16302)', () => {
  const basis = { ...NO_FEES, trade: asOf } as FeeBasis;
  const stopAt = (price: string): VenueOrder => {
    const size = price.startsWith('2900') ? '0.1' : '0.4';
    return { ...exit('stop_loss', price), remaining: size, amount: size, venueClientOrderId: '0x' + price.padStart(32, '0') };
  };
  const read = (prices: string[], newDevice: boolean) => {
    render([], { basis, at: null });
    if (newDevice) window.localStorage.clear();
    render([...prices.map(stopAt), exit('take_profit', '3300')], { basis });
    expect([moves, signed]).toEqual([[], []]);
    return [line('target').dataset.net, line('target').dataset.r];
  };

  // Catches: two stops at different prices on a first read, where whichever row came first became the trade's risk, so the same trade showed 3.00R or 1.50R.
  it('two stops at different prices on a first read show the result and no R, in either order', () => {
    expect([read(['2900', '2800'], true), read(['2800', '2900'], true)]).toEqual([
      ['150', ''],
      ['150', ''],
    ]);
  });

  // Catches: a risk known from one stop lost when a second stop is added later in the same trade.
  // Catches: one price written two ways counted as two stops.
  // Catches: the stop left after one of two first-read stops goes being taken as the trade's opening risk.
  it('once a first read was unclear, the stop that is left later does not become the risk', () => {
    read(['2900', '2800'], true);
    const after = read(['2800'], false);
    read(['2800', '2900'], true);
    expect([after, read(['2800'], false)]).toEqual([
      ['150', ''],
      ['150', ''],
    ]);
  });
});

describe('fills at the same moment are put in the order the venue filled them (#16302)', () => {
  const at = (hh: string) => `2026-12-19T${hh}:00:00.000Z`;
  type Leg = [side: 'buy' | 'sell', amount: string, fee: string, before: string | null, hh: string];
  const fillsOf = (legs: Leg[]) =>
    legs.map(
      ([side, amount, venueFee, before, hh], i) =>
        ({
          fillId: String(501 + i * 10),
          symbol: position.symbol,
          side,
          amount,
          venueFee,
          builderFee: '0',
          filledAt: at(hh),
          ...(before === null ? {} : { positionBefore: before }),
        }) as VenueFill,
    );
  const basisOf = (legs: Leg[]) =>
    feeBasis({ ...position, entryPrice: '2000' }, fillsOf(legs), { takerFeeBps: { known: true, value: '5' } }, {
      builder: { feeBps: '0' },
    } as VenueUp);
  const seen = (b: FeeBasis) => (b.ok ? [b.trade, str(b.openingFees)] : [b.missing]);
  const both = (first: Leg, tied: [Leg, Leg]) => [seen(basisOf([first, ...tied])), seen(basisOf([first, tied[1], tied[0]]))];
  const opened: Leg = ['buy', '0.25', '0.1', '0', '08'];

  // Catches: a close and a reopen filled at the same moment walked by time alone, so the row order picked whether the old trade or a new one is open and which opening fee it carries.
  it('a close and a reopen at the same moment open a new trade, in either row order', () => {
    const tied: [Leg, Leg] = [
      ['sell', '0.25', '0.25', '0.25', '09'],
      ['buy', '0.5', '0.5', '0', '09'],
    ];
    expect(both(opened, tied)).toEqual([
      [at('09'), '0.5'],
      [at('09'), '0.5'],
    ]);
    position = { ...position, entryPrice: '2000' };
    render([{ ...exit('stop_loss', '1900'), remaining: '0.1', amount: '0.1' }], { basis: basisOf([opened, tied[1], tied[0]]) });
    expect(line('stop').dataset.net).toBe('-10.195');
  });

  // Catches: a fix that just puts the sell first, which breaks a scale-in followed by a part close at the same moment.
  it('a scale-in and a part close at the same moment keep the first trade and its share of fees, in either row order', () => {
    expect(
      both(opened, [
        ['buy', '0.5', '0.5', '0.25', '09'],
        ['sell', '0.25', '0.25', '0.75', '09'],
      ]),
    ).toEqual([
      [at('08'), '0.4'],
      [at('08'), '0.4'],
    ]);
  });

  // Catches: an order made up for same-moment fills the venue gave no position for, where the two orders give different trades.
  it('same-moment fills that the venue does not place in order leave the opening fees not known', () => {
    expect(
      both(opened, [
        ['sell', '0.25', '0.25', null, '09'],
        ['buy', '0.5', '0.5', null, '09'],
      ]),
    ).toEqual([['history'], ['history']]);
  });
});
