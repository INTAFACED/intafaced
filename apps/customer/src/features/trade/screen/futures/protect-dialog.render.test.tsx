// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProtectionView, VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { exitSignatures } from './unanswered-exits';
import { ProtectDialog } from './VenueProtect';
import { TestVenueProvider } from '../../venue/venue.testkit';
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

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

describe('ProtectDialog busy state while moving or arming exit orders', () => {
  it('disables Arm exit order and Move while a move submit is still in flight, then re-enables and arms the next order', async () => {
    const moveSubmit = deferred<ReturnType<typeof acceptedSubmit>>();
    const run = vi.fn().mockResolvedValue({
      kind: 'outcome',
      outcome: { definite: true, accepted: true },
      reused: false,
      clientOrderId: null,
      nonce: 1,
    });
    createProtection
      .mockResolvedValueOnce(preparedVenueProtection('protection:stop-2400'))
      .mockResolvedValueOnce(preparedVenueProtection('protection:tp-3000'));
    submit.mockReturnValueOnce(moveSubmit.promise).mockResolvedValueOnce(acceptedSubmit());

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

    const armButton = buttonByText('Arm exit order');
    const moveButton = buttonByText('Move');
    expect(armButton.disabled).toBe(false);
    expect(moveButton.disabled).toBe(false);

    act(() => {
      setInput(inputByLabel('New trigger price'), '2400');
    });
    act(() => {
      moveButton.click();
    });
    await confirm('Confirm move');

    expect(createProtection).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(armButton.disabled).toBe(true);
    expect(armButton.getAttribute('aria-busy')).toBe('true');
    expect(moveButton.disabled).toBe(true);
    expect(moveButton.getAttribute('aria-busy')).toBe('true');

    await act(async () => {
      moveSubmit.resolve(acceptedSubmit());
      await moveSubmit.promise;
    });
    await flush();

    expect(armButton.disabled).toBe(false);
    expect(armButton.getAttribute('aria-busy')).toBeNull();
    expect(moveButton.disabled).toBe(false);
    expect(reloadProtections).toHaveBeenCalledTimes(1);

    act(() => {
      buttonByText('Take profit').click();
      setInput(inputByLabel('Trigger price'), '3000');
    });
    await act(async () => {
      armButton.click();
    });
    await confirm('Confirm exit order');

    expect(createProtection).toHaveBeenCalledTimes(2);
    expect(createProtection.mock.calls[1]?.[0]).toMatchObject({ kind: 'take_profit', triggerPrice: '3000', quantity: '0.3' });
    expect(submit).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-testid="protection-outcome"]')?.textContent).toBe('Armed on the venue.');
  });

  it('disables Arm exit order while arming is in flight and re-enables after a refusal', async () => {
    const armCreate = deferred<{ ok: false; message: string; code: string }>();
    createProtection.mockReturnValueOnce(armCreate.promise);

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
            run={vi.fn()}
            onClose={() => undefined}
          />
        </TestVenueProvider>,
      );
    });

    const armButton = buttonByText('Arm exit order');
    act(() => {
      setInput(inputByLabel('Trigger price'), '3000');
    });
    act(() => {
      armButton.click();
    });
    await confirm('Confirm exit order');

    expect(armButton.disabled).toBe(true);
    expect(armButton.getAttribute('aria-busy')).toBe('true');

    await act(async () => {
      armCreate.resolve({ ok: false, message: 'Venue refused.', code: 'venue.refused' });
      await armCreate.promise;
    });
    await flush();

    expect(armButton.disabled).toBe(false);
    expect(armButton.getAttribute('aria-busy')).toBeNull();
    expect(host.querySelector('[data-testid="protection-refusal"]')?.textContent).toContain('Venue refused.');
  });
});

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

  it("refuses a long's stop moved above the mark before anything is cancelled, and the first stop still rests", async () => {
    const run = vi.fn<RunAction>();
    renderDialog(run);
    act(() => {
      setInput(inputByLabel('New trigger price'), '2700');
    });
    await act(async () => {
      buttonByText('Move').click();
    });
    await flush();

    expect(markets).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect(createProtection).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    const refusal = host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? '';
    expect(refusal).toContain(
      'That price is on the wrong side of the mark price (now 2600): it must be below it. Nothing was cancelled: your stop loss at 2300 still rests.',
    );
    expect(refusal).toContain('trade.protection_wrong_side');
    expect(refusal).not.toContain('The old stop was cancelled');
    expect(host.querySelector('[data-testid="protection-list"]')?.textContent).toContain('2300');
    expect(host.querySelector('[data-testid="protection-move"]')).not.toBeNull();
  });

  it('refuses a stop moved to the mark itself, as svc-trade does', async () => {
    const run = vi.fn<RunAction>();
    renderDialog(run);
    act(() => {
      setInput(inputByLabel('New trigger price'), '2600');
    });
    await act(async () => {
      buttonByText('Move').click();
    });
    await flush();

    expect(run).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="protection-refusal"]')?.textContent).toContain('it must be below it');
  });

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

  it('cancels nothing when the venue reports no mark for the market, and the first stop still rests', async () => {
    const run = vi.fn<RunAction>();
    markets.mockResolvedValueOnce({
      ok: true,
      data: { venueId: 'test', value: [{ ...MARKET, mark: { known: false } }], asOf: '2026-12-04T00:00:00Z' },
    });
    renderDialog(run);
    act(() => {
      setInput(inputByLabel('New trigger price'), '2400');
    });
    await act(async () => {
      buttonByText('Move').click();
    });
    await flush();

    expect(markets).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect(createProtection).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    const refusal = host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? '';
    expect(refusal).toContain(
      "The venue reports no mark price for this market, so the new trigger can't be checked. Nothing was cancelled: your stop loss at 2300 still rests; cancel it and arm a new one to change it.",
    );
    expect(refusal).not.toContain('The old stop was cancelled');
    expect(host.querySelector('[data-testid="protection-list"]')?.textContent).toContain('2300');
    expect(host.querySelector('[data-testid="protection-move"]')).not.toBeNull();
  });

  it('cancels nothing when a last-price stop is moved, since a perpetual publishes no last traded price', async () => {
    const run = vi.fn<RunAction>();
    mockProtections.list = [{ ...ARMED_STOP, triggerSource: 'last' }];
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
    expect(submit).not.toHaveBeenCalled();
    const refusal = host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? '';
    expect(refusal).toContain(
      "The venue reports no last traded price for this market, so the new trigger can't be checked. Nothing was cancelled: your stop loss at 2300 still rests",
    );
    expect(host.querySelector('[data-testid="protection-move"]')).not.toBeNull();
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
    expect(run).toHaveBeenCalledWith({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'protection:stop-2300' });
    expect(host.querySelector('[data-testid="protection-refusal"]')).toBeNull();
  });

  // Catches: Move refused on every target or stop that has a limit price, for want of the price it must send, and a limit target judged as if it were a stop.
  it('a target with a limit price moves up, with its limit at the same distance', async () => {
    mockProtections.list = [
      {
        ...ARMED_STOP,
        kind: 'take_profit_limit',
        role: 'take_profit',
        triggerPrice: '2900',
        limitPrice: '2890.5',
        actionKey: 'protection:target-2900',
      },
    ];
    const run = vi.fn<RunAction>(async () => acceptedRun());
    createProtection.mockResolvedValueOnce(preparedVenueProtection('protection:target-2950'));
    submit.mockResolvedValueOnce(acceptedSubmit());
    await renderAndMove(run, '2950');
    await flush();

    expect(host.querySelector('[data-testid="protection-refusal"]')).toBeNull();
    expect(createProtection.mock.calls[0]?.[0]).toMatchObject({ kind: 'take_profit_limit', triggerPrice: '2950', limitPrice: '2940.5' });
    expect(run).toHaveBeenCalledWith({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'protection:target-2900' });
    expect(host.querySelector('[data-testid="protection-list"]')?.textContent).toContain('limit 2890.5');
  });

  it('moves a stop larger than what is left after a partial close onto what the position holds now', async () => {
    const run = vi.fn<RunAction>(async () => acceptedRun());
    createProtection.mockResolvedValueOnce(preparedVenueProtection('protection:stop-2400'));
    submit.mockResolvedValueOnce(acceptedSubmit());
    await renderAndMove(run, '2400', { ...POSITION, size: '0.12' });
    await flush();

    expect(createProtection.mock.calls[0]?.[0]).toMatchObject({
      kind: 'stop_loss',
      triggerPrice: '2400',
      quantity: '0.12',
      replaces: '0x01',
    });
    expect(run).toHaveBeenCalledWith({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'protection:stop-2300' });
    expect(host.querySelector('[data-testid="protection-refusal"]')).toBeNull();
  });

  it('cancels nothing when the new stop is refused before signing, and says the old stop still rests', async () => {
    const run = vi.fn<RunAction>();
    createProtection.mockResolvedValueOnce({ ok: false, message: 'TEST venue did not answer', code: 'trade.venue_unavailable' });
    await renderAndMove(run, '2400');
    await flush();

    expect(run).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    const refusal = host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? '';
    expect(refusal).toContain(
      'The new stop loss at 2400 was not placed: TEST venue did not answer. Nothing was cancelled: your stop loss at 2300 still rests.',
    );
    expect(refusal).toContain('trade.venue_unavailable');
    expect(host.querySelector('[data-testid="protection-move"]')).not.toBeNull();
  });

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

describe('Exit orders on a position that lost its stop', () => {
  const OPENING = [
    {
      fillId: 'f1',
      venueClientOrderId: '0xentry',
      symbol: 'ETH-PERP',
      side: 'buy' as const,
      price: '3001',
      amount: '0.3',
      role: 'taker' as const,
      venueFee: '0.1',
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: null,
      filledAt: '2026-12-05T10:40:14.000Z',
    },
  ];
  const render = (fills: typeof OPENING | null) =>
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
            run={vi.fn()}
            onClose={() => undefined}
            fills={fills}
            resting={[]}
          />
        </TestVenueProvider>,
      );
    });
  const warning = () => host.querySelector('[data-testid="protection-lost-stop"]');

  it('says the stop was cancelled while the position stayed open', () => {
    mockProtections.list = [{ ...ARMED_STOP, status: 'cancelled' }];
    render(OPENING);
    expect(warning()?.textContent).toBe('No stop: your stop loss at 2,300 was cancelled while this position stayed open.');
    expect(warning()?.getAttribute('role')).toBe('alert');
  });

  it('says nothing while a stop is armed, when the venue ended it with a position, or with no fills read', () => {
    render(OPENING);
    expect(warning()).toBeNull();
    mockProtections.list = [{ ...ARMED_STOP, status: 'cancelled', cancelReason: 'position_closed' }];
    render(OPENING);
    expect(warning()).toBeNull();
    mockProtections.list = [{ ...ARMED_STOP, status: 'cancelled' }];
    render(null);
    expect(warning()).toBeNull();
  });
});

describe('ProtectDialog reading back a trigger order the venue gave no definite answer for', () => {
  const SENT_AS = '0xAB02';
  const takeProfit = (status: ProtectionView['status']): ProtectionView => ({
    ...ARMED_STOP,
    id: 'prot-tp-1',
    role: 'take_profit',
    kind: 'take_profit',
    triggerPrice: '3000',
    status,
    clientOrderId: 'prot-client-2',
    venueClientOrderId: SENT_AS.toLowerCase(),
  });

  const dialog = () => (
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
        run={vi.fn()}
        onClose={() => undefined}
      />
    </TestVenueProvider>
  );

  async function armUnanswered() {
    const prepared = preparedVenueProtection('protection:tp-3000');
    createProtection.mockResolvedValueOnce({
      ...prepared,
      data: { ...prepared.data, prepared: { ...prepared.data.prepared, venueClientOrderId: SENT_AS } },
    });
    submit.mockResolvedValueOnce({ ok: true, data: { outcome: { definite: false } } });
    act(() => root.render(dialog()));
    act(() => setInput(inputByLabel('Trigger price'), '3000'));
    await act(async () => {
      buttonByText('Arm exit order').click();
    });
    await confirm('Confirm exit order');
  }
  const outcome = () => host.querySelector('[data-testid="protection-outcome"]')?.textContent ?? null;
  const refusal = () => host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? null;
  const venueLists = (list: ProtectionView[]) => {
    mockProtections.list = list;
    act(() => root.render(dialog()));
  };

  it('says "Armed on the venue." once the venue lists the order resting under the client id it was sent with', async () => {
    await armUnanswered();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(outcome()).toBeNull();
    expect(refusal()).toContain('Not known: the venue gave no definite answer.');

    venueLists([ARMED_STOP, takeProfit('armed')]);
    expect(outcome()).toBe('Armed on the venue.');
    expect(refusal()).toBeNull();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('keeps "Not known" while the venue lists no such order, or lists it cancelled', async () => {
    await armUnanswered();
    venueLists([ARMED_STOP]);
    expect(outcome()).toBeNull();
    expect(refusal()).toContain('Not known: the venue gave no definite answer.');
    venueLists([ARMED_STOP, takeProfit('cancelled')]);
    expect(outcome()).toBeNull();
    expect(refusal()).toContain('Not known: the venue gave no definite answer.');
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
  it('Arm, Move and Cancel each open a review and send nothing; Cancel there sends nothing either', async () => {
    show();
    await armStop('2400');
    await pass(5_000);
    expect(['order', 'trigger', 'rests', 'covers'].map((name) => line('protect-arm-review', name))).toEqual([
      '0.3',
      '2400',
      'venue',
      'whole',
    ]);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="protect-arm-review"] [data-autofocus]')!.click());
    type('New trigger price', '2400');
    await press('Move');
    await flush();
    expect(['from', 'to', 'order'].map((name) => line('protect-move-review', name))).toEqual(['2300', '2400', '0.3']);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="protect-move-review"] [data-autofocus]')!.click());
    await press('Cancel');
    await flush();
    expect(line('protect-cancel-review', 'trigger')).toBe('2300');
    expect([createProtection, submit, walletSign, run].map((sent) => sent.mock.calls.length)).toEqual([0, 0, 0, 0]);
  });

  // Catches: a stop behind the liquidation armed or moved here as if it protected; this window has reviews of its own.
  it('a stop the liquidation comes before says so in the review of a new one and of a moved one', async () => {
    const says = (review: string) => host.querySelector(`[data-testid="${review}"] [data-testid="late-stop"]`)?.textContent ?? null;
    held.position = { ...POSITION, liquidationPrice: { known: true, value: '2000' } };
    show();
    await armStop('1900');
    expect(says('protect-arm-review')).toContain('1,900 is at or below the estimated liquidation price, 2,000');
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
  it('a stop the venue holds no record of blocks a different one until the venue can no longer take it', async () => {
    submit.mockResolvedValueOnce({ ok: false, reason: 'uncertain', message: 'TEST no answer' });
    show();
    await armStop('2400');
    await confirm('Confirm exit order');
    await pass(60_001);
    await armStop('2410');
    expect(refusals()[0]).toContain('The venue has not said whether your stop loss at 2,400 rests, so nothing new was sent.');
    expect(new Set(ids()).size).toBe(1);
    held.backAt = new Date(EXPIRES + 11 * 60_000).toISOString();
    await armStop('2410');
    await confirm('Confirm exit order');
    expect(new Set(ids()).size).toBe(2);
    expect(createProtection.mock.calls.at(-1)?.[0]).toMatchObject({ triggerPrice: '2410' });
  });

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
  it('a finished move says where the stop is now, and an unanswered cancel of the old one is not called kept', async () => {
    show();
    type('New trigger price', '2400');
    await press('Move');
    await confirm('Confirm move');
    expect(host.querySelector('[data-testid="protection-moved"]')?.textContent).toBe(
      'The venue holds your stop loss at 2400, and the one at 2300 is cancelled.',
    );
    run.mockResolvedValue({ kind: 'unknown', clientOrderId: null, nonce: '1' });
    await press('Move');
    await confirm('Confirm move');
    expect(refusals()[0]).toContain('The venue has not said whether the old one at 2300 was cancelled');
    expect(host.querySelector('[data-testid="protection-moved"]')).toBeNull();
  });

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
    expect(revokeProtectionAgent).not.toHaveBeenCalled();
    await confirm('Confirm revoke');
    expect(revokeProtectionAgent).toHaveBeenCalledTimes(1);
  });
});
