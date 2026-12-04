// @vitest-environment happy-dom
// Home, opened from the screen registry, for a person who trades from their own INTAFACED wallet and has no other wallet
// connected: the venue reports a deposit in that wallet's account, so Get started reads Add money done and Open
// positions and orders reads the account, never asking them to connect a wallet.
import { act, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { recordedVenueAccount, type RecordedVenueAccount } from '../features/trade/venue/recorded-venue.testkit';

const USER_ID = '00000000-0000-4000-8000-000000000001';
const venue: { account: RecordedVenueAccount | null } = { account: null };
const asked: string[] = [];

const refused = (path: string) => ({
  ok: false as const,
  reason: 'not_found' as const,
  status: 404,
  code: 'test.unanswered',
  message: path,
});

function procedureAnswer(name: string): unknown {
  const owner = venue.account?.owner;
  if (name === 'protocol.venueWallet.status') return { connections: [] };
  if (name === 'protocol.embeddedWallet.status' && owner)
    return {
      provider: { id: 'test', displayName: 'TEST wallet keeper', test: true, capabilities: { export: false, recovery: false } },
      wallet: {
        address: owner,
        providerWalletId: 'test-wallet-1',
        provider: 'test',
        idempotencyKey: `wallet:embedded:${USER_ID}`,
        createdAt: '2026-11-28T00:00:00.000Z',
        test: true,
        holdsKey: false,
      },
      gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
    };
  return undefined;
}

const DOOR_READS: Record<string, (account: RecordedVenueAccount) => unknown> = {
  '/venue/balances': (account) => account.balances,
  '/venue/positions': (account) => account.positions,
  '/venue/orders/open': (account) => account.orders,
};

const answered = {
  call: async (record: { name: string; output: { parse: (value: unknown) => unknown } }) => {
    asked.push(record.name);
    const answer = procedureAnswer(record.name);
    if (answer === undefined) return refused(record.name);
    return { ok: true as const, data: record.output.parse(answer) };
  },
  rest: async (
    path: string,
    schema: { safeParse: (v: unknown) => { success: boolean; data?: unknown } },
    opts: { query?: Record<string, string | undefined> } = {},
  ) => {
    asked.push(path);
    const account = venue.account;
    const read = DOOR_READS[path];
    if (!account || !read || opts.query?.owner?.toLowerCase() !== account.owner.toLowerCase()) return refused(path);
    const parsed = schema.safeParse({ venueId: 'hyperliquid-testnet', value: read(account), asOf: '2026-11-28T00:00:00.000Z' });
    return parsed.success ? { ok: true as const, data: parsed.data } : refused(path);
  },
};

// Any other door the client has (a call by name included) is refused, so Home shows those parts unread.
const api = new Proxy(answered, {
  get: (target, key) =>
    key in target || typeof key === 'symbol' || key === 'then' ? Reflect.get(target, key) : async () => refused(String(key)),
});

vi.mock('../features/session/session', async (original) => ({
  ...(await original<typeof import('../features/session/session')>()),
  useSession: () => ({
    api,
    userId: USER_ID,
    session: { userId: USER_ID, accessToken: 'test-token' },
    mode: 'Personal',
    profiles: { business: null },
    restoring: false,
    restoreFailed: false,
    subAccountWaiting: false,
  }),
  useApi: () => api,
}));

const { screens } = await import('./screens');

async function openHome(): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const Home = screens.home;
  await act(async () => {
    createRoot(host).render(
      <Suspense fallback={null}>
        <Home path="/" search="" params={{}} />
      </Suspense>,
    );
  });
  await vi.waitFor(
    () => {
      expect(host.querySelector('[data-step="deposit"]:not([data-status="checking"])')).not.toBeNull();
      expect(host.querySelector('[data-testid="home-open"] [data-state]')).not.toBeNull();
    },
    { timeout: 20000 },
  );
  return host;
}

describe('Home for a funded person trading from their own INTAFACED wallet', () => {
  it('reads Add money done and their venue account, and never asks them to connect a wallet', async () => {
    venue.account = await recordedVenueAccount('frozen-2026-12-04-J-derivatives-01');
    expect(venue.account.balances.some((balance) => /[1-9]/.test(balance.total))).toBe(true);
    expect(venue.account.positions.length + venue.account.orders.length).toBe(0);

    const host = await openHome();

    expect(host.querySelector('[data-step="deposit"]')?.getAttribute('data-status')).toBe('done');
    expect(host.querySelector('[data-testid="home-open"] [data-state]')?.getAttribute('data-state')).toBe('none');
    expect(host.textContent).not.toContain('Connect a wallet');
    expect(asked).toContain('/venue/balances');
  }, 30000);
});
