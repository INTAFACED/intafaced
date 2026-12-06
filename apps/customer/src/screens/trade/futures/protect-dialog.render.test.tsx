// @vitest-environment happy-dom
// While ProtectDialog is still finishing a stop move's venue submit, `Arm exit order` and `Move` stay disabled
// (`aria-busy`) so a rapid follow-up click waits instead of being silently dropped on `busy.current`. Once the move
// settles, `Arm exit order` re-enables and arms the next exit order.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProtectionView, VenueMarket, VenuePosition } from '../../../features/trade/venue-api';
import type { ActionResult, RunAction } from '../../../features/trade/venue/VenueKit';
import { ProtectDialog } from './VenueProtect';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';

const { createProtection, submit, markets, walletSign, reloadProtections, mockProtections } = vi.hoisted(() => ({
  createProtection: vi.fn(),
  markets: vi.fn(),
  submit: vi.fn(),
  walletSign: vi.fn(),
  reloadProtections: vi.fn(),
  mockProtections: { list: [] as ProtectionView[] },
}));

vi.mock('../../../features/protocol/venue-wallet/connect-wallet', async (original) => ({
  ...(await original<typeof import('../../../features/protocol/venue-wallet/connect-wallet')>()),
  useConnectWallet: () => async () => ({ ok: true }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: () => ({
    data: { protections: mockProtections.list },
    failure: null,
    reload: reloadProtections,
  }),
}));

vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    useVenueApi: () => ({ createProtection, submit, markets }),
    useExitSignerChoice: () => () => ({ signer: { role: 'owner', address: OWNER } }),
    useDeskSigning: () => null,
  };
});

vi.mock('../../../features/protocol/wallet/WalletProvider', async (original) => {
  const real = await original<typeof import('../../../features/protocol/wallet/WalletProvider')>();
  return { ...real, useWallet: () => ({ sign: walletSign }) };
});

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

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mockProtections.list = [ARMED_STOP];
  createProtection.mockReset();
  submit.mockReset();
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
        <ProtectDialog
          market={MARKET}
          position={POSITION}
          side="long"
          owner={OWNER}
          venueName="TEST Venue"
          run={run}
          onClose={() => undefined}
        />,
      );
    });

    const armButton = buttonByText('Arm exit order');
    const moveButton = buttonByText('Move');
    expect(armButton.disabled).toBe(false);
    expect(moveButton.disabled).toBe(false);

    // Start moving the armed stop from 2300 to 2400; cancel succeeds, new stop signs, and submit stays in flight.
    act(() => {
      setInput(inputByLabel('New trigger price'), '2400');
    });
    act(() => {
      moveButton.click();
    });
    await flush();

    expect(createProtection).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
    // While move's venue submit has not answered yet, both action buttons must be disabled so the next click waits
    // instead of being silently dropped by `busy.current`.
    expect(armButton.disabled).toBe(true);
    expect(armButton.getAttribute('aria-busy')).toBe('true');
    expect(moveButton.disabled).toBe(true);
    expect(moveButton.getAttribute('aria-busy')).toBe('true');

    // Finish the in-flight move submit.
    await act(async () => {
      moveSubmit.resolve(acceptedSubmit());
      await moveSubmit.promise;
    });
    await flush();

    expect(armButton.disabled).toBe(false);
    expect(armButton.getAttribute('aria-busy')).toBeNull();
    expect(moveButton.disabled).toBe(false);
    expect(reloadProtections).toHaveBeenCalledTimes(1);

    // Now arm a take profit at 3000: it must prepare, sign, submit and report armed on the venue.
    act(() => {
      buttonByText('Take profit').click();
      setInput(inputByLabel('Trigger price'), '3000');
    });
    await act(async () => {
      armButton.click();
    });
    await flush();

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
        <ProtectDialog
          market={MARKET}
          position={POSITION}
          side="long"
          owner={OWNER}
          venueName="TEST Venue"
          run={vi.fn()}
          onClose={() => undefined}
        />,
      );
    });

    const armButton = buttonByText('Arm exit order');
    act(() => {
      setInput(inputByLabel('Trigger price'), '3000');
    });
    act(() => {
      armButton.click();
    });
    await flush();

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

// A move to a trigger that can't be armed is refused before the old stop is cancelled, so the position keeps it.
describe('ProtectDialog moving a stop to the wrong side of the mark', () => {
  function renderDialog(run: RunAction) {
    act(() => {
      root.render(
        <ProtectDialog
          market={MARKET}
          position={POSITION}
          side="long"
          owner={OWNER}
          venueName="TEST Venue"
          run={run}
          onClose={() => undefined}
        />,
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
    // The first stop is still listed as armed, with its Move control.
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

// A move places the new stop first and cancels the old one only once the venue took the new one, so a move never
// leaves the position with less protection than it had.
describe('ProtectDialog moving a stop places the new one before cancelling the old', () => {
  const acceptedRun = (): ActionResult => ({
    kind: 'outcome',
    outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: '2026-12-05T00:00:00Z' },
    reused: false,
    clientOrderId: null,
    nonce: '1',
  });

  function renderAndMove(run: RunAction, to: string, position: VenuePosition = POSITION) {
    act(() => {
      root.render(
        <ProtectDialog
          market={MARKET}
          position={position}
          side="long"
          owner={OWNER}
          venueName="TEST Venue"
          run={run}
          onClose={() => undefined}
        />,
      );
    });
    act(() => {
      setInput(inputByLabel('New trigger price'), to);
    });
    return act(async () => {
      buttonByText('Move').click();
    });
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

  it('moves a stop larger than what is left after a partial close onto what the position holds now', async () => {
    const run = vi.fn<RunAction>(async () => acceptedRun());
    createProtection.mockResolvedValueOnce(preparedVenueProtection('protection:stop-2400'));
    submit.mockResolvedValueOnce(acceptedSubmit());
    // The stop rests for 0.3; part of the position closed since, so it holds 0.12.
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

// A position that had a stop and lost it (cancelled at the venue or by hand while it stayed open) is said in
// Exit orders; one with a stop armed, or whose fills are not read, says nothing.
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
        <ProtectDialog
          market={MARKET}
          position={POSITION}
          side="long"
          owner={OWNER}
          venueName="TEST Venue"
          run={vi.fn()}
          onClose={() => undefined}
          fills={fills}
        />,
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

// J-derivatives-03 #1 on Hyperliquid's test network (daily run 47598039495): the take profit's submit got no definite
// answer while the box's venue weight was spent, the venue listed it armed a moment later, and the dialog still said
// "Not known" beside it. An answer read back from the venue's own list settles it.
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
    <ProtectDialog
      market={MARKET}
      position={POSITION}
      side="long"
      owner={OWNER}
      venueName="TEST Venue"
      run={vi.fn()}
      onClose={() => undefined}
    />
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
    await flush();
  }
  const outcome = () => host.querySelector('[data-testid="protection-outcome"]')?.textContent ?? null;
  const refusal = () => host.querySelector('[data-testid="protection-refusal"]')?.textContent ?? null;
  /** The dialog's poll of the venue's list answers again, now holding `list`. */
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
