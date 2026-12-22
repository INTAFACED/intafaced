// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';

// External: On a venue whose trades only a session key signs (status `tradesSignedBy: 'session_key'`; Hyperliquid's orders
// are L1 actions under chain 1337, which a browser wallet refuses), the rooms outside the desks that cancel or close an
// order (the orders room, Activity's Orders tab, the Risk room) take the trading session the way the desks do: a cancel or
// a close is prepared for this tab's live session key and signed by it with no wallet prompt; with no live session there,
// the room refuses naming the session, prepares nothing and offers Start. The session, its key, the venue door's
// client and the signing are the real ones; only the app's REST client answers, per path, as svc-trade would.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = 'u-11058';
const OWNER = '0x1111111111111111111111111111111111111111';
const KEY = `0x${'5b'.repeat(32)}` as const;
const sessionKey = privateKeyToAccount(KEY);
const AGENT = sessionKey.address.toLowerCase();

const world = vi.hoisted(() => ({
  status: null as unknown,
  current: null as unknown,
  calls: [] as Array<{ path: string; body: unknown }>,
}));
const walletSign = vi.fn();

import { setDefaultPoller, type Poller } from '../../../data/poll';
import { freshKey, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { forgetDeviceSessionKeys } from '../../../shared/device-session-key';
import { VenueOrdersPanel } from '../orders/VenueOrders';
import { DeskSessionLine, DeskSessionProvider } from './VenueSession';
import { VenueHeader } from './VenueKit';
import { venueStatusSchema, type VenueUp } from '../venue-api';
import { VenueRisk } from '../risk/VenueRisk';
import { loadOrdersPanel } from '../../money';

const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const testWallet = {
  status: 'connected' as const,
  address: OWNER,
  chainId: 421614,
  guard: null,
  connected: null,
  wallets: [],
  problem: null,
  connect: async () => undefined,
  disconnect: () => undefined,
  switchNetwork: async () => undefined,
  sign: walletSign,
};

const typedData = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: '0x0000000000000000000000000000000000000000' },
  types: {
    Agent: [
      { name: 'source', type: 'string' },
      { name: 'connectionId', type: 'bytes32' },
    ],
  },
  primaryType: 'Agent',
  message: { source: 'b', connectionId: `0x${'ab'.repeat(32)}` },
};
const ORDER = {
  venueOrderId: '1',
  venueClientOrderId: '0x11111111111111111111111111111111',
  symbol: 'BTC-USDC',
  side: 'buy',
  type: 'limit',
  timeInForce: 'GTC',
  price: '50000',
  amount: '0.01',
  filled: '0',
  remaining: '0.01',
  averagePrice: null,
  status: 'open',
  locked: '500',
  lockedAsset: 'USDC',
  reduceOnly: false,
};
const asOf = (value: unknown) => ({ ok: true, data: { venueId: 'test-hl', asOf: '2026-11-27T10:00:00.000Z', value } });
const refused = { ok: false, reason: 'refused', code: 'test.not_answered', message: 'TEST: not answered here' };

function rest(path: string, _schema: unknown, options: { body?: unknown } = {}): Promise<unknown> {
  if (path === '/venue/status') return Promise.resolve({ ok: true, data: world.status });
  world.calls.push({ path, body: options.body });
  switch (path) {
    case '/venue/session':
      return Promise.resolve({
        ok: true,
        data: { venueId: 'test-hl', owner: OWNER, current: world.current, asOf: '2026-11-27T10:00:00.000Z' },
      });
    case '/venue/orders/open':
      return Promise.resolve(asOf([ORDER]));
    case '/venue/positions':
    case '/venue/markets':
    case '/venue/fills':
      return Promise.resolve(asOf([]));
    case '/venue/prepare': {
      const body = options.body as { signer: { role: string; address: string } };
      return Promise.resolve({
        ok: true,
        data: {
          actionKey: 'cancel:test:1',
          prepared: {
            venueId: 'test-hl',
            signer: body.signer,
            nonce: '1',
            venueClientOrderId: ORDER.venueClientOrderId,
            typedData,
            digest: `0x${'cd'.repeat(32)}`,
          },
          reused: false,
          signed: false,
          lastOutcome: null,
        },
      });
    }
    case '/venue/submit':
      return Promise.resolve({ ok: true, data: { outcome: { definite: true, accepted: true, order: { ...ORDER, status: 'canceled' } } } });
    default:
      return Promise.resolve(refused);
  }
}
const sessionApi = { rest, call: () => Promise.resolve(refused) };

const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'testnet' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: null,
  cancelsPerAction: 10,
  tradesSignedBy: 'session_key',
};

let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  setDefaultPoller(testPoller);
  forgetDeviceSessionKeys();
  world.status = STATUS;
  world.current = null;
  world.calls = [];
  walletSign.mockReset().mockResolvedValue({ status: 'signed', signature: '0xwallet' });
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
  setDefaultPoller(null);
});

async function liveSession(validUntil: string | null = null) {
  const held = await freshKey(USER, undefined, () => KEY);
  world.current = {
    sessionId: 's1',
    actionKey: 'session:test:1',
    agentAddress: held.address,
    validUntil,
    state: 'live',
    replacedBy: null,
    refusal: null,
  };
}

async function show(node: React.ReactNode) {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestWalletProvider value={testWallet}>
        <TestSessionProvider value={{ userId: USER, api: sessionApi }}>{node}</TestSessionProvider>
      </TestWalletProvider>,
    ),
  );
}
const buttons = (text: string) => [...document.body.querySelectorAll('button')].filter((b) => b.textContent?.trim() === text);
async function press(text: string) {
  await vi.waitFor(() => expect(buttons(text).length).toBeGreaterThan(0));
  await act(async () => buttons(text)[0]!.click());
}
const prepares = () => world.calls.filter((c) => c.path === '/venue/prepare');
const submits = () => world.calls.filter((c) => c.path === '/venue/submit');

async function signedBySessionKey(intentKind: string) {
  await vi.waitFor(() => expect(submits()).toHaveLength(1));
  expect(prepares()).toHaveLength(1);
  const body = prepares()[0]!.body as { signer: unknown; intent: { kind: string } };
  expect(body.signer).toEqual({ role: 'agent', address: AGENT });
  expect(body.intent.kind).toBe(intentKind);
  expect(walletSign).not.toHaveBeenCalled();
  const sent = submits()[0]!.body as { actionKey: string; signature: { signature: string; signedBy: string } };
  expect(sent.actionKey).toBe('cancel:test:1');
  expect(sent.signature.signedBy.toLowerCase()).toBe(AGENT);
  expect(sent.signature.signature).toBe(await sessionKey.signTypedData(typedData as never));
}

async function refusedNamingTheSession() {
  await vi.waitFor(() => expect(document.body.textContent).toContain('Start a trading session first'));
  expect(prepares()).toHaveLength(0);
  expect(walletSign).not.toHaveBeenCalled();
  expect(document.body.querySelector('[data-testid="venue-session-start"]')).not.toBeNull();
}

const OrdersPanel = await loadOrdersPanel();
const rooms = [
  {
    room: "the desk's Orders panel (open orders)",
    node: () => (
      <DeskSessionProvider owner={OWNER} status={STATUS as never}>
        <DeskSessionLine />
        <VenueOrdersPanel path="/trade/orders?product=venue&view=open" owner={OWNER} status={STATUS as never} />
      </DeskSessionProvider>
    ),
    act: async () => {
      await press('Cancel');
      await vi.waitFor(() => expect(buttons('Confirm cancel')[0]?.disabled).toBe(false), { timeout: 4_000 });
      expect(prepares()).toHaveLength(0);
      await press('Confirm cancel');
    },
  },
  { room: "Activity's Orders tab", node: () => <OrdersPanel />, act: () => press('Cancel') },
  {
    room: 'the Risk room (Cancel all orders)',
    node: () => <VenueRisk mode={{ mode: 'on', status: STATUS as never, reload: () => undefined }} />,
    act: async () => {
      await vi.waitFor(() => expect(buttons('Cancel all orders')[0]?.disabled).toBe(false), { timeout: 4_000 });
      await press('Cancel all orders');
      await vi.waitFor(() => expect(buttons('Cancel 1 order')[0]?.disabled).toBe(false), { timeout: 4_000 });
      expect(prepares()).toHaveLength(0);
      await press('Cancel 1 order');
    },
  },
] as const;

it("the session line says when it ends in the trader's own time, not as a UTC code (#13366)", async () => {
  await liveSession('2026-12-05T00:08:30.184Z');
  await show(rooms[0].node());
  const line = () => document.body.querySelector('[data-testid="venue-session-line"]')?.textContent;
  const local = new Date('2026-12-05T00:08:30.184Z');
  const clock = [local.getHours(), local.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  await vi.waitFor(() => expect(line()).toMatch(new RegExp(`^Trading session on until ${local.getDate()} Dec( 2026)?, ${clock}\\.`)));
});

describe.each(rooms)('$room on a session-key venue', ({ node, act: cancel }) => {
  it('a cancel is prepared for the live session key and signed by it, with no wallet prompt', async () => {
    await liveSession();
    await show(node());
    await vi.waitFor(() =>
      expect(document.body.querySelector('[data-testid="venue-session-line"]')?.getAttribute('data-session')).toBe('live'),
    );
    await cancel();
    await signedBySessionKey('cancel_orders');
  });

  it('with no session, the cancel is refused naming the session, nothing is prepared, and Start is offered', async () => {
    await show(node());
    await vi.waitFor(() => expect(world.calls.some((c) => c.path === '/venue/orders/open')).toBe(true));
    await cancel();
    await refusedNamingTheSession();
  });
});

describe('the desk header on a venue whose orders a session key signs', () => {
  // Catches: the header's trading-mode line saying the wallet signs every order while the ticket's session panel says a session key does; the copy is a plain string, so no type, schema or lint ties the two lines to the venue's tradesSignedBy.
  it('names the session key as the signer of orders, cancels and closes, and the wallet as the signer of its approval and every withdrawal', async () => {
    const status = venueStatusSchema.parse({ ...STATUS, venue: { ...STATUS.venue, proofLevel: 'partner-sandbox' } }) as VenueUp;
    root = createRoot(host);
    const mounted = root;
    await act(async () =>
      mounted.render(
        <TestSessionProvider value={{ userId: USER, api: sessionApi }}>
          <VenueHeader status={status} title="Futures on venue" />
        </TestSessionProvider>,
      ),
    );
    expect(host.querySelector('[data-testid="venue-trading-mode"]')?.textContent).toBe(
      'Trading mode: Your own account on TEST venue. A trading session key made on this device signs your orders, cancels and closes; your wallet signs its approval and every withdrawal. INTAFACED holds none of your funds.',
    );
  });
});
