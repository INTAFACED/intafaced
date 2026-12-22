// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetDeviceSessionKeys } from '../../../../shared/device-session-key';
import { TestSessionProvider } from '../../../session';
import { TestWalletProvider } from '../../../protocol';
import type { VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import { useVenueActions } from '../../venue/VenueKit';
import { DeskSessionProvider } from '../../venue/VenueSession';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { BreakevenAnswer } from './BreakevenAnswer';
import { BreakevenReview } from './BreakevenReview';
import { useBreakeven } from './use-breakeven';
import { CloseControl } from './VenueBlotter';
import { ReverseDialog } from './VenueProtect';
import { useDeskSigning } from '../../venue/VenueKit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const ASOF = '2026-12-22T00:00:00.000Z';
const market = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  tickSize: '1',
  lotSize: '0.0001',
  minOrderNotional: '10',
  mark: { known: true, value: '60000' },
} as VenueMarket;
const long = {
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.5',
  entryPrice: '59000',
  markPrice: '60000',
  unrealisedPnl: '500',
  marginMode: 'isolated',
  margin: '3000',
  leverageBps: 100000,
  liquidationPrice: { known: false },
} as VenuePosition;
const status = { venue: { id: 'test-hl', displayName: 'TEST venue' }, tradesSignedBy: 'session_key' } as VenueUp;

type Prepare = { signer: { role: string; address: string }; intent: { kind: string } };
const world = {
  agent: null as string | null,
  session: 'none' as 'none' | 'live' | 'ended',
  refusesOnce: null as string | null,
  prepared: [] as Prepare[],
  submitted: [] as string[],
};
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
const sessionApi = {
  rest(path: string, _schema: unknown, options: { body?: unknown } = {}) {
    if (path === '/venue/session')
      return ok({
        venueId: 'test-hl',
        owner: OWNER,
        asOf: ASOF,
        current:
          world.session === 'none'
            ? null
            : {
                sessionId: 's.1',
                actionKey: 'session',
                agentAddress: world.agent,
                validUntil: null,
                state: world.session,
                replacedBy: null,
                refusal: null,
              },
      });
    if (path === '/venue/session/start') {
      world.agent = /0x[0-9a-f]{40}/g.exec(JSON.stringify(options.body).replaceAll(OWNER, ''))![0];
      return ok(preparedAs('session', { role: 'owner', address: OWNER }));
    }
    return Promise.resolve({ ok: false, reason: 'error', code: 'test.not_answered', message: 'TEST: not answered here' });
  },
  call: () => ok({ connections: [] }),
};
const list = (value: unknown) => ok({ asOf: ASOF, value });
const venue = {
  positions: () => list([long]),
  openOrders: () => list([]),
  protections: () => ok({ protections: [] }),
  bestPrices: () => Promise.resolve({ ok: false, reason: 'error', message: 'TEST' }),
  preview: (_owner: string, intent: { symbol: string }) =>
    ok({
      venueId: 'test-hl',
      asOf: ASOF,
      value: { symbol: intent.symbol, venueFee: { known: false }, builderFee: { known: false }, perpetual: null },
    }),
  breakeven: () =>
    ok({
      symbol: 'BTC-PERP',
      side: 'sell',
      quantity: '0.5',
      entryPrice: '59000',
      openingFees: '1',
      closeFeeBps: '5',
      exactPrice: '59030',
      triggerPrice: '59030',
      replaces: [],
      next: 'call_again',
      steps: [{ does: 'place_stop', ...preparedAs('breakeven', { role: 'agent', address: world.agent }) }],
    }),
  prepare: (body: Prepare) => {
    const code = world.refusesOnce;
    if (code) {
      world.refusesOnce = null;
      world.session = 'ended';
      return Promise.resolve({ ok: false, reason: 'error', code, message: 'TEST: your session ended' });
    }
    world.prepared.push(body);
    return ok(preparedAs('exit', body.signer));
  },
  submit: (actionKey: string) => {
    world.submitted.push(actionKey);
    if (actionKey === 'session') world.session = 'live';
    const order = { filled: '0.5', amount: '0.5', status: 'filled', remaining: '0' };
    return ok({ actionKey, outcome: { definite: true, accepted: true, venueRef: null, order, asOf: ASOF }, readBack: null });
  },
};

function Breakeven() {
  const breakeven = useBreakeven(OWNER, () => undefined, useDeskSigning());
  return (
    <>
      <button onClick={() => breakeven.run('BTC-PERP', 'row')}>Breakeven</button>
      <BreakevenAnswer note={breakeven.noteAt('row', 'BTC-PERP')} openOrders={[]} again={() => breakeven.run('BTC-PERP', 'row')} />
      {breakeven.review.shown ? <BreakevenReview review={breakeven.review} shown={breakeven.review.shown} /> : null}
    </>
  );
}

function Desk() {
  const { run } = useVenueActions(OWNER);
  const [reversing, setReversing] = useState(false);
  return (
    <>
      <CloseControl
        position={long}
        old={false}
        figuresAsOf={ASOF}
        market={market}
        owner={OWNER}
        run={run}
        closeSlippageBps={50}
        onDone={() => undefined}
      />
      <button onClick={() => setReversing(true)}>Reverse</button>
      {reversing ? (
        <ReverseDialog
          snapshot={long}
          live={long}
          market={market}
          owner={OWNER}
          run={run}
          together={false}
          worstPrice={() => '59700'}
          onDone={() => undefined}
          onClose={() => setReversing(false)}
          onSetStop={() => undefined}
        />
      ) : null}
      <Breakeven />
    </>
  );
}

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(ASOF) });
  forgetDeviceSessionKeys();
  sessionStorage.clear();
  Object.assign(world, { agent: null, session: 'none', refusesOnce: null, prepared: [], submitted: [] });
  sign.mockReset().mockResolvedValue({ status: 'signed', signature: '0xwallet' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestVenueProvider api={venue}>
        <TestSessionProvider value={{ userId: 'u-36', api: sessionApi }}>
          <TestWalletProvider value={{ status: 'connected', address: OWNER, guard: null, sign }}>
            <DeskSessionProvider owner={OWNER} status={status}>
              <Desk />
            </DeskSessionProvider>
          </TestWalletProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => {
  await vi.waitFor(() => expect(button(name)?.disabled, name).toBe(false), { timeout: 4_000 });
  await act(async () => button(name)!.click());
};
const EXITS = [
  ['Close 100%', 'Confirm close', 'place_order'],
  ['Reverse', 'Sign the reverse', 'place_order'],
] as const;

describe('getting out of a position with no trading session running', () => {
  // Catches: a review whose confirm can only be refused, because nobody holds a key to sign it; only the rendered review shows what it offers.
  it.each(EXITS)('%s: the review starts the session where it stands, and one confirm then sends', async (opener, confirm, kind) => {
    await press(opener);
    await vi.waitFor(() => expect(button('Start trading session')).toBeDefined(), { timeout: 4_000 });
    expect(button(confirm)).toBeUndefined();
    await press('Start trading session');
    await vi.waitFor(() => expect(button(confirm)).toBeDefined(), { timeout: 4_000 });
    expect(document.activeElement?.textContent).toContain('Trading session on');
    expect(world.submitted).toEqual(['session']);
    await press(confirm);
    await vi.waitFor(() => expect(world.submitted.length).toBeGreaterThan(1));
    expect(sign).toHaveBeenCalledTimes(1);
    expect(world.prepared[0]).toMatchObject({ signer: { role: 'agent', address: world.agent }, intent: { kind, reduceOnly: true } });
  });

  // Catches: Breakeven answering "start a session" and leaving the trader to find where; the button's note has no types behind it.
  it('Breakeven: the session starts there and the review opens by itself', async () => {
    await press('Breakeven');
    await press('Start trading session');
    await vi.waitFor(() => expect(document.querySelector('[data-testid="breakeven-review"]')).not.toBeNull(), { timeout: 4_000 });
    expect(button('Confirm stop to entry')).toBeDefined();
    expect(world.submitted).toEqual(['session']);
  });

  // Catches: a session that ended between the review and the confirm throwing the review away; no schema says what the screen does next.
  it('a session that ended while the review was open: the same review comes back with the start step', async () => {
    await press('Close 100%');
    await press('Start trading session');
    world.refusesOnce = 'trade.venue_session_signed_out';
    await press('Confirm close');
    await vi.waitFor(() => expect(button('Start trading session')).toBeDefined(), { timeout: 4_000 });
    expect(document.querySelector('[data-testid="venue-close-review"]')).not.toBeNull();
    expect(world.submitted).toEqual(['session']);
  });

  // Catches: an approval the trader declined leaving the review without a way on, or sending the close unsigned.
  it('approval declined: the review says so, keeps the start step and sends nothing', async () => {
    sign.mockResolvedValue({ status: 'rejected' });
    await press('Close 100%');
    await press('Start trading session');
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="venue-close-review"]')?.textContent).toContain(
        'You declined the approval in your wallet',
      ),
    );
    expect(button('Start trading session')).toBeDefined();
    expect(button('Confirm close')).toBeUndefined();
    expect(world.submitted).toEqual([]);
  });
});
