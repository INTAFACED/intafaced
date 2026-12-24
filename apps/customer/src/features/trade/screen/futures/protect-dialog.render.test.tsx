// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProtectionView, VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { exitSignatures } from './unanswered-exits';
import { ProtectDialog } from './VenueProtect';
import { authoredRefusal } from '../../../../shared/api';
import { TestVenueProvider } from '../../venue/venue.testkit';
import type { WaitedOrder } from '../../venue/waited-order';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let turn = 0;
let OWNER = '';

const createProtection = vi.fn();
const markets = vi.fn();
const submit = vi.fn();
const walletSign = vi.fn();
const reloadProtections = vi.fn();
const mockProtections = { list: [] as ProtectionView[] };
const asOf = '2026-12-04T00:00:00.000Z';
const EXPIRES = Date.parse(asOf) + 2 * 24 * 60 * 60_000;
const held = { position: null as VenuePosition | null, orders: [] as VenueOrder[], back: null as VenueOrder | null, backAt: asOf };
const read = <T,>(value: T) => Promise.resolve({ ok: true, data: { asOf, value } });
const cancelProtection = vi.fn();
const revokeProtectionAgent = vi.fn();
const api = {
  createProtection,
  submit,
  markets,
  cancelProtection,
  revokeProtectionAgent,
  positions: () => read(held.position ? [held.position] : []),
  openOrders: () => read(held.orders),
  orderByClientId: () => Promise.resolve({ ok: true, data: { asOf: held.backAt, value: held.back } }),
  protections: () => Promise.resolve({ ok: true, data: { protections: mockProtections.list } }),
  protectionAgent: () =>
    Promise.resolve({
      ok: true,
      data: { agentAddress: OWNER, agentName: 'protections', approved: true, validUntil: null, otherUses: 2, waitingExits: 1 },
    }),
};

const MARKET: VenueMarket = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  baseAsset: 'ETH',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '0.1',
  lotSize: '0.01',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '2600' },
  funding: { known: false },
  triggerSources: ['mark'],
};

const POSITION: VenuePosition = {
  symbol: 'ETH-PERP',
  side: 'long',
  size: '0.3',
  entryPrice: '3001',
  markPrice: '2600',
  marginMode: 'isolated',
  leverageBps: 30000,
  margin: '300.1',
  maintenanceMargin: { known: true, value: '4.5015' },
  liquidationPrice: { known: true, value: '2015.67' },
  unrealisedPnl: '-120.3',
};

const ARMED_STOP: ProtectionView = {
  id: 'prot-stop-1',
  role: 'stop_loss',
  symbol: 'ETH-PERP',
  kind: 'stop_loss',
  side: 'sell',
  quantity: '0.3',
  triggerSource: 'mark',
  triggerPrice: '2300',
  limitPrice: null,
  trailingDistance: null,
  currentTrigger: null,
  restsOn: 'venue',
  status: 'armed',
  label: 'Rests on TEST Venue as its trigger order.',
  actionKey: 'protection:stop-2300',
  clientOrderId: 'prot-client-1',
  venueClientOrderId: '0x01',
  parentClientOrderId: null,
  agentPermission: null,
  venueOrderId: 'ord-1',
  failure: null,
  cancelReason: null,
  placedAt: '2026-12-05T10:40:16.000Z',
};

let restingStop: VenueOrder;
beforeAll(async () => {
  const { orders } = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  restingStop = orders.find((order) => order.trigger?.role === 'stop_loss')!;
});
const stopOrder = (remaining: string, id = '0x01', price = '2300'): VenueOrder => ({
  ...restingStop,
  venueClientOrderId: id,
  symbol: 'ETH-PERP',
  side: 'sell',
  amount: remaining,
  filled: '0',
  remaining,
  status: 'open',
  trigger: { ...restingStop.trigger!, price, source: 'mark', state: 'waiting' },
});

const preparedVenueProtection = (actionKey: string) => ({
  ok: true as const,
  data: {
    restsOn: 'venue' as const,
    actionKey,
    prepared: {
      digest: `0x${'ab'.repeat(32)}`,
      typedData: {
        domain: { name: 'TestVenue', version: '1', chainId: 84532 },
        types: { Order: [{ name: 'symbol', type: 'string' }] },
        primaryType: 'Order',
        message: { symbol: 'ETH-PERP' },
      },
      signer: { role: 'owner' as const, address: OWNER },
      venueClientOrderId: '0x01',
      nonce: 1,
      expiresAtMs: EXPIRES,
    },
  },
});

const acceptedSubmit = () => ({
  ok: true as const,
  data: { outcome: { definite: true as const, accepted: true as const, order: { status: 'open' as const } } },
});

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const flush = () => pass(10);
const confirm = async (name: string) => {
  await flush();
  await pass(700);
  await act(async () => buttonByText(name).click());
  await flush();
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(asOf) });
  exitSignatures.clear();
  localStorage.clear();
  turn += 1;
  OWNER = `0x${String(turn).padStart(40, '1')}`;
  mockProtections.list = [ARMED_STOP];
  Object.assign(held, { position: POSITION, orders: [stopOrder('0.3')], back: null, backAt: asOf });
  createProtection.mockReset();
  submit.mockReset();
  cancelProtection.mockReset();
  revokeProtectionAgent.mockReset();
  markets.mockReset().mockResolvedValue({ ok: true, data: { venueId: 'test', value: [MARKET], asOf: '2026-12-04T00:00:00Z' } });
  walletSign.mockReset().mockResolvedValue({ status: 'signed', signature: '0xsig' });
  reloadProtections.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const buttonByText = (text: string) => {
  const found = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`button "${text}" not found`);
  return found;
};

const inputByLabel = (label: string) => {
  const found = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!found) throw new Error(`input "${label}" not found`);
  return found;
};

describe('ProtectDialog moving a stop to the wrong side of the mark', () => {
  function renderDialog(run: RunAction) {
    act(() => {
      root.render(
        <TestVenueProvider
          api={api}
          wallet={{ sign: walletSign }}
          read={() => ({
            data: { protections: mockProtections.list },
            failure: null,
            reload: reloadProtections,
          })}
        >
          <ProtectDialog
            market={MARKET}
            position={POSITION}
            side="long"
            owner={OWNER}
            venueName="TEST Venue"
            run={run}
            onClose={() => undefined}
          />
        </TestVenueProvider>,
      );
    });
  }

  it('cancels nothing when the mark cannot be read to check the new trigger', async () => {
    const run = vi.fn<RunAction>();
    markets.mockResolvedValueOnce({ ok: false, message: 'TEST venue did not answer', code: 'trade.venue_unavailable' });
    renderDialog(run);
    act(() => {
      setInput(inputByLabel('New trigger price'), '2400');
    });
    await act(async () => {
      buttonByText('Move').click();
    });
    await flush();

    expect(run).not.toHaveBeenCalled();
    expect(createProtection).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="protection-refusal"]')?.textContent).toContain(
      'The mark price could not be read to check the new trigger: TEST venue did not answer. Nothing was cancelled: your stop loss at 2300 still rests.',
    );
  });
});

describe('ProtectDialog moving a stop places the new one before cancelling the old', () => {
  const acceptedRun = (): ActionResult => ({
    kind: 'outcome',
    outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: '2026-12-05T00:00:00Z' },
    reused: false,
    clientOrderId: null,
    nonce: '1',
  });

  async function renderAndMove(run: RunAction, to: string, position: VenuePosition = POSITION) {
    held.position = position;
    act(() => {
      root.render(
        <TestVenueProvider
          api={api}
          wallet={{ sign: walletSign }}
          read={() => ({
            data: { protections: mockProtections.list },
            failure: null,
            reload: reloadProtections,
          })}
        >
          <ProtectDialog
            market={MARKET}
            position={position}
            side="long"
            owner={OWNER}
            venueName="TEST Venue"
            run={run}
            onClose={() => undefined}
          />
        </TestVenueProvider>,
      );
    });
    act(() => {
      setInput(inputByLabel('New trigger price'), to);
    });
    await act(async () => {
      buttonByText('Move').click();
    });
    await confirm('Confirm move');
  }

  it('submits the new stop before it cancels the old one', async () => {
    const order: string[] = [];
    const run = vi.fn<RunAction>(async () => {
      order.push('cancel');
      return acceptedRun();
    });
    createProtection.mockResolvedValueOnce(preparedVenueProtection('protection:stop-2400'));
    submit.mockImplementationOnce(async () => {
      order.push('place');
      return acceptedSubmit();
    });
    await renderAndMove(run, '2400');
    await flush();

    expect(order).toEqual(['place', 'cancel']);
    expect(createProtection.mock.calls[0]?.[0]).toMatchObject({
      kind: 'stop_loss',
      triggerPrice: '2400',
      quantity: '0.3',
      side: 'sell',
      replaces: '0x01',
    });
    // The new one is named, so that our service can hold the old one against what rested before it.
    expect(run).toHaveBeenCalledWith(
      { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'protection:stop-2300' },
      { replacedBy: '0x01' },
    );
    expect(host.querySelector('[data-testid="protection-refusal"]')).toBeNull();
  });

  // Catches: Move refused on every target or stop that has a limit price, for want of the price it must send, and a limit target judged as if it were a stop.

  it('cancels nothing when the venue refuses the new stop, and says the old stop still rests', async () => {
    const run = vi.fn<RunAction>();
    createProtection.mockResolvedValueOnce(preparedVenueProtection('protection:stop-2400'));
    submit.mockResolvedValueOnce({
      ok: true,
      data: { outcome: { definite: true, accepted: false, refusal: { code: 'venue_rejected', detail: 'TEST rejected' } } },
    });
    await renderAndMove(run, '2400');
    await flush();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    const refusal = host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? '';
    expect(refusal).toContain('The new stop loss at 2400 was not placed');
    expect(refusal).toContain('Nothing was cancelled: your stop loss at 2300 still rests.');
  });

  it('says both stops rest when the new one is placed and the old one is not cancelled', async () => {
    const run = vi.fn<RunAction>(async (): Promise<ActionResult> => ({
      kind: 'outcome',
      outcome: {
        definite: true,
        accepted: false,
        refusal: { venueId: 'test', code: 'venue_rejected', detail: 'TEST rejected' },
        asOf: '2026-12-05T00:00:00Z',
      },
      reused: false,
      clientOrderId: null,
      nonce: '2',
    }));
    createProtection.mockResolvedValueOnce(preparedVenueProtection('protection:stop-2400'));
    submit.mockResolvedValueOnce(acceptedSubmit());
    await renderAndMove(run, '2400');
    await flush();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? '').toContain(
      'The new stop loss at 2400 rests, and the old one at 2300 was not cancelled',
    );
    expect(host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? '').toContain(
      'Both rest on the venue until you cancel the one at 2300.',
    );
  });
});

describe('nothing on Exit orders is sent before its one review', () => {
  const accepted: ActionResult = {
    kind: 'outcome',
    outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf },
    reused: false,
    clientOrderId: null,
    nonce: '1',
  };
  const run = vi.fn<RunAction>();
  const show = () =>
    act(() =>
      root.render(
        <TestVenueProvider
          api={api}
          wallet={{ sign: walletSign }}
          read={(_load: unknown, key: string) => ({
            data: key.startsWith('protection-agent:')
              ? { owner: OWNER, agentAddress: null, approved: true, validUntil: null }
              : { protections: mockProtections.list },
            failure: null,
            reload: reloadProtections,
          })}
        >
          <ProtectDialog
            market={MARKET}
            position={POSITION}
            side="long"
            owner={OWNER}
            venueName="TEST Venue"
            run={run}
            onClose={() => undefined}
          />
        </TestVenueProvider>,
      ),
    );
  const press = (name: string) => act(async () => buttonByText(name).click());
  const type = (label: string, value: string) => act(() => setInput(inputByLabel(label), value));
  const line = (review: string, name: string) =>
    host.querySelector(`[data-testid="${review}"] [data-line="${name}"]`)?.getAttribute('data-value');
  const refusals = () => [...host.querySelectorAll('[data-testid="protection-refusal"]')].map((el) => el.textContent);
  const armStop = async (price: string) => {
    await press('Stop loss');
    type('Trigger price', price);
    await press('Arm exit order');
    await flush();
  };
  const ids = () => createProtection.mock.calls.map(([asked]) => (asked as { clientOrderId: string }).clientOrderId);

  beforeEach(() => {
    run.mockReset().mockResolvedValue(accepted);
    submit.mockResolvedValue(acceptedSubmit());
    createProtection.mockImplementation((asked: { clientOrderId: string }) =>
      Promise.resolve(preparedVenueProtection(`protection:${asked.clientOrderId}`)),
    );
  });

  // Catches: Arm, Move or Cancel signing on the press itself.

  // Catches: a stop behind the liquidation armed or moved here as if it protected; this window has reviews of its own.
  it('a stop the liquidation comes before says so in the review of a new one and of a moved one', async () => {
    const says = (review: string) => host.querySelector(`[data-testid="${review}"] [data-testid="late-stop"]`)?.textContent ?? null;
    held.position = { ...POSITION, liquidationPrice: { known: true, value: '2000' } };
    show();
    await armStop('1900');
    expect(says('protect-arm-review')).toContain('1,900 is at or below the estimated liquidation price, 2,000');
    expect(says('protect-arm-review'), 'what it can cost').toContain('You can then lose all the margin behind it');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="protect-arm-review"] [data-autofocus]')!.click());
    await armStop('2100');
    expect(says('protect-arm-review')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="protect-arm-review"] [data-autofocus]')!.click());
    type('New trigger price', '1900');
    await press('Move');
    await flush();
    expect(says('protect-move-review')).toContain('1,900 is at or below the estimated liquidation price, 2,000');
  });

  // Catches: a stop armed for the size that was reviewed after the position was partly closed.
  it('a position that changed since the review is shown again, and only the second Confirm sends', async () => {
    show();
    await armStop('2400');
    held.position = { ...POSITION, size: '0.1' };
    await confirm('Confirm exit order');
    expect(createProtection).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="send-review-changed"]')).not.toBeNull();
    expect(line('protect-arm-review', 'position')).toBe('0.1');
    held.position = { ...POSITION, size: '0.1', liquidationPrice: { known: true, value: '2450' } };
    await confirm('Confirm exit order');
    expect(createProtection, 'the liquidation moved past the stop').not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="protect-arm-review"] [data-testid="late-stop"]')).not.toBeNull();
    await confirm('Confirm exit order');
    expect(createProtection).toHaveBeenCalledTimes(1);
  });

  // Catches: a new or moved stop signed after the price went through it, because neither the position nor the order changed.
  it('a stop the price passed since its review opened is not sent, new or moved, and one already passed opens no review', async () => {
    show();
    await armStop('2700');
    expect(host.querySelector('[data-testid="protect-arm-review"]')).toBeNull();
    expect(refusals().join()).toContain('so a stop loss at 2,700 would fire at once. It has to be below the mark. Nothing was sent.');
    await armStop('2400');
    held.position = { ...POSITION, markPrice: '2390' };
    await confirm('Confirm exit order');
    expect(host.querySelector('[data-testid="send-review-problem"]')?.textContent).toContain('The mark price is 2,390 now');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="protect-arm-review"] [data-autofocus]')!.click());
    type('New trigger price', '2400');
    await press('Move');
    await flush();
    markets.mockResolvedValue({ ok: true, data: { asOf, value: [{ ...MARKET, mark: { known: true, value: '2390' } }] } });
    await confirm('Confirm move');
    expect(host.querySelector('[data-testid="send-review-problem"]')?.textContent).toContain('(now 2390)');
    expect([createProtection, submit, walletSign, run].map((sent) => sent.mock.calls.length)).toEqual([0, 0, 0, 0]);
  });

  // Catches: the last stop of an open position cancelled with nothing saying so, and the service told to allow that when no review said it.
  it('cancelling a stop says plainly when the position is left with no stop, or with one on only part of it', async () => {
    const warning = () => host.querySelector<HTMLElement>('[data-testid="leaves-less-stop"]');
    const cancel = async () => {
      show();
      await press('Cancel');
      await flush();
    };
    await cancel();
    expect(warning()?.textContent).toBe('This leaves your long position of 0.3 ETH with no stop.');
    expect(warning()?.getAttribute('role')).toBe('alert');
    held.orders = [stopOrder('0.3'), stopOrder('0.1', '0x02', '2200')];
    await confirm('Confirm cancel');
    expect(run).not.toHaveBeenCalled();
    expect(warning()?.textContent).toBe('This leaves your long position of 0.3 ETH with a stop on only 0.1 ETH of it.');
    await confirm('Confirm cancel');
    expect(run).toHaveBeenLastCalledWith(
      { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'protection:stop-2300' },
      { removesStop: true },
    );

    held.orders = [stopOrder('0.3'), stopOrder('0.3', '0x02', '2200')];
    await cancel();
    expect(warning()).toBeNull();
    await confirm('Confirm cancel');
    expect(run).toHaveBeenLastCalledWith({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'protection:stop-2300' }, {});
  });

  // Catches: a stop that never got as far as something to sign described as an order to go and look for.
  it('a stop whose preparation got no answer says that nothing was sent, new or moved', async () => {
    createProtection.mockResolvedValue(authoredRefusal('uncertain', { key: 'gatewayUncertain' }));
    show();
    await armStop('2400');
    await confirm('Confirm exit order');
    expect(refusals()).toEqual([expect.stringContaining('nothing was sent')]);
    type('New trigger price', '2400');
    await press('Move');
    await confirm('Confirm move');
    expect(refusals().at(-1)).toContain(
      'nothing was sent. Try again in a moment. Nothing was cancelled: your stop loss at 2300 still rests.',
    );
    expect([submit, walletSign, run].map((sent) => sent.mock.calls.length)).toEqual([0, 0, 0]);
  });

  // Catches: a second stop placed under a new id because the first got no answer.
  it('a stop with no answer is asked for again under the same id, and another stop waits until the venue has answered', async () => {
    submit.mockResolvedValue({ ok: false, reason: 'uncertain', message: 'TEST no answer' });
    show();
    await armStop('2400');
    await confirm('Confirm exit order');
    await armStop('2410');
    expect(host.querySelector('[data-testid="protect-arm-review"]')).toBeNull();
    expect(refusals()[0]).toContain('The venue has not said whether your stop loss at 2,400 rests, so nothing new was sent.');
    await armStop('2400');
    await confirm('Confirm exit order');
    expect(new Set(ids()).size).toBe(1);
    expect(walletSign).toHaveBeenCalledTimes(1);

    held.back = stopOrder('0.3', '0x02', '2400');
    await armStop('2410');
    expect(refusals()[0]).toContain('Your earlier stop loss at 2,400 rests on the venue after all, so nothing new was sent.');
    submit.mockResolvedValue(acceptedSubmit());
    await armStop('2410');
    await confirm('Confirm exit order');
    expect(new Set(ids()).size).toBe(2);
  });

  // Catches: a second stop sent under a new id while the venue can still take the first one, or a stop that got lost blocking every other one for good.

  // Catches: a move with no answer worded "not placed", and the old stop cancelled while nobody knows whether the new one rests.
  it('a move with no answer is said to be unknown and cancels nothing', async () => {
    submit.mockResolvedValue({ ok: false, reason: 'uncertain', message: 'TEST no answer' });
    show();
    type('New trigger price', '2400');
    await press('Move');
    await confirm('Confirm move');
    expect(refusals()[0]).toContain('The venue has not said whether the new stop loss at 2400 rests. Nothing was cancelled');
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: the old stop called kept or cancelled when nobody knows, so a trader may hold two or think there is one.

  // Catches: taking back the engine's permission cancelling every stop it runs, on one press and without a word.
  it('revoking the agent permission names the stops it ends before anything is revoked', async () => {
    mockProtections.list = [
      { ...ARMED_STOP, id: 'eng-1', kind: 'trailing_stop', restsOn: 'engine', actionKey: null, venueClientOrderId: null },
    ];
    held.orders = [];
    revokeProtectionAgent.mockResolvedValue({ ok: true, data: { revoke: null } });
    show();
    await press('Trailing stop');
    await press('Revoke the agent permission');
    await flush();
    const review = host.querySelector<HTMLElement>('[data-testid="protect-revoke-review"]');
    expect(review?.textContent).toContain('Our engine runs 1 exit order under this permission. Revoking cancels it.');
    expect(review?.textContent).toContain('This leaves your long position of 0.3 ETH-PERP with no stop.');
    expect(review?.textContent).toContain('The same permission runs 2 conditional orders on your coins. Revoking cancels them too.');
    expect(review?.textContent).toContain(
      '1 stop or target waits for its order to fill. Without this permission our engine doesn’t set it',
    );
    expect(revokeProtectionAgent).not.toHaveBeenCalled();
    await confirm('Confirm revoke');
    expect(revokeProtectionAgent).toHaveBeenCalledTimes(1);
  });
});

describe('a stop from a typed line is the one stop of the position afterwards', () => {
  const answered = (accepted: boolean): ActionResult => ({
    kind: 'outcome',
    outcome: accepted
      ? { definite: true, accepted, venueRef: null, order: null, asOf }
      : { definite: true, accepted, refusal: { venueId: 'test', code: 'venue_rejected', detail: 'TEST rejected.' }, asOf },
    reused: false,
    clientOrderId: null,
    nonce: '1',
  });
  const steps: string[] = [];
  const run = vi.fn<RunAction>();
  const leaves = (key: string) => {
    steps.push(`cancel ${key}`);
    held.orders = held.orders.filter((o) => `key:${o.venueClientOrderId}` !== key);
    return answered(true);
  };
  /** A position of 0.83 with the stops it had, each `[id, size, price]`. */
  const holds = (...stops: [id: string, size: string, price: string][]) => {
    held.position = { ...POSITION, size: '0.83' };
    held.orders = stops.map(([id, size, price]) => stopOrder(size, id, price));
    mockProtections.list = stops.map(([id, quantity, triggerPrice]) => ({
      ...ARMED_STOP,
      id: `prot-${id}`,
      quantity,
      triggerPrice,
      venueClientOrderId: id,
      actionKey: `key:${id}`,
    }));
  };
  const typed = async (price: string, waited?: WaitedOrder, beside?: boolean) => {
    act(() =>
      root.render(
        <TestVenueProvider
          api={api}
          wallet={{ sign: walletSign }}
          read={() => ({ data: { protections: mockProtections.list }, failure: null, reload: reloadProtections })}
        >
          <ProtectDialog
            key={price}
            market={MARKET}
            position={held.position}
            side="long"
            owner={OWNER}
            venueName="TEST Venue"
            run={run}
            waited={waited}
            onClose={() => undefined}
            initialKind="stop_loss"
            initialTrigger={price}
            beside={beside}
          />
        </TestVenueProvider>,
      ),
    );
    await flush();
  };
  const review = () => host.querySelector<HTMLElement>('[data-testid="protect-arm-review"]');
  const goes = () => [...(review()?.querySelectorAll('[data-line^="goes:"]') ?? [])].map((row) => row.textContent);
  const says = () => host.querySelector('[data-testid="protection-outcome"]')?.textContent ?? null;
  const refusal = () => host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? '';
  const left = () => held.orders.map((o) => [o.trigger!.price, o.remaining]);

  beforeEach(() => {
    steps.length = 0;
    run.mockReset().mockImplementation(async (intent) => leaves((intent as { clientOrderKey: string }).clientOrderKey));
    cancelProtection.mockImplementation(async (id: string) => {
      steps.push(`cancel ${id}`);
      mockProtections.list = mockProtections.list.filter((p) => p.id !== id);
      return { ok: true, data: {} };
    });
    createProtection.mockImplementation(async ({ quantity, triggerPrice }: { quantity: string; triggerPrice: string }) => {
      const made = preparedVenueProtection('protection:new');
      submit.mockImplementationOnce(async () => {
        steps.push(`place ${quantity} at ${triggerPrice}`);
        held.orders = [...held.orders, stopOrder(quantity, '0x0f', triggerPrice)];
        return acceptedSubmit();
      });
      return { ...made, data: { ...made.data, prepared: { ...made.data.prepared, venueClientOrderId: '0x0f' } } };
    });
  });

  // Catches: a moved stop refused because the old one rests, or put beside the ones the position had before it grew, with a review that names none of them.
  it.each<[string, [string, string, string][], string | string[]]>([
    ['one for the whole position', [['0x01', '0.83', '2300']], '0x01'],
    ['one from before the position grew', [['0x01', '0.63', '2300']], '0x01'],
    [
      'two on its parts',
      [
        ['0x01', '0.63', '2300'],
        ['0x02', '0.2', '2350'],
      ],
      ['0x01', '0x02'],
    ],
  ])('%s goes, named in the review, once the new one rests', async (_name, stops, replaces) => {
    holds(...stops);
    await typed('2400');
    expect(goes()).toEqual(stops.map(([, size, price]) => `Your stop at ${Number(price).toLocaleString('en')} USDC for ${size} ETH`));
    expect(steps).toEqual([]);
    await confirm('Confirm move');
    expect(createProtection.mock.calls[0]?.[0]).toMatchObject({ quantity: '0.83', triggerPrice: '2400', replaces });
    expect(steps).toEqual(['place 0.83 at 2400', ...stops.map(([id]) => `cancel key:${id}`)]);
    expect(left()).toEqual([['2400', '0.83']]);
    expect(says()).toContain('The venue holds your stop at 2,400 for the whole position');
  });

  // Catches: a stop that trails on our own engine left behind the new one without a word.
  it('a stop that runs on our engine goes as well', async () => {
    holds();
    mockProtections.list = [
      {
        ...ARMED_STOP,
        id: 'trails',
        kind: 'trailing_stop',
        restsOn: 'engine',
        actionKey: null,
        venueClientOrderId: null,
        triggerPrice: null,
      },
    ];
    await typed('2400');
    expect(goes()).toEqual(['Your trailing stop for 0.3 ETH']);
    await confirm('Confirm move');
    expect(steps).toEqual(['place 0.83 at 2400', 'cancel trails']);
  });

  // Catches: a line typed again after a move that stopped halfway placing a second stop, or refused by the one it placed itself.
  it('typed again after a move that stopped halfway, it only cancels what is left of the old ones', async () => {
    holds(['0x01', '0.83', '2300']);
    run.mockResolvedValue(answered(false));
    await typed('2400');
    await confirm('Confirm move');
    const both = 'Your stop at 2,400 rests, but the old one at 2,300 was not cancelled: TEST rejected.';
    expect([refusal(), says()]).toEqual([expect.stringContaining(both), null]);
    await pass(13_000);
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls.map(([, terms]) => terms)).toEqual(Array(3).fill({ replacedBy: '0x0f' }));
    expect(left()).toEqual([
      ['2300', '0.83'],
      ['2400', '0.83'],
    ]);
    expect(refusal()).toContain(both);
    expect(says()).toBeNull();

    mockProtections.list = [
      ...mockProtections.list,
      { ...ARMED_STOP, id: 'new', triggerPrice: '2400', venueClientOrderId: '0x0f', actionKey: 'key:0x0f' },
    ];
    run.mockImplementation(async (intent) => leaves((intent as { clientOrderKey: string }).clientOrderKey));
    await act(async () => buttonByText('Arm exit order').click());
    await flush();
    expect(review()?.textContent).toContain('This stop rests already, so only the old one is cancelled.');
    await confirm('Confirm move');
    expect(createProtection).toHaveBeenCalledTimes(1);
    expect(left()).toEqual([['2400', '0.83']]);
    await act(async () => buttonByText('Arm exit order').click());
    await flush();
    expect(review()).toBeNull();
    expect(refusal()).toContain('Your stop at 2,400 already covers the whole position. Nothing was sent.');
  });

  // Catches: an old stop that fired or was cancelled elsewhere meanwhile reported as one that still rests.
  it('an old one that is gone by itself counts as gone', async () => {
    holds(['0x01', '0.63', '2300']);
    await typed('2400');
    run.mockImplementation(async () => {
      held.orders = held.orders.filter((o) => o.venueClientOrderId !== '0x01');
      return answered(false);
    });
    await confirm('Confirm move');
    expect(says()).toContain('and the one at 2,300 is cancelled');
    expect(refusal()).toBe('');
  });

  // Catches: a second stop put beside one that can't be cancelled from here, called a move.
  it('a stop that was placed somewhere else is said to be in the way, and nothing is sent', async () => {
    holds(['0x01', '0.63', '2300']);
    held.orders = [...held.orders, stopOrder('0.2', '0x99', '2350')];
    await typed('2400');
    expect(review()).toBeNull();
    expect(refusal()).toContain('Your stop at 2,350 was not placed here');
    expect(refusal()).toContain('Nothing was sent.');
    expect(steps).toEqual([]);
  });

  // Catches: a position left without a stop that works, because one that comes after the liquidation was placed somewhere else; or that one unnamed.
  it.each([
    ['one that comes too late stays, and the review says so', '0', '1900', undefined],
    ['one for a part stays beside a stop that is no move', '0.2', '2350', true],
  ])('of the stops that were placed somewhere else, %s', async (_name, size, price, beside) => {
    holds(['0x01', '0', '1950']);
    held.orders = [...held.orders, stopOrder(size, '0x99', price)];
    await typed('2400', undefined, beside);
    expect(goes()).toEqual(['Your stop at 1,950 USDC for 0.83 ETH']);
    expect(review()?.querySelector('[data-line="stays"]')?.textContent).toContain(Number(price).toLocaleString('en'));
    await confirm('Confirm move');
    expect(steps).toEqual(['place 0.83 at 2400', 'cancel key:0x01']);
  });

  it('one for the whole position that was placed somewhere else is in the way of every other', async () => {
    holds();
    held.orders = [stopOrder('0.83', '0x99', '1900')];
    await typed('2400', undefined, true);
    expect(review()).toBeNull();
    expect(refusal()).toContain('Your stop at 1,900 was not placed here');
  });

  // Catches: an old stop cancelled although the new one was refused, or a stop that came meanwhile left out of the review that is confirmed.
  it('nothing is cancelled when the new one is refused, and a stop that came meanwhile is shown first', async () => {
    holds(['0x01', '0.63', '2300']);
    await typed('2400');
    const first = [held.orders, mockProtections.list] as const;
    holds(['0x01', '0.63', '2300'], ['0x02', '0.2', '2350']);
    await confirm('Confirm move');
    expect(createProtection).not.toHaveBeenCalled();
    expect(goes()).toHaveLength(2);
    [held.orders, mockProtections.list] = first;
    createProtection.mockResolvedValue({ ok: false, reason: 'refused', message: 'TEST no', code: 'trade.trigger_not_resting' });
    await confirm('Confirm move');
    await confirm('Confirm move');
    expect(refusal()).toContain('TEST no');
    expect(steps).toEqual([]);
  });

  // Catches: an order that waited taken a second time for the old stop it cancels, so that the old one stays.
  it('an order that waited is taken once, by whichever step leaves first', async () => {
    holds(['0x01', '0.63', '2300'], ['0x02', '0.2', '2350']);
    const taken: string[] = [];
    const send: WaitedOrder['send'] = (name, leave) => (taken.push(name), leave());
    await typed('2400', { send, asks: () => taken.length === 0, went: () => taken.length > 0 });
    await confirm('Confirm move');
    expect(taken).toHaveLength(1);
    expect(steps).toEqual(['place 0.83 at 2400', 'cancel key:0x01', 'cancel key:0x02']);
  });
});
