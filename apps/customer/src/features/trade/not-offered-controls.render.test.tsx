// @vitest-environment happy-dom
// A control that sends an intent kind the real venue adapter refuses `not_offered` before signing
// (packages/venue-hyperliquid/src/not-offered.ts) is offered only once the venue answers the read that feature needs.
// On the beta's venue the read is refused `not_offered`, so the room says the venue doesn't offer it and draws no
// field or button that would ask the person to sign something the adapter then refuses. On a venue that answers the read
// (the TEST simulator), the same controls stay. Sub-accounts are read by one gate and opened by another: a venue may list
// the ones it holds and still open none and move nothing into them, so opening and moving wait on its `subAccountActions`.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VenueMarket } from './venue-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOT_OFFERED = { ok: false, code: 'trade.venue.not_offered', message: 'not offered by this venue' } as const;
const ANSWERED = { asOf: '2026-12-07T10:00:00.000Z', value: [] as never[] };

/** What the venue answers each read keyed by its first segment (`subs`, `mm`): refused, or answered with nothing held. */
const reads = vi.hoisted(() => ({ answer: 'refused' as 'refused' | 'answered' }));
const readOf = (key: string, answered: unknown) => {
  const named = /^(subs|mm):/.test(key);
  const data = named && reads.answer === 'answered' ? answered : named ? null : ANSWERED;
  return { data, failure: data ? null : NOT_OFFERED, reload: () => undefined, live: false };
};

vi.mock('./venue/shared-read', async (original) => ({
  ...(await original<object>()),
  useVenueRead: (_load: unknown, key: string) =>
    readOf(key, key.startsWith('mm:') ? { asOf: ANSWERED.asOf, value: { free: '0', locked: '0', total: '0' } } : ANSWERED),
}));
vi.mock('../protocol', async (original) => ({
  ...(await original<object>()),
  usePolled: (_load: unknown, key: string) => readOf(key, ANSWERED),
}));
vi.mock('./venue/venue-words', async (original) => ({
  ...(await original<object>()),
  useVenueApi: () => ({}),
}));

const { SubAccountsPanel } = await import('./venue/SubAccounts');
const { SubAccounts } = await import('./positions/AllVenuesPositions');
const { MarketMarginStep } = await import('../../screens/trade/futures/VenueFuturesDesk');

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeEach(() => {
  reads.answer = 'refused';
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function draw(node: React.ReactNode): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

const run = vi.fn();
const buttons = (el: Element) => [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());
const fields = (el: Element) => [...el.querySelectorAll('input')].map((i) => i.getAttribute('aria-label'));

// Only the fields the margin step reads: its symbol and the deployer's margin account.
const MARKET_FIELDS: Pick<VenueMarket, 'symbol' | 'marginAccount'> = {
  symbol: 'xyz:TEST-PERP',
  marginAccount: { known: true, value: { name: 'TEST deployer margin', collateralAsset: 'USDC', marginMode: 'isolated' } },
};
const MARKET = MARKET_FIELDS as VenueMarket;

it('the venue room offers no sub-account to open where the venue refuses sub-accounts, and says so', () => {
  const el = draw(
    <SubAccountsPanel
      owner="0xowner"
      balances={null}
      status={{ test: true, subAccountActions: true }}
      run={run}
      onMoved={() => undefined}
    />,
  );
  expect(el.querySelector('[data-line="not-published"]')?.textContent).toBe('This venue offers no sub-accounts.');
  expect(buttons(el)).not.toContain('Open sub-account');
  expect(fields(el)).not.toContain('Name for a new sub-account');
});

it('the venue room still offers a sub-account to open where the venue answers its sub-accounts and opens them', () => {
  reads.answer = 'answered';
  const el = draw(
    <SubAccountsPanel
      owner="0xowner"
      balances={null}
      status={{ test: true, subAccountActions: true }}
      run={run}
      onMoved={() => undefined}
    />,
  );
  expect(buttons(el)).toContain('Open sub-account');
  expect(el.querySelector('[data-line="not-published"]')).toBeNull();
  expect(el.querySelector('[data-line="not-opened"]')).toBeNull();
});

it('the venue room offers no sub-account to open where the venue lists its sub-accounts but opens none, and says so', () => {
  reads.answer = 'answered';
  const el = draw(
    <SubAccountsPanel
      owner="0xowner"
      balances={null}
      status={{ test: true, subAccountActions: false }}
      run={run}
      onMoved={() => undefined}
    />,
  );
  expect(el.querySelector('[data-line="not-opened"]')?.textContent).toBe(
    'This venue opens no sub-account and moves nothing into one from here.',
  );
  expect(buttons(el)).not.toContain('Open sub-account');
  expect(fields(el)).not.toContain('Name for a new sub-account');
});

const VENUE = {
  id: 'hyperliquid-testnet',
  name: 'TEST venue',
  down: null,
  modes: ['one_way'],
  moves: false,
  opensSubAccounts: true,
} as const;

it('the all-venues positions offer no sub-account to open on a venue that refuses sub-accounts, and say so', () => {
  const el = draw(
    <SubAccounts owner="0xowner" venue={VENUE} mainRows={[]} marketOf={() => null as never} run={run} onDone={() => undefined} />,
  );
  expect(el.querySelector('[data-line="not-published"]')).not.toBeNull();
  expect(el.querySelectorAll('button')).toHaveLength(0);
  expect(el.querySelectorAll('input')).toHaveLength(0);
});

it('the all-venues positions still offer a sub-account to open on a venue that answers its sub-accounts', () => {
  reads.answer = 'answered';
  const el = draw(
    <SubAccounts owner="0xowner" venue={VENUE} mainRows={[]} marketOf={() => null as never} run={run} onDone={() => undefined} />,
  );
  expect(el.querySelectorAll('button').length).toBeGreaterThan(0);
  expect(el.querySelector('[data-line="not-published"]')).toBeNull();
});

it('the all-venues positions offer no sub-account to open on a venue that lists its sub-accounts but opens none, and say so', () => {
  reads.answer = 'answered';
  const el = draw(
    <SubAccounts
      owner="0xowner"
      venue={{ ...VENUE, opensSubAccounts: false }}
      mainRows={[]}
      marketOf={() => null as never}
      run={run}
      onDone={() => undefined}
    />,
  );
  expect(el.querySelector('[data-line="not-opened"]')?.textContent).toBe(
    'TEST venue opens no sub-account and moves no margin between accounts from here.',
  );
  expect(el.querySelectorAll('button')).toHaveLength(0);
  expect(el.querySelectorAll('input')).toHaveLength(0);
});

it('a market’s own margin account offers no move in or out where the venue refuses it, and says so', () => {
  const el = draw(<MarketMarginStep market={MARKET} owner="0xowner" run={run} test />);
  expect(el.querySelector('[data-testid="venue-market-margin-name"]')?.textContent).toBe('TEST deployer margin');
  expect(el.querySelector('[data-line="not-published"]')).not.toBeNull();
  expect(el.querySelector('[role="alert"]')).toBeNull();
  expect(el.querySelectorAll('button')).toHaveLength(0);
  expect(el.querySelectorAll('input')).toHaveLength(0);
});

it('a market’s own margin account still offers the move where the venue answers it', () => {
  reads.answer = 'answered';
  const el = draw(<MarketMarginStep market={MARKET} owner="0xowner" run={run} test />);
  expect(buttons(el)).toEqual(['Sign a move into this market’s margin', 'Sign a move back to your main account']);
  expect(el.querySelector('[data-line="not-published"]')).toBeNull();
});
