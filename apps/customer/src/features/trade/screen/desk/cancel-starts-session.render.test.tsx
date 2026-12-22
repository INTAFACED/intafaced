// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../../../session';
import { TestWalletProvider } from '../../../protocol';
import { forgetDeviceSessionKeys } from '../../../../shared/device-session-key';
import type { VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import { useVenueActions } from '../../venue/VenueKit';
import { DeskSessionProvider } from '../../venue/VenueSession';
import { VenueCancelMany } from './VenueOrderChanges';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const IDS = ['0xaaaa0000000000000000000000000001', '0xaaaa0000000000000000000000000002'];
const orders = IDS.map((id) => ({ symbol: 'BTC-PERP', venueClientOrderId: id, status: 'open', remaining: '1' })) as VenueOrder[];
const market = { symbol: 'BTC-PERP', kind: 'perpetual' } as VenueMarket;
const status = { venue: { id: 'test-hl', displayName: 'TEST venue' }, tradesSignedBy: 'session_key', cancelsPerAction: 20 } as VenueUp;

type Prepare = { signer: { role: string; address: string }; intent: { kind: string; orders: { venueClientOrderId: string }[] } };
const world = { agent: null as string | null, live: false, prepared: [] as Prepare[], submitted: [] as string[] };
const sign = vi.fn();
const ok = (data: unknown) => Promise.resolve({ ok: true, data });
const typedData = {
  domain: { name: 'TEST', version: '1', chainId: 421614 },
  types: { A: [{ name: 'x', type: 'string' }] },
  primaryType: 'A',
  message: { x: '1' },
};
const preparedAs = (actionKey: string, signer: unknown) => ({
  actionKey,
  sessionId: 's.1',
  prepared: { venueId: 'test-hl', signer, nonce: '1', venueClientOrderId: null, typedData, digest: `0x${'cd'.repeat(32)}` },
  reused: false,
  signed: false,
  lastOutcome: null,
});
const api = {
  rest(path: string, _schema: unknown, options: { body?: unknown } = {}) {
    const asOf = '2026-12-18T00:00:00.000Z';
    if (path === '/venue/session')
      return ok({
        venueId: 'test-hl',
        owner: OWNER,
        asOf,
        current: world.live
          ? {
              sessionId: 's.1',
              actionKey: 'session',
              agentAddress: world.agent,
              validUntil: null,
              state: 'live',
              replacedBy: null,
              refusal: null,
            }
          : null,
      });
    if (path === '/venue/session/start') {
      world.agent = /0x[0-9a-f]{40}/g.exec(JSON.stringify(options.body).replaceAll(OWNER, ''))![0];
      return ok(preparedAs('session', { role: 'owner', address: OWNER }));
    }
    if (path === '/venue/prepare') {
      const body = options.body as Prepare;
      world.prepared.push(body);
      return ok(preparedAs('cancel', body.signer));
    }
    if (path === '/venue/submit') {
      const { actionKey } = options.body as { actionKey: string };
      world.submitted.push(actionKey);
      if (actionKey === 'session') world.live = true;
      const legs = IDS.map(() => ({ definite: true, accepted: true, venueRef: null, order: null, asOf }));
      return ok({ actionKey, outcome: { definite: true, accepted: true, venueRef: null, order: null, legs, asOf }, readBack: null });
    }
    if (path === '/venue/orders/open') return ok({ asOf, value: orders });
    if (path === '/venue/positions') return ok({ asOf, value: [] });
    if (path === '/venue/protections') return ok({ protections: [] });
    return Promise.resolve({ ok: false, reason: 'error', code: 'test.not_answered', message: 'TEST: not answered here' });
  },
  call: () => ok({ connections: [] }),
};

function Box() {
  const { run } = useVenueActions(OWNER);
  const [selected, setSelected] = useState<VenueOrder[]>(orders);
  const rest = { market, markets: [market], status, owner: OWNER, run, spotOnly: false };
  return <VenueCancelMany orders={orders} selected={selected} onDone={() => setSelected([])} {...rest} />;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  forgetDeviceSessionKeys();
  sessionStorage.clear();
  Object.assign(world, { agent: null, live: false, prepared: [], submitted: [] });
  sign.mockReset().mockResolvedValue({ status: 'signed', signature: '0xwallet' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-16118', api }}>
        <TestWalletProvider value={{ status: 'connected', address: OWNER, guard: null, sign }}>
          <DeskSessionProvider owner={OWNER} status={status}>
            <Box />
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

const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => {
  await vi.waitFor(() => expect(button(name)?.disabled, name).toBe(false), { timeout: 4_000 });
  await act(async () => button(name)!.click());
};
const box = () => document.querySelector('[data-testid="venue-cancel-ask"]');

// Catches: the cancel box telling a trader to start a session and offering no way to; only the rendered box shows what it offers.
describe('cancelling orders with no trading session running', () => {
  it.each(['Cancel all in BTC-PERP (2)', 'Cancel selected (2)'])('%s: the box starts the session and then cancels', async (opener) => {
    await press(opener);
    await press('Cancel 2 orders');
    expect(world.prepared).toEqual([]);
    expect(button('Cancel 2 orders')).toBeUndefined();
    await press('Start trading session');
    await vi.waitFor(() => expect(box()?.querySelectorAll('li[data-ok="yes"]')).toHaveLength(2));
    expect(sign).toHaveBeenCalledTimes(1);
    expect(world.submitted).toEqual(['session', 'cancel']);
    expect(world.prepared).toHaveLength(1);
    expect(world.prepared[0]).toMatchObject({ signer: { role: 'agent', address: world.agent }, intent: { kind: 'cancel_orders' } });
    expect(world.prepared[0]!.intent.orders.map((o) => o.venueClientOrderId)).toEqual(IDS);
    expect(box()?.textContent).not.toContain('Refused');
  });

  // Catches: a declined approval left unsaid, or the confirmed cancel sent without a session; types pass both, and only the rendered box shows the words.
  it('approval declined: the box says so and no order is cancelled', async () => {
    sign.mockResolvedValue({ status: 'rejected' });
    await press('Cancel all in BTC-PERP (2)');
    await press('Cancel 2 orders');
    await press('Start trading session');
    await vi.waitFor(() => expect(box()?.textContent).toContain('You declined the approval in your wallet. No session was started.'));
    expect(world.submitted).toEqual([]);
    expect(world.prepared).toEqual([]);
    expect(button('Start trading session')).toBeDefined();
  });
});
