// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashTypedData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createApiClient } from '../../../shared/api';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import type { EmbeddedWalletClient } from './provider-client';
import { dropKey, freshKey, keepKey } from './trading-session';
import { TradingSession } from './TradingSession';

// J-wallet-22 #8 (issue 9822): the trading session panel offers no action before the read it depends on has answered.
// On main the panel showed "Approve the builder fee" while that approval was still being read, and the button went away
// when the read said it was approved: the journey's press landed on a button that was gone and waited out its 10 minutes.
// It showed "Start trading session" the same way while this sign-in's session was still being read.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  dropKey('u1');
  sessionStorage.clear();
  localStorage.clear();
});

const OWNER = '0x1111111111111111111111111111111111111111';
const DOOR = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST venue simulator', proofLevel: 'test' },
  test: true,
  builder: { address: '0x2222222222222222222222222222222222222222', feeBps: '1' },
};

/** Each read the panel makes, through the app's own client, answered only when the test says so. */
function heldApi() {
  const waiting = new Map<string, (body: unknown) => void>();
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const api = createApiClient({
    fetch: async (url) => {
      const path = new URL(String(url), 'http://app.test').pathname.replace(/^\/api\/v1/, '');
      if (path === '/venue/status') return reply(DOOR);
      if (path === '/venue/markets') return reply({ value: [] });
      return reply(await new Promise((resolve) => waiting.set(path, resolve)));
    },
  });
  const answer = async (path: string, body: unknown) => {
    const resolve = waiting.get(path);
    if (!resolve) throw new Error(`${path} was not asked`);
    await act(async () => {
      resolve(body);
      // The client reads the reply's body before it answers: a few turns of the microtask queue, no clock.
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });
  };
  return { api, answer };
}

const client = {} as EmbeddedWalletClient;
const panel = () => host.querySelector('[data-panel="trading-session"]');
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);

describe('TradingSession', () => {
  it('offers no builder-fee approval and no session start until their reads answer', async () => {
    const { api, answer } = heldApi();
    const { t } = embeddedWalletCopy.forLocale('en');
    await act(async () =>
      root.render(
        <TradingSession
          api={api}
          userId="u1"
          wallet={{ address: OWNER, providerWalletId: 'w1', test: true } as never}
          client={client}
          providerFailure={() => ''}
          t={t}
        />,
      ),
    );
    // Both reads are out: the panel says so, offers no approval, and its Start is visible but cannot be pressed.
    expect(panel()?.getAttribute('data-session-state')).toBe('reading');
    expect(button('Approve the builder fee')).toBeUndefined();
    expect(host.textContent).toContain('Reading whether your wallet has approved our builder fee…');
    expect(host.textContent).toContain('Reading your trading session on the venue…');
    expect(button('Start trading session')?.disabled).toBe(true);

    // The approval read says not approved: now, and only now, Approve is offered.
    await answer('/venue/builder-fee-approval', null);
    expect(button('Approve the builder fee')?.disabled).toBe(false);
    expect(button('Start trading session')?.disabled).toBe(true);

    // This sign-in has no session: Start can be pressed.
    await answer('/venue/session', { venueId: 'test-venue', owner: OWNER, current: null, asOf: new Date().toISOString() });
    expect(panel()?.getAttribute('data-session-state')).toBe('none');
    expect(host.textContent).not.toContain('Reading your trading session on the venue…');
    expect(button('Start trading session')?.disabled).toBe(false);
  });

  it('never offers Approve when the read says the fee is already approved', async () => {
    const { api, answer } = heldApi();
    const { t } = embeddedWalletCopy.forLocale('en');
    await act(async () =>
      root.render(
        <TradingSession
          api={api}
          userId="u1"
          wallet={{ address: OWNER, providerWalletId: 'w1', test: true } as never}
          client={client}
          providerFailure={() => ''}
          t={t}
        />,
      ),
    );
    expect(button('Approve the builder fee')).toBeUndefined();
    await answer('/venue/builder-fee-approval', { value: '1' });
    expect(button('Approve the builder fee')).toBeUndefined();
    expect(host.querySelector('[data-builder-approved]')).not.toBeNull();
  });
});

/** Every 64-hex run in `text`, at every offset, that is the private key for `address`: none may be found. */
function keysFor(address: string, text: string): string[] {
  const found: string[] = [];
  for (const run of text.toLowerCase().match(/[0-9a-f]{64,}/g) ?? []) {
    for (let i = 0; i + 64 <= run.length; i += 1) {
      const candidate = `0x${run.slice(i, i + 64)}` as const;
      try {
        if (privateKeyToAccount(candidate).address.toLowerCase() === address) found.push(candidate);
      } catch {
        /* not a valid key */
      }
    }
  }
  return found;
}
const everything = (store: Storage) =>
  Array.from({ length: store.length }, (_, i) => `${store.key(i)}=${store.getItem(store.key(i)!)}`).join('\n');

const ORDER_TYPED_DATA = {
  domain: { name: 'INTAFACED TEST venue simulator', version: '1', chainId: 1337000 },
  types: { Action: [{ name: 'kind', type: 'string' }] },
  primaryType: 'Action' as const,
  message: { kind: 'place_order' },
};
const ORDER_DIGEST = hashTypedData(ORDER_TYPED_DATA);

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
};

describe('TradingSession uncertain order across reload (#12465)', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  function liveApi(handlers: { agentAddress: string; submit: () => Response; orderByKey: (actionKey: string | null) => Response }) {
    const prepares: unknown[] = [];
    const submits: unknown[] = [];
    const byKeyReads: (string | null)[] = [];
    const api = createApiClient({
      fetch: async (url, init) => {
        const parsed = new URL(String(url), 'http://app.test');
        const path = parsed.pathname.replace(/^\/api\/v1/, '');
        if (path === '/venue/status') return json(DOOR);
        if (path === '/venue/markets') return json({ value: [{ symbol: 'BTC-USDC', kind: 'spot', orderTypes: ['limit'] }] });
        if (path === '/venue/builder-fee-approval') return json({ value: '1' });
        if (path === '/venue/session') {
          return json({
            venueId: 'test-venue',
            owner: OWNER,
            current: {
              sessionId: 'fam.1',
              actionKey: 'session-key:u1:test-venue:fam.1',
              agentAddress: handlers.agentAddress,
              validUntil: null,
              state: 'live',
              replacedBy: null,
              refusal: null,
            },
            asOf: new Date().toISOString(),
          });
        }
        if (path === '/venue/prepare') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { intent?: { clientOrderKey?: string } };
          prepares.push(body);
          return json({
            actionKey: body.intent?.clientOrderKey ?? 'order:missing',
            reused: false,
            signed: false,
            prepared: {
              digest: ORDER_DIGEST,
              typedData: ORDER_TYPED_DATA,
              venueClientOrderId: '0x00000000000000000000000000000001',
            },
          });
        }
        if (path === '/venue/submit') {
          submits.push(JSON.parse(String(init?.body ?? '{}')));
          return handlers.submit();
        }
        if (path === '/venue/orders/by-key') {
          const key = parsed.searchParams.get('actionKey');
          byKeyReads.push(key);
          return handlers.orderByKey(key);
        }
        throw new Error(`unexpected request: ${path}`);
      },
    });
    return { api, prepares, submits, byKeyReads };
  }

  const mount = async (api: ReturnType<typeof createApiClient>) => {
    const { t } = embeddedWalletCopy.forLocale('en');
    await act(async () =>
      root.render(
        <TradingSession
          api={api}
          userId="u1"
          wallet={{ address: OWNER, providerWalletId: 'w1', test: true } as never}
          client={client}
          providerFailure={() => ''}
          t={t}
        />,
      ),
    );
    await flush();
  };

  it('after an uncertain answer and a reload, reads the order back by its business key and shows its real outcome with no second venue order', async () => {
    const key = freshKey('u1');
    const expectedKey = 'order:u1:session:fam.1:1';
    const { api, prepares, submits, byKeyReads } = liveApi({
      agentAddress: key.address,
      submit: () => json({ actionKey: expectedKey, outcome: { definite: false, reason: 'timeout' } }),
      orderByKey: (actionKey) =>
        json({
          actionKey,
          venueClientOrderId: '0x00000000000000000000000000000001',
          state: 'accepted',
          order: { status: 'open' },
          asOf: new Date().toISOString(),
        }),
    });

    await mount(api);
    expect(panel()?.getAttribute('data-session-state')).toBe('on');
    await act(async () => {
      button('Place order')?.click();
    });
    await flush();
    expect(prepares).toHaveLength(1);
    expect(submits).toHaveLength(1);
    expect(host.querySelector('[data-session-said]')?.textContent).toContain('no answer came back yet');

    // Simulate a tab reload: component unmounts and the in-memory session key is lost.
    act(() => root.unmount());
    dropKey('u1');
    // Anything kept outside memory for the pending order must hold no key material.
    expect(keysFor(key.address, everything(sessionStorage))).toEqual([]);
    expect(keysFor(key.address, everything(localStorage))).toEqual([]);
    expect(everything(sessionStorage)).not.toMatch(/privateKey/);

    // After reload, the tab joins the live key from another tab under a new lane (so pendingOrder on the key is null).
    keepKey('u1', { ...key, lane: '1', nextTicket: 1, pendingOrder: null });
    root = createRoot(host);
    await mount(api);

    expect(byKeyReads).toEqual([expectedKey]);
    expect(host.querySelector('[data-session-said]')?.textContent).toContain('Order on TEST venue simulator: open.');
    expect(host.querySelector(`[data-session-orders] li[data-order-key="${expectedKey}"]`)?.textContent).toBe('open');
    // No second venue order was prepared or submitted.
    expect(prepares).toHaveLength(1);
    expect(submits).toHaveLength(1);
  });

  it('when the reloaded tab still gets unknown from svc-trade, warns that it may be open, points to Open orders, blocks a new order, and unlocks once found', async () => {
    const key = freshKey('u1');
    const expectedKey = 'order:u1:session:fam.1:1';
    let found = false;
    const { api, prepares, submits, byKeyReads } = liveApi({
      agentAddress: key.address,
      submit: () => json({ actionKey: expectedKey, outcome: { definite: false, reason: 'timeout' } }),
      orderByKey: (actionKey) =>
        found
          ? json({
              actionKey,
              venueClientOrderId: '0x00000000000000000000000000000001',
              state: 'accepted',
              order: { status: 'filled' },
              asOf: new Date().toISOString(),
            })
          : json({
              actionKey,
              venueClientOrderId: '0x00000000000000000000000000000001',
              state: 'unknown',
              reason: 'not_on_venue_yet',
              order: null,
              asOf: new Date().toISOString(),
            }),
    });

    await mount(api);
    await act(async () => {
      button('Place order')?.click();
    });
    await flush();

    // Reload: drop key, rejoin under a new lane.
    act(() => root.unmount());
    dropKey('u1');
    keepKey('u1', { ...key, lane: '1', nextTicket: 1, pendingOrder: null });
    root = createRoot(host);
    await mount(api);

    expect(byKeyReads).toEqual([expectedKey]);
    const warning = host.querySelector('[data-order-uncertain-reload]');
    expect(warning?.textContent).toContain('may already be open');
    const link = warning?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/trade/orders?product=venue&view=open');
    expect(link?.textContent).toContain('Open orders');
    // Place order is blocked until the uncertain order is resolved or checked.
    expect(button('Place order')?.disabled).toBe(true);
    await act(async () => {
      button('Place order')?.click();
    });
    await flush();
    expect(prepares).toHaveLength(1);
    expect(submits).toHaveLength(1);

    // Venue now lists the order: Check order status reads it back and unlocks Place order.
    found = true;
    await act(async () => {
      button('Check order status')?.click();
    });
    await flush();

    expect(byKeyReads).toEqual([expectedKey, expectedKey]);
    expect(host.querySelector('[data-order-uncertain-reload]')).toBeNull();
    expect(host.querySelector('[data-session-said]')?.textContent).toContain('Order on TEST venue simulator: filled.');
    expect(button('Place order')?.disabled).toBe(false);
    expect(prepares).toHaveLength(1);
    expect(submits).toHaveLength(1);
  });

  it('when the reloaded tab reads back a definite refusal, shows the refusal and clears the pending order', async () => {
    const key = freshKey('u1');
    const expectedKey = 'order:u1:session:fam.1:1';
    const { api, prepares, submits, byKeyReads } = liveApi({
      agentAddress: key.address,
      submit: () => json({ actionKey: expectedKey, outcome: { definite: false, reason: 'timeout' } }),
      orderByKey: (actionKey) =>
        json({
          actionKey,
          venueClientOrderId: '0x00000000000000000000000000000001',
          state: 'refused',
          refusal: { code: 'insufficient_balance', detail: 'Not enough USDC' },
          order: null,
          asOf: new Date().toISOString(),
        }),
    });

    await mount(api);
    await act(async () => {
      button('Place order')?.click();
    });
    await flush();

    act(() => root.unmount());
    dropKey('u1');
    keepKey('u1', { ...key, lane: '1', nextTicket: 1, pendingOrder: null });
    root = createRoot(host);
    await mount(api);

    expect(byKeyReads).toEqual([expectedKey]);
    expect(host.querySelector('[data-session-said]')?.textContent).toContain('Not enough USDC');
    expect(host.querySelector('[data-order-uncertain-reload]')).toBeNull();
    expect(button('Place order')?.disabled).toBe(false);
    expect(prepares).toHaveLength(1);
    expect(submits).toHaveLength(1);
  });

  it('after a 503 timeout on submit and a reload with no key held, reads back the real outcome even before starting a new session', async () => {
    const key = freshKey('u1');
    const expectedKey = 'order:u1:session:fam.1:1';
    const { api, prepares, submits, byKeyReads } = liveApi({
      agentAddress: key.address,
      submit: () => json({ error: { code: 'internal', message: 'gateway timeout' } }, 503),
      orderByKey: (actionKey) =>
        json({
          actionKey,
          venueClientOrderId: '0x00000000000000000000000000000001',
          state: 'accepted',
          order: { status: 'open' },
          asOf: new Date().toISOString(),
        }),
    });

    await mount(api);
    await act(async () => {
      button('Place order')?.click();
    });
    await flush();
    expect(prepares).toHaveLength(1);
    expect(submits).toHaveLength(1);

    // Reload: session key is gone and no other tab hands it over.
    act(() => root.unmount());
    dropKey('u1');
    root = createRoot(host);
    await mount(api);

    expect(panel()?.getAttribute('data-session-state')).not.toBe('on');
    expect(byKeyReads).toEqual([expectedKey]);
    expect(host.querySelector('[data-session-said]')?.textContent).toContain('Order on TEST venue simulator: open.');
    expect(prepares).toHaveLength(1);
    expect(submits).toHaveLength(1);
  });

  it('when the reloaded tab gets 404 (not on svc-trade), clears the pending order and explains nothing was placed', async () => {
    const key = freshKey('u1');
    const expectedKey = 'order:u1:session:fam.1:1';
    const { api, prepares, submits, byKeyReads } = liveApi({
      agentAddress: key.address,
      submit: () => json({ actionKey: expectedKey, outcome: { definite: false, reason: 'timeout' } }),
      orderByKey: () => json({ intafacedCode: 'trade.venue_action_unknown', message: 'no order under key' }, 404),
    });

    await mount(api);
    await act(async () => {
      button('Place order')?.click();
    });
    await flush();

    act(() => root.unmount());
    dropKey('u1');
    keepKey('u1', { ...key, lane: '1', nextTicket: 1, pendingOrder: null });
    root = createRoot(host);
    await mount(api);

    expect(byKeyReads).toEqual([expectedKey]);
    expect(host.querySelector('[data-session-said]')?.textContent).toContain('not sent to the venue');
    expect(host.querySelector('[data-order-uncertain-reload]')).toBeNull();
    expect(button('Place order')?.disabled).toBe(false);
    expect(prepares).toHaveLength(1);
    expect(submits).toHaveLength(1);
  });
});
