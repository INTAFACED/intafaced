// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TriggerMoveRequest, VenueIntent, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { OrdersTable, type RunAction } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { VenueEditOrder } from '../desk/VenueOrderChanges';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const moves: TriggerMoveRequest[] = [];
const signed: string[] = [];
let placesAnew = false;
let unanswered = 0;
let notCancelled = false;
const sent: VenueIntent[] = [];
const run: RunAction = (intent) => {
  sent.push(intent);
  return Promise.resolve({ kind: 'unknown', clientOrderId: null, nonce: '1' });
};
const asOf = '2026-12-02T00:00:00.000Z';
const held = { orders: [] as VenueOrder[] };
const triggerApi = {
  positions: () => Promise.resolve({ ok: true, data: { asOf, value: [position] } }),
  openOrders: () => Promise.resolve({ ok: true, data: { asOf, value: held.orders } }),
  moveTrigger: (input: TriggerMoveRequest) => {
    moves.push(input);
    if (notCancelled && moves.length > 1)
      return Promise.resolve({ ok: false, reason: 'refused', message: 'TEST no reads now', code: 'venue_down' });
    const key = `trigger-move:${input.owner}:${input.venueClientOrderId}:${input.triggerPrice}`;
    const data = !placesAnew
      ? { actionKey: key, does: 'move', next: 'done' }
      : moves.length === 1
        ? { actionKey: key, does: 'place', next: 'call_again' }
        : { actionKey: `trigger-move:cancel:${key.slice('trigger-move:'.length)}`, does: 'cancel', next: 'done' };
    return Promise.resolve({ ok: true, data });
  },
};
vi.mock('./VenueProtect', async (original) => {
  const real = await original<typeof import('./VenueProtect')>();
  return {
    ...real,
    useExitSigner: () => () => ({ signer: { role: 'owner', address: OWNER } }),
    useSignPrepared: () => (answer: { actionKey: string }) => {
      signed.push(answer.actionKey);
      if (unanswered-- > 0) return Promise.resolve({ kind: 'unknown', clientOrderId: null, nonce: '1' });
      return Promise.resolve({
        kind: 'outcome',
        reused: false,
        clientOrderId: null,
        nonce: '1',
        outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: new Date() },
      });
    },
  };
});

const OWNER = '0x1111111111111111111111111111111111111111';
const STOP = '0xaaaa0000000000000000000000000001';
let stop: VenueOrder;
let position: VenuePosition;
beforeAll(async () => {
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const resting = recorded.orders.find((order) => order.trigger?.role === 'stop_loss')!;
  stop = {
    ...resting,
    venueClientOrderId: STOP,
    symbol: 'XEXB-PERP',
    side: 'sell',
    amount: '0.1',
    filled: '0',
    remaining: '0.1',
    status: 'open',
    trigger: { ...resting.trigger!, price: '95', source: 'mark', state: 'waiting' },
  };
  position = { ...recorded.positions[0]!, symbol: 'XEXB-PERP', side: 'long', size: '0.1', markPrice: '105' };
});
const market = { symbol: 'XEXB-PERP', baseAsset: 'XEXB', quoteAsset: 'USDC', tickSize: '0.1' } as VenueMarket;
const status = { venue: { displayName: 'TEST venue' }, test: true, movesTriggersInPlace: true } as VenueUp;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  held.orders = [stop];
  moves.length = 0;
  placesAnew = false;
  unanswered = 0;
  notCancelled = false;
  signed.length = 0;
  sent.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const review = () => document.body.querySelector<HTMLElement>('[data-testid="exit-line-review"]');
async function moveAndConfirm() {
  await act(async () => button('Move trigger')!.click());
  await pass(700);
  await act(async () => button('Confirm move')!.click());
  await pass(10);
}

const button = (name: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name);
async function type(label: string, value: string) {
  const input = document.body.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('a stop-loss resting on the venue', () => {
  it('Open orders shows it armed with its trigger and source, not as a market order', async () => {
    await act(async () =>
      root.render(
        <OrdersTable orders={{ venueId: 'test', value: [stop], asOf: '2026-12-02T00:00:00.000Z' }} onCancel={() => {}} onEdit={() => {}} />,
      ),
    );
    const row = document.body.querySelector(`[data-client-order-id="${STOP}"]`)!;
    expect(row.querySelector('[data-cell="type"]')?.textContent).toBe('Stop loss at 95: armed (mark price)');
  });

  // Catches: a stop the venue holds behind an order that hasn't filled read as armed, or offered a move the venue has no answer for.
  it('one that waits for its order is not called armed, and can only be cancelled', async () => {
    const waits = { ...stop, waitsForEntry: true };
    const orders = { venueId: 'test', value: [waits], asOf: '2026-12-02T00:00:00.000Z' };
    await act(async () => root.render(<OrdersTable orders={orders} onCancel={() => {}} onEdit={() => {}} />));
    const row = document.body.querySelector(`[data-client-order-id="${STOP}"]`)!;
    expect(row.querySelector('[data-cell="type"]')?.textContent).toBe(
      'Stop loss at 95: not armed, waits for its order to fill (mark price)',
    );
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancel']);
  });

  // Catches: a cancelled stop still read as armed among the finished orders; the venue keeps its trigger as waiting, so only the words show it.
  it('Finished orders never call a cancelled stop armed', () => {
    act(() => root.render(<OrdersTable orders={null} finished={[{ ...stop, status: 'canceled' }]} onCancel={() => {}} />));
    const words = document.body.querySelector(`[data-client-order-id="${STOP}"] [data-cell="type"]`)?.textContent;
    expect(words).toBe('Stop loss at 95: no longer armed (mark price)');
  });

  it('Edit shows its trigger, and moving it keeps it a trigger order on the venue', async () => {
    let done = 0;
    await act(async () =>
      root.render(
        <TestVenueProvider api={triggerApi}>
          <VenueEditOrder order={stop} market={market} status={status} owner={OWNER} run={run} onDone={() => done++} onClose={() => {}} />
        </TestVenueProvider>,
      ),
    );
    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Trigger price"]');
    expect(input?.value).toBe('95');
    await type('Trigger price', '96');
    await act(async () => void button('Move trigger')?.click());
    await pass(5_000);
    expect(moves).toEqual([]);
    expect(review()?.querySelector('[data-line="from"]')?.getAttribute('data-value')).toBe('95');
    expect(review()?.querySelector('[data-line="to"]')?.getAttribute('data-value')).toBe('96');
    expect(review()?.querySelector('[data-line="result"]')).toBeNull();
    await act(async () => button('Confirm move')!.click());
    await pass(10);

    expect(moves).toEqual([
      { owner: OWNER, symbol: 'XEXB-PERP', venueClientOrderId: STOP, triggerPrice: '96', signer: { role: 'owner', address: OWNER } },
    ]);
    expect(signed).toEqual([`trigger-move:${OWNER}:${STOP}:96`]);
    expect(sent).toEqual([]);
    expect(document.body.querySelector('[data-testid="trigger-edit-note"]')?.textContent).toBe('The venue holds your stop at 96.');
    // Catches: "armed at 95" above "holds your stop at 96" in one window (#16702), while the order list still reads the old price.
    const said = document.body.querySelector('[role="alertdialog"]')?.textContent;
    expect(said).toContain('armed at 96 on the mark price');
    expect(said).not.toContain('95');
    expect(done).toBe(1);
  });

  it('on a venue that moves no trigger in place, Edit places the new trigger order, then cancels the old one, each signed', async () => {
    placesAnew = true;
    await act(async () =>
      root.render(
        <TestVenueProvider api={triggerApi}>
          <VenueEditOrder
            order={stop}
            market={market}
            status={{ ...status, movesTriggersInPlace: false }}
            owner={OWNER}
            run={run}
            onDone={() => {}}
            onClose={() => {}}
          />
        </TestVenueProvider>,
      ),
    );
    expect(document.body.textContent).not.toContain('doesn’t move a resting stop or target in place');
    await type('Trigger price', '96');
    expect(button('Move trigger')?.disabled).toBe(false);
    await moveAndConfirm();
    expect(moves).toHaveLength(2);
    expect(signed).toEqual([`trigger-move:${OWNER}:${STOP}:96`, `trigger-move:cancel:${OWNER}:${STOP}:96`]);
    expect(sent).toEqual([]);
    expect(document.body.querySelector('[data-testid="trigger-edit-note"]')?.textContent).toBe('The venue holds your stop at 96.');
  });

  // Catches: Edit saying the order stays where it was while the venue holds both the new stop and the old one.
  it('when the old stop cannot be cancelled, Edit says that both rest', async () => {
    {
      placesAnew = notCancelled = true;
      await act(async () =>
        root.render(
          <TestVenueProvider api={triggerApi}>
            <VenueEditOrder order={stop} market={market} status={status} owner={OWNER} run={run} onDone={() => {}} onClose={() => {}} />
          </TestVenueProvider>,
        ),
      );
      await type('Trigger price', '96');
      await moveAndConfirm();
      await pass(15_000);
      expect(signed).toEqual([`trigger-move:${OWNER}:${STOP}:96`]);
      const note = document.body.querySelector('[data-testid="trigger-edit-note"]')?.textContent;
      expect(note).toContain('Both rest now');
      expect([note?.includes('96'), note?.includes('95')]).toEqual([true, true]);
    }
  });

  // Catches: an unanswered move worded as refused, and Edit signing a move to another price while the first can still land.
  it('a move with no answer is said to be unknown, and another price is not sent until it is answered', async () => {
    unanswered = 2;
    await act(async () =>
      root.render(
        <TestVenueProvider api={triggerApi}>
          <VenueEditOrder order={stop} market={market} status={status} owner={OWNER} run={run} onDone={() => {}} onClose={() => {}} />
        </TestVenueProvider>,
      ),
    );
    await type('Trigger price', '96');
    await moveAndConfirm();
    const note = () => document.body.querySelector('[data-testid="trigger-edit-note"]')?.textContent;
    expect(note()).toContain('has not said whether your stop loss moved to 96');
    await type('Trigger price', '97');
    await moveAndConfirm();
    expect(moves.map((m) => m.triggerPrice)).toEqual(['96', '96']);
    expect(note()).toContain('moved to 96');
    await moveAndConfirm();
    expect(moves.map((m) => m.triggerPrice)).toEqual(['96', '96', '96', '97']);
    expect(note()).toBe('The venue holds your stop at 97.');
  });

  // Catches: a trigger moved while the desk holds no facts of its market, so the review could not say what it costs.
  it('with the market not read, or the order gone since, says so and sends nothing', async () => {
    const edit = (of: VenueMarket | null) => (
      <TestVenueProvider api={triggerApi}>
        <VenueEditOrder order={stop} market={of} status={status} owner={OWNER} run={run} onDone={() => {}} onClose={() => {}} />
      </TestVenueProvider>
    );
    const note = () => document.body.querySelector('[data-testid="trigger-edit-note"]')?.textContent;
    await act(async () => root.render(edit(null)));
    await type('Trigger price', '96');
    await act(async () => button('Move trigger')!.click());
    expect(note()).toContain('XEXB-PERP is not among the markets read from the venue now, so nothing was sent.');
    await act(async () => root.render(edit(market)));
    held.orders = [];
    await act(async () => button('Move trigger')!.click());
    expect(note()).toBe('That order no longer waits on the venue, so nothing was sent.');
    expect([review(), moves]).toEqual([null, []]);
  });
});
