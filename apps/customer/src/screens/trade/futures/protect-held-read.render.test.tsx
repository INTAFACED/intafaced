// @vitest-environment happy-dom
// A stop that meets a read the venue's request limit holds waits for it and goes on by itself. The door answers
// the first create 503 with the hold's end (`retryAfterSeconds`: 9), as svc-trade does for the adapter's held
// `clearinghouseState`; the trader presses Arm exit order once, sees the wait, and the stop is armed once the 9 seconds have
// passed, asked again with the same `clientOrderId` (svc-trade stores one stop per id), never pressed twice.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { venueApi, type VenueMarket, type VenuePosition } from '../../../features/trade/venue-api';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { ProtectDialog } from './VenueProtect';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';

const { rest } = vi.hoisted(() => ({ rest: vi.fn() }));

vi.mock('../../../features/protocol/venue-wallet/connect-wallet', async (original) => ({
  ...(await original<typeof import('../../../features/protocol/venue-wallet/connect-wallet')>()),
  useConnectWallet: () => async () => ({ ok: true }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => ({
    data: key.startsWith('protection-agent:')
      ? { owner: OWNER, agentAddress: '0x2222222222222222222222222222222222222222', approved: true, validUntil: null }
      : { protections: [] },
    failure: null,
    reload: vi.fn(),
  }),
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    // The app's own venue door over a fake connection: its create is the real one, waiting through a held read.
    useVenueApi: () => venueApi({ rest: rest as ApiClient['rest'] } as ApiClient),
    useExitSignerChoice: () => () => ({ signer: { role: 'owner', address: OWNER } }),
    useDeskSigning: () => null,
  };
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
  mark: { known: true, value: '3000' },
  funding: { known: false },
  triggerSources: ['mark'],
};

/** The position as the venue answered it: set in `beforeAll` from a recorded run. */
let position: VenuePosition;

beforeAll(async () => {
  // The venue's own answer: J-derivatives-03's account after its fifth action holds an ETH long, the one protected below.
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const long = venue.positions.find((p) => p.side === 'long');
  if (!long) throw new Error('the recording holds no long after its fifth action');
  position = { ...long, symbol: MARKET.symbol, size: '0.3' };
});

/** What svc-trade answers while the adapter's `clearinghouseState` read is held: 503, nothing stored, the hold's 9 s. */
const HELD: ApiResult<never> = {
  ok: false,
  reason: 'uncertain',
  status: 503,
  code: 'trade.venue.venue_down',
  message: "info clearinghouseState not sent: the venue's rate limit holds reads for 9 s more",
  retryAfterSeconds: 9,
};

/** svc-trade's 201 for an engine stop it stored: one stop under the press's `clientOrderId`. */
const armed = (clientOrderId: string) => ({
  ok: true as const,
  data: {
    restsOn: 'engine' as const,
    protection: {
      id: 'prot-engine-1',
      role: 'stop_loss',
      symbol: 'ETH-PERP',
      kind: 'stop_market',
      side: 'sell',
      quantity: '0.3',
      triggerSource: 'index',
      triggerPrice: '2900',
      limitPrice: null,
      trailingDistance: null,
      currentTrigger: '2900',
      restsOn: 'engine',
      status: 'armed',
      label: 'Runs on our engine.',
      actionKey: null,
      clientOrderId,
      venueClientOrderId: null,
      parentClientOrderId: null,
      agentPermission: null,
      failure: null,
      cancelReason: null,
    },
  },
});

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  host = document.createElement('div');
  document.body.append(host);
  rest.mockReset();
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  vi.useRealTimers();
});

/** The creates the door was asked for, in order, by their bodies. */
const creates = () =>
  rest.mock.calls
    .filter(([path, , opts]) => path === '/venue/protections' && (opts as { method?: string }).method === 'POST')
    .map(([, , opts]) => (opts as { body: { clientOrderId: string; kind: string; triggerSource: string; triggerPrice: string } }).body);

const button = (text: string) => {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`button "${text}" not found`);
  return found;
};

function setInput(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The dialog with a stop market on the index at 2900 filled in: one our engine arms. */
function renderStop() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <ProtectDialog
        market={MARKET}
        position={position}
        side="long"
        owner={OWNER}
        venueName="TEST Venue"
        run={vi.fn()}
        onClose={() => undefined}
      />,
    ),
  );
  act(() => button('Stop market').click());
  act(() => button('Index').click());
  act(() => setInput(host.querySelector<HTMLInputElement>('input[aria-label="Trigger price"]')!, '2900'));
  return button('Arm exit order');
}

const status = () => host.querySelector<HTMLElement>('[data-testid="protection-waiting"]');
const outcome = () => host.querySelector<HTMLElement>('[data-testid="protection-outcome"]')?.textContent ?? null;

describe('a stop that meets a held read waits for it and is armed by itself, once', () => {
  it('the read held for 9 s on the first create: Arm pressed once shows the wait, and the same stop is armed once it has passed', async () => {
    rest.mockImplementation(async (path: string, _schema: unknown, opts: { body: { clientOrderId: string } }) => {
      if (path !== '/venue/protections') throw new Error(`unexpected call ${path}`);
      return creates().length === 1 ? HELD : armed(opts.body.clientOrderId);
    });
    const arm = renderStop();
    await act(async () => {
      arm.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    // The wait shows and Arm is off while it lasts: one press is enough, and nothing reads as a refusal.
    expect(status()?.getAttribute('role')).toBe('status');
    expect(status()?.textContent).toBe(
      'Waiting 9 seconds for the venue’s request limit. The exit order is armed by itself once it passes.',
    );
    expect(arm.disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).not.toMatch(/clearinghouseState|Not armed/);
    expect(outcome()).toBeNull();
    expect(creates()).toHaveLength(1);

    // Not asked again before the hold ends.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_999);
    });
    expect(creates()).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    // Asked once more with the same body, so the same clientOrderId: svc-trade stores one stop under it.
    expect(creates()).toHaveLength(2);
    const [first, second] = creates();
    expect(second).toEqual(first);
    expect(second).toMatchObject({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' });
    expect(outcome()).toBe('Armed on our engine.');
    expect(status()).toBeNull();
    expect(arm.disabled).toBe(false);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('a refusal that is not a hold is shown at once and never asked again', async () => {
    rest.mockResolvedValue({
      ok: false,
      reason: 'error',
      status: 409,
      code: 'trade.protection_agent_unapproved',
      message: 'TEST: approve your agent permission first',
    });
    const arm = renderStop();
    await act(async () => {
      arm.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('TEST: approve your agent permission first');
    expect(status()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(creates()).toHaveLength(1);
  });

  it('a dialog closed while it waits asks the venue nothing more', async () => {
    rest.mockResolvedValue(HELD);
    const arm = renderStop();
    await act(async () => {
      arm.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(creates()).toHaveLength(1);
    const mounted = root!;
    root = null;
    act(() => mounted.unmount());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(creates()).toHaveLength(1);
  });
});
