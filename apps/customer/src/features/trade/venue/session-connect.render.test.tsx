// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const MESSAGE = 'TEST: Connect this wallet to your INTAFACED account';
const world = vi.hoisted(() => ({
  refusal: '',
  connected: false,
  sanctioned: false,
  expiresBeforeSubmit: false,
  calls: [] as string[],
  started: [] as unknown[],
  current: null as unknown,
  read: null as Promise<void> | null,
  submit: null as Promise<unknown> | null,
}));
const sign = vi.fn();
const wallet = { status: 'connected' as const, address: OWNER, guard: null, sign };

const ok = (data: unknown) => Promise.resolve({ ok: true, data });
const no = (code: string, message: string) => Promise.resolve({ ok: false, reason: 'error', code, message });
const typedData = {
  domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: 421614, verifyingContract: `0x${'0'.repeat(40)}` },
  types: { Approve: [{ name: 'agentAddress', type: 'address' }] },
  primaryType: 'Approve',
  message: { agentAddress: OWNER },
};
const POSITION = {
  symbol: 'ETH-PERP',
  side: 'long',
  size: '0.3',
  entryPrice: '2500',
  markPrice: '2600',
  marginMode: 'isolated',
  leverageBps: 30000,
  margin: '250',
  maintenanceMargin: { known: false },
  liquidationPrice: { known: false },
  unrealisedPnl: '30',
};
const HELD = {
  '/venue/positions': { venueId: 'test-hl', asOf: '2026-12-04T00:00:00.000Z', value: [POSITION] },
  '/venue/orders/open': { venueId: 'test-hl', asOf: '2026-12-04T00:00:00.000Z', value: [] },
  '/venue/protections': { protections: [] },
};
const api = {
  rest(path: string, _schema: unknown, options: { body?: unknown } = {}) {
    if (path === '/venue/session')
      return (world.read ?? Promise.resolve()).then(() =>
        ok({ venueId: 'test-hl', owner: OWNER, current: world.current, asOf: '2026-12-04T00:00:00.000Z' }),
      );
    if (!options.body) {
      const held = Object.entries(HELD).find(([read]) => path.split('?')[0] === read);
      return held ? ok(held[1]) : no('test.not_answered', 'TEST: a read not answered here');
    }
    world.calls.push(path);
    if (path === '/venue/session/start') {
      world.started.push(options.body);
      if (!world.connected) return no(world.refusal, 'TEST: connect it first');
      const prepared = { venueId: 'test-hl', signer: { role: 'owner', address: OWNER }, nonce: '1', venueClientOrderId: null, typedData };
      return ok({
        actionKey: 'session-key:1',
        sessionId: 's.1',
        prepared: { ...prepared, digest: `0x${'cd'.repeat(32)}` },
        reused: false,
        signed: false,
        lastOutcome: null,
      });
    }
    if (path === '/venue/prepare') {
      const body = options.body as { signer: unknown; intent: { clientOrderKey: string } };
      world.started.push(body);
      if (!world.connected) return no(world.refusal, 'TEST: connect it first');
      const prepared = { venueId: 'test-hl', signer: body.signer, nonce: '2', venueClientOrderId: '0xcloid', typedData };
      const key = body.intent.clientOrderKey;
      const digest = `0x${'cd'.repeat(32)}`;
      return ok({ actionKey: key, prepared: { ...prepared, digest }, reused: false, signed: false, lastOutcome: null });
    }
    if (path === '/venue/protections') {
      world.started.push(options.body);
      if (!world.connected) return no(world.refusal, 'TEST: connect it first');
      const signer = { role: 'owner', address: OWNER };
      const prepared = { venueId: 'test-hl', signer, nonce: '3', venueClientOrderId: '0xexit', typedData, digest: `0x${'cd'.repeat(32)}` };
      return ok({ restsOn: 'venue', actionKey: 'protection:a', prepared, reused: false });
    }
    if (world.submit) return world.submit;
    if (world.expiresBeforeSubmit) {
      world.expiresBeforeSubmit = false;
      world.connected = false;
      return no(world.refusal, 'TEST: connect it first');
    }
    return ok({
      actionKey: 'session-key:1',
      outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: '' },
      readBack: null,
    });
  },
  call(record: { path: string }) {
    world.calls.push(record.path);
    if (record.path === 'venueWallet.challenge')
      return world.sanctioned
        ? no('protocol.wallet_sanctioned', 'protocol.wallet_sanctioned: listed')
        : ok({ message: MESSAGE, challenge: 'sealed', expiresAt: '2026-12-05T00:00:00.000Z' });
    if (record.path === 'venueWallet.open') {
      world.connected = true;
      return ok({ address: OWNER, status: 'live', expiresAt: '2026-12-05T00:00:00.000Z' });
    }
    return ok({ connections: [] });
  },
};
import { forgetDeviceSessionKeys } from '../../../shared/device-session-key';
import { DeskSessionLine, DeskSessionProvider } from './VenueSession';
import { useVenueActions } from './VenueKit';
import { ProtectDialog } from '../screen/futures/VenueProtect';
import { exitSignatures } from '../screen/futures/unanswered-exits';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from '../../protocol';

const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'testnet' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: null,
  tradesSignedBy: 'session_key',
} as never;

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  forgetDeviceSessionKeys();
  Object.assign(world, {
    refusal: 'trade.wallet_connection_none',
    connected: false,
    sanctioned: false,
    expiresBeforeSubmit: false,
    calls: [],
    started: [],
    current: null,
    read: null,
    submit: null,
  });
  sign.mockReset().mockResolvedValue({ status: 'signed', signature: '0xwallet' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-12802', api }}>
        <TestWalletProvider value={wallet}>
          <DeskSessionProvider owner={OWNER} status={STATUS}>
            <DeskSessionLine />
          </DeskSessionProvider>
        </TestWalletProvider>
      </TestSessionProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function start() {
  await vi.waitFor(() => expect(find('venue-session-start')).not.toBeNull());
  await act(async () => find('venue-session-start')!.click());
  await vi.waitFor(() => expect(find('venue-session-start')?.hasAttribute('disabled')).toBe(false));
}

describe('a wallet not connected to the account starts a trading session from the desk', () => {
  it.each(['trade.wallet_connection_none', 'trade.wallet_connection_expired'])(
    '%s: the desk asks for the connection signature, then starts the session',
    async (refusal) => {
      world.refusal = refusal;
      await start();
      expect(sign.mock.calls.map(([request]) => request.kind)).toEqual(['message', 'typedData']);
      expect(sign.mock.calls[0]![0].message).toBe(MESSAGE);
      expect(world.calls).toEqual([
        '/venue/session/start',
        'venueWallet.challenge',
        'venueWallet.open',
        '/venue/session/start',
        '/venue/submit',
      ]);
      expect(world.started[1]).toEqual(world.started[0]);
      expect(find('venue-session-said')).toBeNull();
      expect(find('account-link-connect')).toBeNull();
    },
  );

  it('declined: no session, and the way to connect the wallet stays on the desk', async () => {
    sign.mockResolvedValue({ status: 'rejected' });
    await start();
    expect(find('venue-session-said')?.textContent).toContain('declined to connect your wallet');
    await vi.waitFor(() => expect(find('account-link-connect')?.getAttribute('href')).toBe('/wallet/venue'));
    expect(world.calls).not.toContain('/venue/submit');
  });

  it('a wallet that can’t be connected says why, and nothing is signed', async () => {
    world.sanctioned = true;
    await start();
    expect(find('venue-session-said')?.textContent).toContain('sanctions list');
    expect(sign).not.toHaveBeenCalled();
    expect(world.calls).not.toContain('/venue/submit');
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

describe('an approval on its way to the venue, and just answered (#16746)', () => {
  const line = () => find('venue-session-line');
  const button = () => find('venue-session-start');
  const session = (state: string) => ({
    sessionId: 's.1',
    actionKey: 'session-key:1',
    agentAddress: (world.started[0] as { agentAddress: string }).agentAddress,
    validUntil: null,
    state,
    replacedBy: null,
    refusal: null,
  });
  const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf: '' };
  async function approve() {
    const submit = deferred<unknown>();
    Object.assign(world, { connected: true, submit: submit.promise });
    await vi.waitFor(() => expect(button()).not.toBeNull());
    await act(async () => button()!.click());
    await vi.waitFor(() => expect(world.calls).toContain('/venue/submit'));
    world.current = session('awaiting_signature');
    return submit;
  }

  // Catches: "nothing was sent to it" and a second Start while the approval is under way, or after the venue took it and before the desk read
  // the session again. A tester on the beta saw it for 3 to 25 seconds after most starts.
  it('is never called unsent, and no second start is offered until the session was read after the answer', async () => {
    const submit = await approve();
    await vi.waitFor(() => expect(line()?.textContent).toBe('Sending your approval to the venue…'));
    expect(button()?.hasAttribute('disabled')).toBe(true);
    const read = deferred<void>();
    world.read = read.promise;
    await act(async () => submit.resolve({ ok: true, data: { actionKey: 'session-key:1', outcome: accepted, readBack: null } }));
    await vi.waitFor(() => expect(line()?.textContent).toContain('The venue accepted your approval.'));
    expect(button()?.hasAttribute('disabled')).toBe(true);
    world.current = session('live');
    await act(async () => read.resolve());
    await vi.waitFor(() => expect(line()?.dataset.session).toBe('live'));
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('without an answer: the desk says it is not known, then only what the next read shows', async () => {
    const submit = await approve();
    const read = deferred<void>();
    world.read = read.promise;
    await act(async () => submit.resolve({ ok: false, reason: 'uncertain', message: 'TEST: no answer' }));
    await vi.waitFor(() => expect(line()?.textContent).toContain("isn't known whether your approval reached the venue"));
    expect(button()?.hasAttribute('disabled')).toBe(true);
    await act(async () => read.resolve());
    await vi.waitFor(() => expect(line()?.dataset.session).toBe('unsigned'));
    expect(host.textContent).not.toContain("isn't known whether");
    expect(button()?.hasAttribute('disabled')).toBe(false);
  });
});

describe('a wallet whose connection to the account ran out during a trading session', () => {
  const PRIVATE = `0x${'ab'.repeat(32)}` as const;
  const live = { address: privateKeyToAccount(PRIVATE).address.toLowerCase(), privateKey: PRIVATE, nextTicket: 1, pendingOrder: null };
  const order = {
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: '0.001',
    price: '1000',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: 'order:a',
    builderFee: null,
  } as const;
  let actions: ReturnType<typeof useVenueActions>;
  function Desk() {
    actions = useVenueActions(OWNER, { tradesSignedBy: 'session_key', live });
    return null;
  }
  const place = async () => {
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ userId: 'u-12802', api }}>
          <TestWalletProvider value={wallet}>
            <Desk />
          </TestWalletProvider>
        </TestSessionProvider>,
      ),
    );
    world.calls = [];
    return act(() => actions.run(order));
  };
  const CONNECT = ['venueWallet.challenge', 'venueWallet.open'];

  it.each(['trade.wallet_connection_none', 'trade.wallet_connection_expired'])(
    '%s: the order asks for the connection signature, then goes through under the same key',
    async (refusal) => {
      world.refusal = refusal;
      expect(await place()).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
      expect(sign.mock.calls.map(([request]) => request)).toEqual([{ kind: 'message', message: MESSAGE }]);
      expect(world.calls).toEqual(['/venue/prepare', ...CONNECT, '/venue/prepare', '/venue/submit']);
      expect(world.started[1]).toEqual(world.started[0]);
      expect(world.started[1]).toMatchObject({ intent: { clientOrderKey: 'order:a' } });
    },
  );

  it('run out after the order was prepared: the same signed order is sent once the wallet is connected', async () => {
    Object.assign(world, { connected: true, expiresBeforeSubmit: true });
    expect(await place()).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
    expect(world.calls).toEqual(['/venue/prepare', '/venue/submit', ...CONNECT, '/venue/submit']);
  });

  it('declined: nothing is sent, and the next press asks again', async () => {
    sign.mockResolvedValueOnce({ status: 'rejected' });
    expect(await place()).toEqual({
      kind: 'wallet_failed',
      message: 'You declined to connect your wallet to your account. Nothing was sent to the venue.',
    });
    expect(world.calls).toEqual(['/venue/prepare', 'venueWallet.challenge']);
    expect(await place()).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
  });
});

describe('a take profit from a wallet whose connection to the account ran out', () => {
  const market = { symbol: 'ETH-PERP', baseAsset: 'ETH', quoteAsset: 'USDC', triggerSources: ['mark'] } as never;
  const position = POSITION as never;
  const CONNECT = ['venueWallet.challenge', 'venueWallet.open'];
  const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  async function arm() {
    await act(async () => button('Arm exit order').click());
    await pass(10);
    expect(find('protect-arm-review')).not.toBeNull();
    expect(sign).not.toHaveBeenCalled();
    expect(world.calls).toEqual([]);
    await pass(700);
    await act(async () => button('Confirm exit order').click());
    await vi.waitFor(() => expect(find('protection-outcome') ?? find('protection-refusal')).not.toBeNull());
  }
  afterEach(() => void vi.useRealTimers());
  beforeEach(async () => {
    exitSignatures.clear();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const none = () => undefined;
    const props = { market, position, side: 'long', owner: OWNER, venueName: 'TEST venue', run: vi.fn(), onClose: none } as const;
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ userId: 'u-12802', api }}>
          <TestWalletProvider value={wallet}>
            <ProtectDialog {...props} />
          </TestWalletProvider>
        </TestSessionProvider>,
      ),
    );
    const price = host.querySelector<HTMLInputElement>('input[aria-label="Trigger price"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(price, '3000');
      price.dispatchEvent(new Event('input', { bubbles: true }));
    });
    world.calls = [];
  });

  it.each(['trade.wallet_connection_none', 'trade.wallet_connection_expired'])(
    '%s: the form asks for the connection signature, then the exit order goes through under the same id',
    async (refusal) => {
      world.refusal = refusal;
      await arm();
      expect(sign.mock.calls.map(([request]) => request.kind)).toEqual(['message', 'typedData']);
      expect(sign.mock.calls[0]![0].message).toBe(MESSAGE);
      expect(world.calls).toEqual(['/venue/protections', ...CONNECT, '/venue/protections', '/venue/submit']);
      expect(world.started[1]).toEqual(world.started[0]);
      expect(find('protection-outcome')?.textContent).toBe('Armed on the venue.');
    },
  );

  it('run out after the exit order was prepared: it is sent once the wallet is connected, signed once', async () => {
    Object.assign(world, { connected: true, expiresBeforeSubmit: true });
    await arm();
    expect(sign.mock.calls.map(([request]) => request.kind)).toEqual(['typedData', 'message']);
    expect(world.calls).toEqual(['/venue/protections', '/venue/submit', ...CONNECT, '/venue/submit']);
    expect(find('protection-outcome')?.textContent).toBe('Armed on the venue.');
  });

  it('declined: the form says so and nothing is sent', async () => {
    sign.mockResolvedValue({ status: 'rejected' });
    await arm();
    expect(find('protection-refusal')?.textContent).toContain('You declined to connect your wallet to your account.');
    expect(world.calls).toEqual(['/venue/protections', 'venueWallet.challenge']);
  });
});
