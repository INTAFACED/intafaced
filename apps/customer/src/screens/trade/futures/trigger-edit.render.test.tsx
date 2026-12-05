// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TriggerMoveRequest, VenueIntent, VenueOrder, VenueUp } from '../../../features/trade/venue-api';
import { OrdersTable, type RunAction } from '../../../features/trade/venue/VenueKit';
import { VenueEditOrder } from '../desk/VenueOrderChanges';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// J-derivatives-03 #1: a stop-loss rests on the venue as its trigger order. Open orders shows it armed with its
// trigger and source, and Edit moves its trigger, keeping it a trigger order: it never sends a plain limit replacement,
// which on a long's stop below the mark sells the position at once.
const moves: TriggerMoveRequest[] = [];
const signed: string[] = [];
const sent: VenueIntent[] = [];
const run: RunAction = (intent) => {
  sent.push(intent);
  return Promise.resolve({ kind: 'unknown', clientOrderId: null, nonce: '1' });
};
vi.mock('../../../features/protocol/venue-wallet/connect-wallet', async (original) => ({
  ...(await original<typeof import('../../../features/protocol/venue-wallet/connect-wallet')>()),
  useConnectWallet: () => async () => ({ ok: true }),
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    useVenueApi: () => ({
      moveTrigger: (input: TriggerMoveRequest) => {
        moves.push(input);
        return Promise.resolve({
          ok: true,
          data: { actionKey: `trigger-move:${input.owner}:${input.venueClientOrderId}:${input.triggerPrice}` },
        });
      },
    }),
  };
});
vi.mock('./VenueProtect', async (original) => {
  const real = await original<typeof import('./VenueProtect')>();
  return {
    ...real,
    useExitSigner: () => () => ({ signer: { role: 'owner', address: OWNER } }),
    useSignPrepared: () => (answer: { actionKey: string }) => {
      signed.push(answer.actionKey);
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
// What the venue reports for a long's stop-loss at 95 on the mark: a reduce-only market sell whose price is its worst
// fill (85.5), with the trigger beside it.
const stop = {
  venueOrderId: '1',
  venueClientOrderId: STOP,
  symbol: 'XEXB-PERP',
  side: 'sell',
  type: 'market',
  timeInForce: 'IOC',
  price: '85.5',
  amount: '0.1',
  filled: '0',
  remaining: '0.1',
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: true,
  trigger: { price: '95', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
} as VenueOrder;
const status = { venue: { displayName: 'TEST venue' }, test: true, movesTriggersInPlace: true } as VenueUp;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  moves.length = 0;
  signed.length = 0;
  sent.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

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
        <OrdersTable
          orders={{ venueId: 'test', value: [stop], asOf: '2026-12-02T00:00:00.000Z' }}
          test
          cancelled={[]}
          onCancel={() => {}}
          onEdit={() => {}}
        />,
      ),
    );
    const row = document.body.querySelector(`[data-client-order-id="${STOP}"]`)!;
    expect(row.querySelector('[data-cell="type"]')?.textContent).toBe('Stop loss: armed, triggers at 95 on the mark price');
  });

  it('Edit shows its trigger, and moving it keeps it a trigger order on the venue', async () => {
    let done = 0;
    await act(async () =>
      root.render(
        <VenueEditOrder order={stop} market={null} status={status} owner={OWNER} run={run} onDone={() => done++} onClose={() => {}} />,
      ),
    );
    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Trigger price"]');
    expect(input?.value).toBe('95');
    await type('Trigger price', '96');
    await act(async () => void button('Move trigger')?.click());

    // One move of the same order's trigger, signed once; no cancel-and-replace with a plain order.
    expect(moves).toEqual([
      { owner: OWNER, symbol: 'XEXB-PERP', venueClientOrderId: STOP, triggerPrice: '96', signer: { role: 'owner', address: OWNER } },
    ]);
    expect(signed).toEqual([`trigger-move:${OWNER}:${STOP}:96`]);
    expect(sent).toEqual([]);
    expect(document.body.querySelector('[data-testid="trigger-edit-note"]')?.textContent).toBe('The venue holds your stop at 96.');
    expect(done).toBe(1);
  });

  it('on a venue that moves no trigger in place, Edit says so and sends nothing', async () => {
    await act(async () =>
      root.render(
        <VenueEditOrder
          order={stop}
          market={null}
          status={{ ...status, movesTriggersInPlace: false }}
          owner={OWNER}
          run={run}
          onDone={() => {}}
          onClose={() => {}}
        />,
      ),
    );
    expect(button('Move trigger')?.disabled).toBe(true);
    expect(document.body.textContent).toContain('This venue doesn’t move a resting stop or target in place');
    expect(moves).toEqual([]);
  });
});
