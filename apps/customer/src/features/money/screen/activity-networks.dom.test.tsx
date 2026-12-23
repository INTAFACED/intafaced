// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { APP_CHAIN_ID, TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';

const OWNER = '0x00000000000000000000000000000000000000aa';
const VENUE_CHAIN = 421614;
const STATUS = { available: true, test: true, chainId: VENUE_CHAIN, venue: { id: 'test-venue', displayName: 'TEST venue' } };

const venue = vi.hoisted(() => ({ unread: false }));
vi.mock('../../../data/activity', async (original) => ({
  ...(await original<typeof import('../../../data/activity')>()),
  useActivity: () => ({ status: 'refused', code: 'bank.capability_required' }),
}));
vi.mock('../../trade', async (original) => ({
  ...(await original<typeof import('../../trade')>()),
  // The venue's network isn't known while its status is unread, so the wallet's own guard says no to trading.
  useTradingAddress: () => (venue.unread ? null : '0x00000000000000000000000000000000000000aa'),
  useVenueMode: () =>
    venue.unread
      ? { mode: 'off', unread: true }
      : {
          mode: 'on',
          status: { available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } },
        },
}));

import Activity from './Activity';
import { NO_FILTERS } from './activity-filter';
import MoneyScreen from './index';
import { SourceActivity } from './SourceActivity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const paid = (hash: string, symbol: string, amount: string) => ({
  hash,
  timestamp: 1_766_404_800,
  from: '0x00000000000000000000000000000000000000f1',
  to: '0x00000000000000000000000000000000000000e1',
  status: 'success',
  transfers: [
    {
      token: { address: '0x00000000000000000000000000000000000000e1', symbol, decimals: 6 },
      from: '0x00000000000000000000000000000000000000f1',
      to: OWNER,
      amount,
      direction: 'in',
    },
  ],
  native: [],
});
const FROM = '0x00000000000000000000000000000000000000f1';
/** ETH that arrived straight from somebody, or that left. */
const eth = (hash: string, direction: 'in' | 'out', amount: string) => {
  const [from, to] = direction === 'in' ? [FROM, OWNER] : [OWNER, FROM];
  return { hash, timestamp: 1_766_404_800, from, to, status: 'success', transfers: [], native: [{ from, to, amount, direction }] };
};
const page = (rows: unknown[], asOfHeight: number | null = 16, traced = true) => ({ data: { rows, asOfHeight, traced }, failure: null });
const FAILED = { data: null, failure: { ok: false, reason: 'unreachable', status: 503, message: 'TEST' } };
const ON_BASE = page([paid(`0x${'ab'.repeat(32)}`, 'TESTUSD', '200000000')]);
const NOT_LISTED = page([], null);
const VENUE = {
  fills: [],
  deposits: [],
  depositsOffered: true,
  arrivals: [],
  withdrawals: [],
  conversions: [],
  orders: [],
  funding: [],
  missing: false,
  asOf: '2026-12-22T12:00:00.000Z',
};
const unanswered = async () => ({ ok: false as const, reason: 'unreachable' as const, status: 503, message: 'TEST' });

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  venue.unread = false;
});

async function open(product: 'desktop' | 'phone', screen: ReactNode, onVenue: unknown, onApp: unknown) {
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: product === 'desktop' }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root!.render(
      <TestResourceProvider value={() => ({ resource: { status: 'loading' }, reload: () => undefined })}>
        <TestSessionProvider value={{ api: { rest: unanswered, call: unanswered }, userId: 'u1' }}>
          <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: VENUE_CHAIN }}>
            <TestPolledProvider
              value={(_load, key) => ({
                ...((key.startsWith(`activity:wallet:${VENUE_CHAIN}:`)
                  ? onVenue
                  : key.startsWith(`activity:wallet:${APP_CHAIN_ID}:`)
                    ? onApp
                    : { data: key.startsWith('activity:venue:') ? VENUE : null, failure: null }) as { data: never; failure: null }),
                reload: () => undefined,
              })}
            >
              {screen}
            </TestPolledProvider>
          </TestWalletProvider>
        </TestSessionProvider>
      </TestResourceProvider>,
    ),
  );
  return {
    text: document.body.textContent ?? '',
    lines: [...document.querySelectorAll('[data-testid="money-act"][data-source="wallet"]')].map((row) => row.textContent ?? ''),
  };
}

describe.each(['desktop', 'phone'] as const)('Activity on the %s reads both networks of the wallet (#16539)', (product) => {
  // Catches: a payment to the address Receive gives with no line in Activity, and an explorer that doesn't read the other
  // network passing for a wallet where nothing moved; both answers have one type.
  it('lists the payment that arrived on Base Sepolia, and says Arbitrum Sepolia isn’t read', async () => {
    const { text, lines } = await open(product, <Activity search="" />, NOT_LISTED, ON_BASE);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('200');
    expect(lines[0]).toContain('Base Sepolia');
    expect(text).toContain('Your wallet’s transfers on Arbitrum Sepolia can’t be read here, so none are listed.');
  });

  // Catches: a payment on Arbitrum Sepolia with no line, or a read of some coins since some day passing for the whole wallet
  // (#16785); a page with and without its coverage is the same type.
  it('lists the payment that arrived on Arbitrum Sepolia, and says which coins were looked for and since when', async () => {
    const usdc = page([paid(`0x${'cd'.repeat(32)}`, 'USDC', '5000000')], 340);
    const onVenue = { ...usdc, data: { ...usdc.data, coverage: { tokens: ['USDC'], since: 1_790_856_000 } } };
    const { text, lines } = await open(product, <Activity search="" />, onVenue, page([]));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Arbitrum Sepolia');
    expect(text).toContain('On Arbitrum Sepolia, only your wallet’s USDC transfers since 1 Oct');
    expect(text).not.toContain('can’t be read here');
    expect(text).not.toContain('Some ETH');
  });

  // Catches: ETH that arrived on Arbitrum Sepolia with no line (#16945), or a list that a contract's ETH is missing from passing
  // for a whole one; both answers have one type.
  it('lists the ETH that arrived on Arbitrum Sepolia, and says when some that a contract moved may be missing', async () => {
    for (const traced of [true, false]) {
      act(() => root?.unmount());
      document.body.replaceChildren();
      const coverage = { tokens: ['ETH', 'USDC'], since: 1_790_856_000 };
      const arrived = page([eth(`0x${'e1'.repeat(32)}`, 'in', '1500000000000000001')], 340);
      const { text, lines } = await open(
        product,
        <Activity search="" />,
        { ...arrived, data: { ...arrived.data, traced, coverage } },
        page([]),
      );
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/Received ETH.*Arbitrum Sepolia.*\+1\.5/);
      expect(text).toContain('On Arbitrum Sepolia, only your wallet’s ETH, USDC transfers since 1 Oct');
      expect(text.includes('Some ETH that a contract moved there may be missing.')).toBe(!traced);
    }
  });

  // Catches: one network's failure hiding what the other one answered, or passing without a word.
  it('keeps what was read and names the network that failed', async () => {
    const { text, lines } = await open(product, <Activity search="" />, page([paid(`0x${'cd'.repeat(32)}`, 'USDC', '5000000')]), FAILED);
    expect(lines).toHaveLength(1);
    expect(text).toContain('Your wallet (Base Sepolia)');
  });

  // Catches: "What makes this number" for a coin on Base Sepolia opening on nothing.
  it('the records behind a coin list its arrival and say what was read on each network', async () => {
    const records = (
      <SourceActivity status={STATUS as never} filters={NO_FILTERS} asset="TESTUSD" hidden={false} source="wallet" includeOrders={false} />
    );
    const { text, lines } = await open(product, records, FAILED, ON_BASE);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Your wallet on Base Sepolia');
    expect(text).toContain('Your wallet’s transfers on Base Sepolia, read from the chain at block 16.');
    expect(text).toContain('Your wallet’s transfers on Arbitrum Sepolia couldn’t be read from the chain right now');
  });

  // Catches: ETH that arrived in the wallet, or left it, with no line (#16783), or a list that may miss some passing for a whole
  // one; each is a valid page.
  it('lists the ETH that arrived and the ETH that left, and says when some may be missing', async () => {
    const moved = [eth(`0x${'e1'.repeat(32)}`, 'in', '1500000000000000001'), eth(`0x${'e2'.repeat(32)}`, 'out', '250000000000000000')];
    const activity = await open(product, <Activity search="" />, NOT_LISTED, page(moved));
    expect(activity.lines).toHaveLength(2);
    expect(activity.lines[0]).toMatch(/Received ETH.*Base Sepolia.*\+1\.5/);
    expect(activity.lines[1]).toMatch(/Sent ETH.*Base Sepolia.*−0\.25/);
    const PARTLY = 'ETH that a contract moved in or out of your wallet on Base Sepolia couldn’t all be read';
    for (const traced of [true, false]) {
      act(() => root?.unmount());
      document.body.replaceChildren();
      const records = (
        <SourceActivity status={STATUS as never} filters={NO_FILTERS} asset="ETH" hidden={false} source="wallet" includeOrders={false} />
      );
      const behind = await open(
        product,
        records,
        NOT_LISTED,
        page([...moved, paid(`0x${'ab'.repeat(32)}`, 'TESTUSD', '200000000')], 16, traced),
      );
      expect(behind.lines).toHaveLength(2);
      expect(behind.lines[0]).toContain('1.500000000000000001');
      expect(behind.text.includes(PARTLY)).toBe(!traced);
    }
  });

  // Catches: the wallet's Network naming only the venue's, above lines from the other one (#16811): both are a valid chain id.
  it('the records behind a coin name every network the wallet was read on', async () => {
    const records = (
      <SourceActivity status={STATUS as never} filters={NO_FILTERS} asset="TESTUSD" hidden={false} source="wallet" includeOrders={false} />
    );
    const { lines } = await open(product, records, NOT_LISTED, ON_BASE);
    expect(lines[0]).toContain('Your wallet on Base Sepolia');
    expect(document.querySelector('[data-testid="venue-wallet"] dl')?.textContent).toContain(
      'NetworksArbitrum Sepolia (421614), Base Sepolia (84532)',
    );
  });

  // Catches: the wallet's own lines gone while the trading account's status can't be read, or that gap not said (#16810);
  // every branch is a valid page, so types and lint can't tell them apart.
  it('the records behind a coin stay when the trading account can’t be read, and say so only where it matters', async () => {
    venue.unread = true;
    const records = (source: string) => (
      <MoneyScreen path="/money/balance/TESTUSD" search={`?source=${source}`} params={{ asset: 'TESTUSD' }} />
    );
    const UNREAD = 'Your trading account can’t be read right now.';
    for (const source of ['wallet', 'all']) {
      const { text, lines } = await open(product, records(source), FAILED, ON_BASE);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('Your wallet on Base Sepolia');
      expect(text).toContain(`${UNREAD} If it uses another network, your wallet’s transfers there aren’t listed.`);
      act(() => root?.unmount());
      document.body.replaceChildren();
    }
    const none = await open(product, records('wallet'), FAILED, page([]));
    expect(none.text).toContain('Couldn’t load');
    expect(none.text).not.toContain('No matches');
    act(() => root?.unmount());
    document.body.replaceChildren();
    expect((await open(product, records('partner'), FAILED, ON_BASE)).text).not.toContain(UNREAD);
  });
});
