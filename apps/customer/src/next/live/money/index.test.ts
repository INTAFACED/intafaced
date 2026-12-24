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
      if (!w.readings.has(key)) w.readings.set(key, w.store(w.answers.get(key.startsWith('next-passage:') ? 'passage' : key) ?? nothing));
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

/** 1,000 came in five days ago, and trading made 20.50 of it since. */
function history(owner: string) {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const line = (...of: [number, string][]) => ({ known: true, value: of.map(([days, value]) => ({ at: ago(days), value })) });
  const record = ok({ pnl: line([6.9, '0'], [2, '0'], [0, '20.5']), accountValue: line([6.9, '0'], [2, '1000'], [0, '1020.5']) });
  for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:${owner}:${range}`, record);
  for (const list of ['fills-all', 'funding-all', 'departures', 'landings', 'left']) w.answers.set(`next-${list}:${owner}`, ok([]));
  const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: ago(5) };
  w.answers.set(`next-arrived:${owner}`, ok([came]));
  const passage = { network: 'Test', chainId: 1, from: 0, coins: null, rows: [] };
  w.answers.set('passage', ok(passage));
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

  // Catches: a split of last week with a list missing, which would tell a deposit as a gain, and one person's week on the next one's screen.
  it('tells what changed only while every list answers, and only to the person it belongs to', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { change, changeUntil, worth } = await import('./then');
    expect(change('1W', 'everything').read()).toMatchObject({
      is: 'known',
      value: { from: '0', to: '1020.5', deposits: '1000', withdrawals: '0', trading: '20.5', coins: '0', funding: '0', fees: '0' },
    });
    expect(worth('1W', 'everything').read()).toMatchObject({ value: [{ v: 0 }, { v: 1000 }, { v: 1020.5 }] });
    expect(changeUntil('1W', Date.now() - 2 * 86_400_000, 'everything')).toMatchObject({ to: '1000', deposits: '1000', trading: '0' });

    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    expect(change('1W', 'everything').read().is).toBe('loading');
    expect(changeUntil('1W', Date.now(), 'everything')).toBeNull();
  });
  it('says that it doesn’t know what changed when a list is silent', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('next-arrived:0xann', no);
    const { change } = await import('./then');
    expect(change('1W', 'everything').read()).toEqual({ is: 'unknown', why: 'Your deposits at the exchange couldn’t be read.' });
  });

  // Catches: the list, the days or the people of the last person who used this browser on the screen of the next one.
  it('opens the money rooms only to the person they belong to, and names the list that is silent', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    const list = money.activity({ what: 'money' });
    expect(money.activity({ what: 'money' })).toBe(list);
    expect(list.read()).toMatchObject({ is: 'known', value: { lines: [{ amount: '1000' }], sums: { in: '1000', net: '1000' }, gaps: [] } });
    expect(money.moves.read()).toMatchObject({ value: [{ kind: 'receive', state: 'arrived' }] });

    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    const rooms = [
      list,
      money.moves,
      money.people,
      money.ways,
      money.statements,
      money.years!,
      money.days!('1M'),
      money.results('1M'),
      money.fees,
    ];
    for (const one of rooms) expect(one.read().is).toBe('loading');
    expect(await money.file({ activity: {} })).toMatchObject({ refused: 'money.unread' });
  });
  it('shows the lines it has and names what is missing, but books no day from half a list', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('next-fills-all:0xann', no);
    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    const why = 'Your trades at the exchange couldn’t be read';
    expect(money.activity().read()).toMatchObject({ is: 'known', value: { lines: [{ amount: '1000' }], gaps: [why] } });
    for (const one of [money.days!('1M'), money.years!, money.results('1M'), money.statements])
      expect(one.read()).toEqual({ is: 'unknown', why: `${why}.` });
  });
  it('sends nothing', async () => {
    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    const draft = { do: 'move', asset: 'USDC', amount: '1', from: 'wallet', to: 'trading' } as const;
    expect(money.preview(draft).problems).toMatchObject([{ weight: 'stops' }]);
    expect(await money.review(draft)).toMatchObject({ refused: 'money.closed' });
    expect(await money.reply('one', 'go on')).toMatchObject({ refused: 'money.closed' });
  });
});
