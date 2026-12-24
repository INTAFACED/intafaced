import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The services as two people see them. Each answer is under the key it was asked with, as in the real one. */
const w = vi.hoisted(() => {
  const watchers = new Set<() => void>();
  const store = <T>(value: T) => {
    let now = value;
    return {
      read: () => now,
      watch: (tell: () => void) => (watchers.add(tell), () => void watchers.delete(tell)),
      set(next: T) {
        now = next;
        for (const tell of watchers) tell();
      },
    };
  };
  const answers = new Map<string, unknown>();
  return {
    store,
    answers,
    readings: new Map<string, ReturnType<typeof store<unknown>>>(),
    userId: store<string | null>('ann'),
    owner: store<{ address: string | null; unknown: boolean }>({ address: '0xann', unknown: false }),
  };
});

vi.mock('../services', () => {
  const nothing = { data: null, failure: null, at: 0 };
  return {
    api: w.store({}),
    userId: w.userId,
    owner: w.owner,
    signIn: w.store({ session: null, restoring: false, restoreFailed: false }),
    firstStep: w.store(null),
    me: w.store(null),
    walletNow: w.store({ connected: null, address: null, chainId: null }),
    venue: w.store({}),
    listing: w.store(nothing),
    venueStatus: w.store({ up: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit: null }, closed: null }),
    madeWallet: () => w.store({ data: { value: { wallet: null, provider: null } }, failure: null, at: 1 }),
    polled: () => w.store({ value: { value: { markets: [] } }, at: 1 }),
    read: (key: string) => {
      if (!w.readings.has(key)) w.readings.set(key, w.store(w.answers.get(key) ?? nothing));
      return w.readings.get(key);
    },
    answered: (one: { data: { value: unknown } | null; failure: { message: string } | null; at: number }) =>
      one.data
        ? { value: one.data.value, at: one.at }
        : one.failure
          ? { missing: 'unread', why: one.failure.message }
          : { missing: 'loading' },
  };
});

const ok = (value: unknown) => ({ data: { value }, failure: null, at: 1_000 });
const no = { data: null, failure: { message: 'No answer.' }, at: 0 };
function account(owner: string, user: string, equity: string) {
  const all: Record<string, unknown> = {
    [`perps-account-summary:${owner}`]: ok({ asset: 'USDC', equity, free: equity, usedMargin: '0', withdrawable: equity }),
    [`b:${owner}`]: ok([{ asset: 'USDC', free: equity, locked: '0', total: equity }]),
    [`p:${owner}:true`]: ok([]),
    [`o:${owner}`]: ok([]),
    [`next-deposits:${owner}`]: ok([]),
    [`next-withdrawals:${owner}`]: ok([]),
    [`next-vaults:${owner}`]: ok([]),
    [`next-money-spaces:${user}`]: ok(null),
    [`next-money-pools:${user}`]: ok(null),
    [`next-money-venue:${user}`]: ok({ enabled: false }),
  };
  for (const [key, answer] of Object.entries(all)) w.answers.set(key, answer);
}

beforeEach(() => {
  vi.resetModules();
  w.answers.clear();
  w.readings.clear();
  w.userId.set('ann');
  w.owner.set({ address: '0xann', unknown: false });
});

describe('whose money it is', () => {
  // Catches: the balance of the last person who used this browser standing on the screen of the next one.
  it('shows the next person nothing of the one before', async () => {
    account('0xann', 'ann', '5120.25');
    const money = await import('./index');
    expect(money.ownAccount.read()).toMatchObject({ is: 'known', value: { equity: '5120.25', everything: '5120.25' } });
    expect(money.holdings.read()).toMatchObject({ value: [{ asset: 'USDC', amount: '5120.25', where: 'trading' }] });

    // somebody else signs in, and nothing of theirs was read yet
    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    for (const one of [money.ownAccount, money.holdings, money.places, money.gaps, money.mayLeave]) expect(one.read().is).toBe('loading');

    w.userId.set(null);
    w.owner.set({ address: null, unknown: false });
    for (const one of [money.ownAccount, money.holdings, money.places, money.mayLeave]) expect(one.read()).toMatchObject({ is: 'unknown' });
  });

  // Catches: an exchange that doesn't answer shown as an account with nothing in it.
  it('says that it doesn’t know when the exchange is silent', async () => {
    account('0xann', 'ann', '1');
    for (const key of ['perps-account-summary:0xann', 'b:0xann']) w.answers.set(key, no);
    const money = await import('./index');
    expect(money.ownAccount.read()).toMatchObject({ is: 'unknown' });
    expect(money.mayLeave.read()).toMatchObject({ is: 'unknown', why: 'What may leave can’t be read right now.' });
    expect(money.gaps.read()).toMatchObject({ is: 'known' });
  });
});
