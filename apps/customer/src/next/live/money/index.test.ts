import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { dec, roundScaled, str, sumOf } from '../../../data/decimal';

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
    api: store<unknown>({}),
    readings: new Map<string, ReturnType<typeof store<unknown>>>(),
    /** How often each is read again. */
    every: new Map<string, number>(),
    userId: store<string | null>('ann'),
    listing: store<unknown>(null),
    venueStatus: store<{ up: unknown; closed: string | null }>({ up: null, closed: null }),
    venueSays: store<unknown>({ missing: 'loading' }),
    owner: store<{ address: string | null; unknown: boolean }>({ address: '0xann', unknown: false }),
    walletNow: store<unknown>(null),
    tickers: {} as Record<string, unknown>,
  };
});

vi.mock('../services', () => {
  const nothing = { data: null, failure: null, at: 0 };
  const read = (key: string, _load: unknown, everyMs: number) => {
    w.every.set(key, everyMs);
    if (!w.readings.has(key)) {
      const answer = w.answers.get(/^next-(passage|wallet|months):/.exec(key)?.[1] ?? key) ?? nothing;
      // one that is dated by the moment at which the page asks, however long this machine takes to load it
      w.readings.set(key, w.store(typeof answer === 'function' ? answer() : answer));
    }
    return w.readings.get(key);
  };
  return {
    api: w.api,
    userId: w.userId,
    owner: w.owner,
    probably: w.store(null),
    signIn: w.store({ session: null, restoring: false, restoreFailed: false }),
    firstStep: w.store(null),
    me: w.store(null),
    walletNow: w.walletNow,
    venue: w.store({}),
    listing: w.listing,
    venueStatus: w.venueStatus,
    venueSays: w.venueSays,
    madeWallet: () => w.store({ data: { value: { wallet: null, provider: null } }, failure: null, at: 1 }),
    polled: () => w.store({ value: { value: { ...w.tickers, markets: [] } }, at: 1 }),
    read,
    answered: (one: { data: { value: unknown } | null; failure: { message: string } | null; at: number }) =>
      one.data
        ? { value: one.data.value, at: one.at }
        : one.failure
          ? { missing: 'unread', why: one.failure.message }
          : { missing: 'loading' },
  };
});

const ok = (value: unknown) => ({ data: { value }, failure: null, at: 1_000 });
/** Asked for just now, so it knows of everything that lies there. */
const now = (value: unknown) => ({ ...ok(value), at: Date.now() });
const no = { data: null, failure: { message: 'No answer.' }, at: 0 };
/** What lies in trading changed, so the exchange was asked again what of it is borrowed. This is the answer. */
function loansAgain(loans: readonly { asset: string; lent: string; owed: string }[] = []) {
  const [, reads] = [...w.readings].findLast(([key]) => /^next-loans:0x\w+:\d+$/.test(key))!;
  reads.set(now(loans));
}
function account(owner: string, user: string, equity: string) {
  const all: Record<string, unknown> = {
    [`perps-account-summary:${owner}`]: ok({ asset: 'USDC', equity, free: equity, usedMargin: '0', withdrawable: equity }),
    [`b:${owner}`]: ok([{ asset: 'USDC', free: equity, locked: '0', total: equity }]),
    [`p:${owner}:true`]: ok([]),
    [`o:${owner}`]: ok([]),
    [`next-deposits:${owner}`]: ok([]),
    [`next-withdrawals:${owner}`]: ok([]),
    [`next-vaults:${owner}`]: ok([]),
    [`next-loans:${owner}`]: () => now([]),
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
  for (const list of ['fills-all', 'funding-all', 'departures', 'own-moves']) w.answers.set(`next-${list}:${owner}`, now([]));
  const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: ago(5) };
  w.answers.set(`next-arrivals:${owner}`, now([came]));
  const passage = { network: 'Test', chainId: 1, from: 0, coins: null, rows: [], costs: [] };
  w.answers.set('passage', ok(passage));
}

/** What a coin cost all year. */
function alwaysAt(market: string, price: string) {
  for (const [step, minutes] of [
    ['30m', 30],
    ['1d', 1440],
  ] as const) {
    const last = Math.floor(Date.now() / (minutes * 60_000)) * minutes * 60_000;
    const candles = Array.from({ length: 372 }, (_, i) => ({
      openAt: new Date(last - (371 - i) * minutes * 60_000).toISOString(),
      openPrice: price,
      closePrice: price,
      highPrice: price,
      lowPrice: price,
    }));
    w.answers.set(`next-past:${market} ${step}`, { ...ok(candles), at: Date.now() });
  }
}

beforeEach(() => {
  vi.resetModules();
  w.answers.clear();
  w.answers.set('months', ok({ opening: null, months: [] }));
  w.readings.clear();
  w.tickers = {};
  w.userId.set('ann');
  w.listing.set({ data: null, failure: null, at: 0 });
  w.owner.set({ address: '0xann', unknown: false });
  w.walletNow.set({ connected: null, address: null, chainId: null });
  const up = { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit: null };
  w.venueStatus.set({ up, closed: null });
  w.venueSays.set({ value: up, at: 1 });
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

  // Catches: the dollars in a wallet told as a coin without a price, and gone from the total, while the exchange hasn't said which coin it takes.
  it.each([
    ['is still asked', { missing: 'loading' }, []],
    ['didn’t answer', { missing: 'unread', why: 'Closed.' }, ['Your wallet on Base Sepolia couldn’t be read']],
  ])('calls no coin in the wallet a stranger while the exchange %s', async (_what, says, gaps) => {
    account('0xann', 'ann', '1000');
    w.answers.set('wallet', ok({ rows: [{ symbol: 'TESTUSD', token: '0xdollar', amount: '14178' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    w.venueSays.set(says);
    const money = await import('./index');
    expect(JSON.stringify([money.holdings.read(), money.gaps.read()])).not.toContain('TESTUSD');
    const now = money.gaps.read();
    expect('value' in now ? now.value.map((one) => one.words) : []).toEqual(gaps);
  });

  // Catches: the dollar in a wallet under a name of its own, so that none of it can go to the exchange that takes it, and another coin
  // that only calls itself like it passing for it.
  it('gives a coin the exchange’s name only by its contract', async () => {
    const { passedOf } = await import('./lists');
    const [taken, other] = ['0x11', '0x22'].map((n) => `${n}${'0'.repeat(38)}`) as [string, string];
    const transfer = (address: string, symbol: string) => ({
      direction: 'in' as const,
      token: { address, symbol, decimals: 6 },
      amount: '5000000',
      from: '0xsomebody',
      to: '0xann',
    });
    const row = { hash: '0x1', timestamp: 1, status: 'success', transfers: [transfer(taken, 'USD2'), transfer(other, 'USDC')], native: [] };
    const seen = passedOf(row as never, 'Test', null, { has: new Set([taken]), name: 'USDC' });
    expect(seen.map(({ asset, sure }) => [asset, sure])).toEqual([
      ['USDC', true],
      ['USDC', false],
    ]);
  });

  // Catches: a fee nobody could read, or one that somebody else paid, told as a cost of theirs, and one rounded on its way here.
  it('takes over what a transaction cost to the last digit, and only where the list says it', async () => {
    const { costOf } = await import('./lists');
    const of = (fee: string | undefined, status = 'success') =>
      costOf({ hash: '0xAB', timestamp: 2, status, transfers: [], native: [], ...(fee ? { fee } : {}) } as never, 'Test', {
        symbol: 'ETH',
        decimals: 18,
      });
    expect(of('51830000000123')).toEqual([
      { hash: '0xab', at: 2000, network: 'Test', asset: 'ETH', amount: '0.000051830000000123', failed: false },
    ]);
    expect(of('1', 'failed')).toMatchObject([{ amount: '0.000000000000000001', failed: true }]);
    expect([of('0'), of(undefined)]).toEqual([[], []]);
  });

  // Catches: "$0.00" beside a purchase that cost two cents: its fee of 0.00028 SOL read as dollars (seen on the beta, 25 Dec 2026).
  it('says in dollars what a fill cost, also where the exchange took it in the coin', async () => {
    account('0xann', 'ann', '1000');
    const at = new Date(Date.now() - 60_000).toISOString();
    const one = { side: 'buy', price: '61.308', amount: '0.4', role: 'taker', builderFee: '0', realisedPnl: null, filledAt: at };
    w.answers.set(
      'f:0xann:origins',
      ok([
        { ...one, fillId: 'coin', symbol: 'SOL-USDC', venueFee: '0.00028', feeAsset: 'SOL' },
        { ...one, fillId: 'futures', symbol: 'SOL-PERP', venueFee: '0.011', builderFee: '0.002', feeAsset: 'USDC' },
        { ...one, fillId: 'other', symbol: 'SOL-USDC', venueFee: '0.1', feeAsset: 'AAA' },
      ]),
    );
    const { fills } = await import('../account');
    expect(fills.read()).toMatchObject({
      value: [
        { id: 'coin', fee: '0.01716624' },
        { id: 'futures', fee: '0.013' },
        { id: 'other', fee: null },
      ],
    });
  });

  // Catches: $298,739 on Home for $313,002, as long as the page was open: the network answered before the exchange did, so the dollars in the wallet
  // went by their contract's own name, which has no price.
  it('counts the dollars in the wallet whichever of the exchange and the network answers first', async () => {
    account('0xann', 'ann', '1000');
    const token = `0x${'33'.repeat(20)}`;
    w.answers.set(
      'next-money-pools:ann',
      ok({ tokens: [{ address: token, name: 'Test dollar', symbol: 'TESTUSD', decimals: 6 }], pairs: [] }),
    );
    const lies = (symbol: string) => ok({ rows: [{ symbol, token, amount: '200' }], unread: [] });
    w.answers.set('wallet', lies('TESTUSD'));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const wallets = () => [...w.readings.keys()].filter((key) => key.startsWith('next-wallet:'));

    w.venueSays.set({ missing: 'loading' });
    const money = await import('./index');
    expect(money.have.read().is).toBe('loading');
    expect(wallets()).toEqual([]);

    // the exchange said that it takes nothing now, and then that it does: what was read in between isn't the answer
    w.venueSays.set({ value: null, at: 1 });
    money.ownAccount.read();
    w.answers.set('wallet', lies('USDC'));
    const deposit = { chainId: 84532, token, asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1200' } });
    expect(wallets()).toHaveLength(2);
  });

  // Catches: $11,235.72 for $10,002.16: a page opened just after a withdrawal had arrived counted it in the wallet and once more "on its way",
  // for as long as the exchange hadn't said that it was paid.
  it.each([
    ['its fee is known', { known: true, value: '1' }],
    ['the exchange hasn’t told its fee yet', { known: false }],
  ])('counts a withdrawal that lies in the wallet already once, also when %s', async (_what, networkFee) => {
    account('0xann', 'ann', '900');
    const ago = (seconds: number) => Date.now() - seconds * 1000;
    const asked = { nonce: '7', asset: 'USDC', amount: '100', destination: '0xann', askedAt: new Date(ago(40)).toISOString() };
    w.answers.set('next-withdrawals:0xann', ok([{ ...asked, status: 'pending', fee: { known: false }, networkFee }]));
    w.answers.set('wallet', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '99' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    const money = await import('./index');
    // the wallet's list is still being read: nobody says a sum that may have it twice
    expect(money.have.read().is).toBe('loading');
    const row = { hash: '0xa', id: 'wallet:0xa:0', network: 'Test', failed: false, link: null, way: 'in', with: '0xbridge', sure: true };
    const passage = [...w.readings].find(([key]) => key.startsWith('next-passage:'))![1];
    const list = (at: number) =>
      ok({ network: 'Test', chainId: 84532, from: 0, coins: null, rows: [{ ...row, asset: 'USDC', amount: '99', at }], costs: [] });
    passage.set(list(ago(20)));
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '999' } });
    expect(money.holdings.read()).toMatchObject({ value: [{ where: 'trading' }, { where: 'wallet', amount: '99' }] });
  });

  // Catches: "$665,958.43 can leave now" on a borrowed account of which $665,880.08 could, right above "Your own wallet, $78.35, isn't counted here".
  it('says of a borrowed account only what can leave that account, whatever lies in their own wallet', async () => {
    account('0xann', 'ann', '900');
    // It pays the network's fee itself, so its dollars may leave.
    const gas = [{ symbol: 'ETH', token: null, amount: '1' }];
    w.answers.set('wallet', ok({ rows: [...gas, { symbol: 'USDC', token: '0xdollar', amount: '99' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    const up = { venue: { id: 'v', displayName: 'Hyperliquid', practice: true }, chainId: 84532, deposit };
    w.venueStatus.set({ up, closed: null });
    w.venueSays.set({ value: up, at: 2 });
    const which = w.store({ is: 'known', value: { account: '1', copy: false, paidElsewhere: [] }, at: 1 });
    (await import('./copied')).asksWhich(which as never);
    const money = await import('./index');
    expect(money.mayLeave.read()).toMatchObject({ value: '999' });
    which.set({ is: 'known', value: { account: '2', copy: true, paidElsewhere: [] }, at: 2 });
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '900' } });
    expect(money.mayLeave.read()).toMatchObject({ value: '900' });
  });

  // Catches: "You can use $0.00" and "Withdrawable $5.62" for somebody whose coins stand behind their futures too, taken from the futures alone,
  // and what lies free as dollars there told as what may leave.
  it('says that it isn’t known what may be used and what may leave where the exchange doesn’t name it', async () => {
    account('0xann', 'ann', '100');
    w.answers.set(
      'perps-account-summary:0xann',
      ok({ asset: 'USDC', equity: '100', free: null, usedMargin: '20', whole: { known: false } }),
    );
    const money = await import('./index');
    expect(money.ownAccount.read()).toMatchObject({ value: { equity: null, free: null, marginUsed: '20', unread: ['withdrawable'] } });
    expect(money.mayLeave.read()).toEqual({ is: 'unknown', why: 'What may leave can’t be read right now.' });
  });

  // Catches: "Your trades need $100 set aside, $100 more than you have" for somebody whose 25 HYPE, worth $1,000, stand behind them: the exchange gives no
  // worth for such an account, and the part it does give was taken for all of it.
  it('says nothing is missing while the exchange doesn’t say what the account is worth', async () => {
    account('0xann', 'ann', '0');
    w.answers.set(
      'perps-account-summary:0xann',
      ok({ asset: 'USDC', equity: '0', free: null, usedMargin: '100', whole: { known: false } }),
    );
    w.answers.set('perps-balances:0xann', ok([{ asset: 'HYPE', free: '25', locked: '0', total: '25' }]));
    w.answers.set('quote:HYPE-USDC', ok({ mark: '40' }));
    const [money, { wholeMissingSays, wholeOf }] = [await import('./index'), await import('../../base/aside')];
    const read = money.ownAccount.read();
    if (!('value' in read)) throw new Error(read.is);
    expect([wholeOf(read.value).equity, wholeOf(read.value).marginUsed, wholeMissingSays(read.value, String)]).toEqual([null, '100', null]);
  });

  // Catches: 268 told as behind open orders where the exchange holds 180, the larger side, for both of them.
  it('tells the orders that money is really held for: only the larger side of a market where both wait', async () => {
    account('0xann', 'ann', '1000');
    w.answers.set('perps-account-summary:0xann', ok({ asset: 'USDC', equity: '1000', free: '700', usedMargin: '0', withdrawable: '700' }));
    const order = (venueOrderId: string, side: string, remaining: string, price: string, locked: string) => ({
      venueOrderId,
      venueClientOrderId: null,
      symbol: 'SOL-PERP',
      side,
      type: 'limit',
      status: 'open',
      amount: remaining,
      remaining,
      price,
      locked,
      lockedAsset: 'USDC',
      reduceOnly: false,
      trigger: null,
    });
    w.answers.set('o:0xann', ok([order('1', 'buy', '10', '90', '180'), order('2', 'sell', '4', '110', '88')]));
    const money = await import('./index');
    const places = money.places.read();
    const trading = 'value' in places ? places.value.find((one) => one.where === 'trading') : null;
    expect(trading!.stuck.map(({ words, amount }) => [words, amount])).toEqual([
      ['Behind your open orders', '180'],
      ['The exchange keeps it back', '120'],
    ]);
    expect(trading!.stuck[0]!.parts).toMatchObject([{ words: 'Buy 10 SOL at 90', amount: '180' }]);
  });

  // Catches: one screen that counts only the side for futures beside another that counts both, under one word; and money that lies on the side for
  // coins told as something the exchange keeps back.
  it('counts both sides of a standard account as one sum, and says which part buys coins', async () => {
    account('0xann', 'ann', '11.13');
    w.answers.set(
      'perps-account-summary:0xann',
      ok({ asset: 'USDC-PERP', equity: '11.13', free: '9.13', usedMargin: '2', withdrawable: '9.13' }),
    );
    const [futures, coins] = [
      { asset: 'USDC-PERP', free: '9.13', locked: '2', total: '11.13' },
      { asset: 'USDC', free: '10.5', locked: '0.5', total: '11' },
    ];
    w.answers.set('b:0xann', ok([futures, coins]));
    const money = await import('./index');
    expect(money.ownAccount.read()).toMatchObject({
      value: { equity: '11.13', inTrading: '22.13', forCoins: { all: '11', free: '10.5' } },
    });
    const places = money.places.read();
    const trading = 'value' in places ? places.value.find((one) => one.where === 'trading') : null;
    expect(trading).toMatchObject({ value: '22.13', mayLeave: '9.13' });
    expect(trading!.stuck.map(({ words, amount }) => [words, amount])).toEqual([
      ['On the side for coins: it buys coins, and can’t leave from there', '11'],
      ['The exchange keeps it back', '2'],
    ]);

    // the side for coins can be empty, and then the exchange doesn't list it
    w.answers.set('b:0xben', ok([futures]));
    w.answers.set('next-loans:0xben', now([]));
    w.answers.set(
      'perps-account-summary:0xben',
      ok({ asset: 'USDC-PERP', equity: '11.13', free: '9.13', usedMargin: '2', withdrawable: '9.13' }),
    );
    w.owner.set({ address: '0xben', unknown: false });
    w.answers.set('p:0xben:true', ok([]));
    expect(money.ownAccount.read()).toMatchObject({ value: { inTrading: '11.13', forCoins: { all: '0', free: '0' } } });
  });

  // Catches: replacing each DEX with main equity, or counting collateral twice or as withdrawable. All three produce valid amounts.
  it('counts each separate futures balance once at its own price and keeps the main withdrawal limit even with debt', async () => {
    const owner = w.owner.read().address!;
    account(owner, 'ann', '10');
    const key = `perps-account-summary:${owner}`;
    const main = { asset: 'USDC-PERP', equity: '10', free: '7', usedMargin: '3', withdrawable: '6' };
    const rows = [
      { dex: 'one', asset: 'USDC', equity: '3.000000000000000001' },
      { dex: 'two', asset: 'USDC', equity: '-18' },
      { dex: 'three', asset: 'PURR', equity: '2' },
    ];
    w.answers.set(key, ok({ ...main, dexEquity: { known: true, value: rows } }));
    w.answers.set(
      `b:${owner}`,
      ok([
        { asset: 'USDC-PERP', free: '7', locked: '3', total: '10' },
        { asset: 'USDC', free: '5', locked: '0', total: '5' },
      ]),
    );
    w.tickers = { 'PURR-USDC': { mark: '4', last: '4', changePct: '0' } };
    const money = await import('./index');
    const total = '8.000000000000000001';
    expect(money.ownAccount.read()).toMatchObject({
      value: {
        equity: '10',
        free: '7',
        withdrawable: '6',
        marginUsed: '3',
        inTrading: total,
        separateDollars: '-14.999999999999999999',
        everything: total,
        forCoins: { all: '5', free: '5' },
      },
    });
    expect(money.holdings.read()).toMatchObject({
      value: [
        { asset: 'USDC', amount: '0.000000000000000001' },
        { asset: 'PURR', amount: '2', value: '8' },
      ],
    });
    expect(money.have.read()).toMatchObject({
      value: { places: expect.arrayContaining([expect.objectContaining({ where: 'trading', value: total, mayLeave: '6' })]) },
    });
    // on a screen a place stands in whole cents
    expect(money.places.read()).toMatchObject({
      value: expect.arrayContaining([expect.objectContaining({ where: 'trading', value: '8', mayLeave: '6' })]),
    });
    expect(money.mayLeave.read()).toMatchObject({ value: '6' });

    // Catches: the last successful read turning into an apparently complete main-only total on a missing DEX or spot price.
    const { totalOf } = await import('../../base/total');
    for (const dexEquity of [{ known: false }, { known: true, value: [{ dex: 'three', asset: 'UNPRICED', equity: '2' }] }]) {
      w.readings.get(key)!.set(ok({ ...main, dexEquity }));
      const now = money.ownAccount.read();
      expect(now).toMatchObject({ value: { inTrading: null, free: '7', withdrawable: '6' } });
      expect('value' in now && totalOf(now.value)).toBeNull();
      expect(money.have.read()).toMatchObject({
        value: { everything: null, gaps: expect.arrayContaining([expect.objectContaining({ where: 'trading' })]) },
      });
      expect(money.mayLeave.read()).toMatchObject({ value: '6' });
    }
  });

  // Catches: "Set aside $0" where the exchange holds $4,377.52 for trades in another list (#19585). What it answered for a public account, 27 December 2026.
  it('counts worth, free and margin of every list of markets, and says nothing where one of them isn’t known', async () => {
    const owner = w.owner.read().address!;
    account(owner, 'ann', '10');
    const key = `perps-account-summary:${owner}`;
    const main = { asset: 'USDC-PERP', equity: '0.00717', free: '0.00717', usedMargin: '0', withdrawable: '0.00717' };
    const stocks = { dex: 'xyz', asset: 'USDC', equity: '5975.571126', usedMargin: '4377.522593' };
    const gold = { dex: 'flx', asset: 'PURR', equity: '2', usedMargin: '1' };
    const says = (rows: readonly object[]) =>
      ok({
        ...main,
        dexEquity: { known: true, value: rows },
        freeOn: [
          { dex: 'xyz', free: '1120.669252' },
          { dex: 'flx', free: '1' },
        ],
      });
    w.answers.set(key, says([stocks]));
    w.tickers = { 'PURR-USDC': { mark: '4', last: '4', changePct: '0' } };
    const money = await import('./index');
    const together = () => {
      const now = money.ownAccount.read();
      return 'value' in now ? now.value.together : null;
    };
    const all = { equity: '5975.578296', free: '1120.676422', marginUsed: '4377.522593' };
    expect(together()).toMatchObject({
      ...all,
      lists: [
        { list: '', equity: '0.00717' },
        { list: 'xyz', equity: '5975.571126' },
      ],
    });
    // One that lies in another dollar coin counts at its price here, and at no price it isn't known.
    w.readings.get(key)!.set(says([stocks, gold]));
    expect(together()).toMatchObject({ equity: '5983.578296', free: '1124.676422', marginUsed: '4381.522593' });
    const nothing = { equity: null, free: null, marginUsed: null };
    w.readings.get(key)!.set(says([stocks, { ...gold, asset: 'UNPRICED' }]));
    expect(together()).toMatchObject(nothing);
    w.readings.get(key)!.set(ok({ ...main, dexEquity: { known: false } }));
    expect(together()).toMatchObject(nothing);
    // A service from before it named the margin of each list.
    w.readings.get(key)!.set(says([{ ...stocks, usedMargin: undefined }]));
    expect(together()).toMatchObject({ ...all, marginUsed: null });
    // One balance behind everything, and the practice exchange, have nothing to add up.
    w.readings.get(key)!.set(ok({ ...main, whole: { known: true, value: '5975.578296' }, dexEquity: { known: true, value: [stocks] } }));
    expect(together()).toBeUndefined();
  });

  // Catches: $1,000 told as $1,500 after borrowing 500 and as $600 after lending 400 out (#19586), a sale of what is lent out, and a total from an
  // account whose loans nobody could read. The last two are public accounts of 27 Dec 2026.
  it.each([
    ['borrowed 500', '1500', '0', [{ asset: 'USDC', lent: '0', owed: '500' }], '1000', { lent: '0', owed: '500' }],
    ['lent 400 out', '600', '0', [{ asset: 'USDC', lent: '400', owed: '0' }], '1000', { lent: '400', owed: '0' }],
    [
      'lent 50,000 dollars out',
      '139740.490116',
      '0',
      [{ asset: 'USDC', lent: '50083.42301882', owed: '0' }],
      '189823.91313482',
      { lent: '50083.42301882', owed: '0' },
    ],
    [
      'borrowed dollars and lent coins out',
      '2714.514867',
      '3.5',
      [
        { asset: 'HYPE', lent: '678.55121399', owed: '0' },
        { asset: 'USDC', lent: '0', owed: '11968.91698505' },
      ],
      '18027.64644155',
      { lent: '27142.0485596', owed: '11968.91698505' },
    ],
  ])('counts what somebody has who %s', async (_, dollars, hype, loans, total, inDollars) => {
    account('0xann', 'ann', dollars);
    const lies = (asset: string, amount: string) => ({ asset, free: amount, locked: '0', total: amount });
    w.answers.set('b:0xann', ok([lies('USDC', dollars), ...(hype === '0' ? [] : [lies('HYPE', hype)])]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' } };
    w.answers.delete('next-loans:0xann');
    const money = await import('./index');
    // until the exchange says which dollars are borrowed, no sum stands, not even that of the dollars alone
    expect(money.have.read()).toMatchObject({ is: 'loading' });
    const { totalOf } = await import('../../base/total');
    const early = money.ownAccount.read();
    expect(early).toMatchObject({ value: { equity: dollars, inTrading: null } });
    expect('value' in early && totalOf(early.value)).toBeNull();

    const reads = w.readings.get('next-loans:0xann')!;
    reads.set(now(loans));
    expect(money.ownAccount.read()).toMatchObject({ value: { equity: dollars, inTrading: total, everything: total, loans: inDollars } });
    // that much is theirs, and only what is at hand can be sold or sent
    const amount = (rows: ReturnType<typeof money.holdings.read>, asset: string) =>
      'value' in rows ? (rows.value.find((one) => one.asset === asset)?.amount ?? null) : null;
    expect(amount(money.holdings.read(), 'USDC')).toBe(dollars);
    expect(amount(money.holdings.read(), 'HYPE')).toBe(hype === '0' ? null : hype);
    const all = money.owned.read();
    expect(str(sumOf(('value' in all ? all.value : []).map((one) => dec(one.value)!)))).toBe(total);
    // what was borrowed may leave as well, if the exchange lets it
    expect(money.mayLeave.read()).toMatchObject({ value: str(roundScaled(dec(dollars)!, 2)) });
    const places = money.places.read();
    const trading = 'value' in places ? places.value.find((one) => one.where === 'trading')! : null;
    const beside = trading!.stuck.filter((one) => one.why === 'lent' || one.why === 'owed');
    expect(beside.map((one) => [one.words, one.parts!.map((part) => part.words)])).toEqual([
      ...(loans.some((one) => one.lent !== '0') ? [['Lent out at the exchange', [expect.stringMatching(/^[\d.]+ (USDC|HYPE)$/)]]] : []),
      ...(loans.some((one) => one.owed !== '0') ? [['Borrowed from the exchange', [expect.stringMatching(/^[\d.]+ USDC$/)]]] : []),
    ]);

    // no answer is no zero
    reads.set(no);
    const own = money.ownAccount.read();
    expect(own).toMatchObject({ value: { inTrading: null, loans: null } });
    expect('value' in own && totalOf(own.value)).toBeNull();
    expect(money.have.read()).toMatchObject({
      value: {
        everything: null,
        gaps: expect.arrayContaining([
          expect.objectContaining({ where: 'trading', words: 'What you lend out and owe at the exchange couldn’t be read' }),
        ]),
      },
    });
  });

  // Catches: $1,500 for $1,000 of their own, for up to a minute after 500 were borrowed: the balance is read every two seconds and the loans every
  // sixty, and the two were added up as if they were of one moment (#19648).
  it.each([
    ['on the first look', false],
    ['while the page is open', true],
  ])('never counts borrowed dollars as theirs beside a list of loans from before them, %s', async (_, open) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    const lies = (total: string) => ({
      cash: ok([{ asset: 'USDC', free: total, locked: '0', total }]),
      sum: ok({ asset: 'USDC', equity: total, free: total, usedMargin: '0', withdrawable: total }),
    });
    account('0xann', 'ann', open ? '1000' : '1500');
    if (!open) w.answers.set('next-loans:0xann', { ...ok([]), at: Date.now() - 45_000 });
    const money = await import('./index');
    const { totalOf } = await import('../../base/total');
    onTestFinished(money.ownAccount.watch(() => undefined));
    const total = () => {
      const own = money.ownAccount.read();
      return 'value' in own ? [totalOf(own.value), own.value.inTrading, own.value.loans ?? null] : own.is;
    };
    if (open) {
      expect(total()).toEqual(['1000', '1000', null]);
      vi.setSystemTime(Date.now() + 45_000);
      w.readings.get('b:0xann')!.set(lies('1500').cash);
      w.readings.get('perps-account-summary:0xann')!.set(lies('1500').sum);
      // what was there a moment ago stands while the exchange is asked, and after some seconds nothing does
      expect(total()).toEqual(['1000', '1000', null]);
      vi.setSystemTime(Date.now() + 5_000);
      w.readings.get('b:0xann')!.set(lies('1500').cash);
      expect(money.have.read().is).toBe('old');
      expect(total()).toEqual(['1000', null, null]);
    } else expect(total()).toEqual([null, null, null]);

    // an answer from before the change is no answer to it
    const again = [...w.readings].findLast(([key]) => key.startsWith('next-loans:0xann:'))![1];
    again.set({ ...ok([]), at: Date.now() - 45_000 });
    expect(total()).toEqual([open ? '1000' : null, null, null]);
    loansAgain([{ asset: 'USDC', lent: '0', owed: '500' }]);
    expect(total()).toEqual(['1000', '1000', { lent: '0', owed: '500' }]);
  });
  /** $1,000 of their own. `lies`: what the balance and the exchange's own figure of the account say from now on. */
  const borrower = async (dollars: string, open = '0', loans: unknown = null) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', dollars);
    const held = { symbol: 'BTC-PERP', side: 'long', size: '1', entryPrice: open, markPrice: open, margin: '100', unrealisedPnl: '0' };
    if (open !== '0') w.answers.set('p:0xann:true', ok([{ ...held, liquidationPrice: { known: false } }]));
    w.answers.set('next-own-moves:0xann', now([]));
    if (loans) w.answers.set('next-loans:0xann', loans);
    const money = await import('./index');
    const { totalOf } = await import('../../base/total');
    onTestFinished(money.ownAccount.watch(() => undefined));
    onTestFinished(money.have.watch(() => undefined));
    const set = (key: string, value: unknown) => w.readings.get(key)!.set(now(value));
    return {
      money,
      set,
      cash: (total: string) => set('b:0xann', [{ asset: 'USDC', free: total, locked: '0', total }]),
      sum: (equity: string) =>
        set('perps-account-summary:0xann', { asset: 'USDC', equity, free: equity, usedMargin: '0', withdrawable: equity }),
      /** The one figure for everything that they have. Null: it says that it doesn't know. */
      total: () => {
        const own = money.ownAccount.read();
        return own.is === 'known' ? totalOf(own.value) : own.is;
      },
    };
  };
  const owes = (owed: string) => [{ asset: 'USDC', lent: '0', owed }];
  // Catches: $1,000 that stands as known two minutes after $200 were paid in and $500 borrowed, because the exchange never said what is borrowed. Nothing
  // else is read meanwhile.
  it('says after half a minute that the total isn’t known where the loans never come', async () => {
    const { money, cash, sum, total } = await borrower('1000');
    expect(total()).toBe('1000');
    vi.advanceTimersByTime(45_000);
    cash('1700');
    sum('1700');
    vi.advanceTimersByTime(29_000);
    expect(total()).toBe('1000');
    vi.advanceTimersByTime(1_000);
    expect(total()).toBeNull();
    expect(money.have.read()).toMatchObject({
      is: 'known',
      value: {
        everything: null,
        gaps: expect.arrayContaining([
          expect.objectContaining({ where: 'trading', words: 'What you lend out and owe at the exchange couldn’t be read' }),
        ]),
      },
    });
    vi.advanceTimersByTime(90_000);
    expect(total()).toBeNull();
    loansAgain(owes('500'));
    expect(total()).toBe('1200');
  });
  it('says the same on the first look', async () => {
    const { total } = await borrower('1500', '0', { data: null, failure: null, at: 0 });
    expect(total()).toBeNull();
    vi.advanceTimersByTime(29_000);
    expect(total()).toBeNull();
    vi.advanceTimersByTime(1_000);
    expect(total()).toBeNull();
  });
  // Catches: $1,000 that stands for ever for somebody whose money moves every two seconds, because each move threw away the list of loans that was on its way
  // and began the wait anew (an outside reader, 27 Dec 2026). And $500 of a loan among their own, because an answer from before it came after it.
  it('is a few seconds behind and no more where money comes in faster than the list of loans', async () => {
    const { cash, sum, total } = await borrower('1000');
    const asked = new Set(w.readings.keys());
    let [own, owed] = [1_000, 0];
    const lately: number[] = [];
    const second = () => {
      for (const [key, reading] of w.readings) {
        if (asked.has(key) || !key.startsWith('next-loans:')) continue;
        asked.add(key);
        const answer = now(owed === 0 ? [] : owes(String(owed)));
        setTimeout(() => reading.set(answer), 3_000);
      }
      vi.advanceTimersByTime(1_000);
      lately.push(own);
      return Number(total());
    };
    second();
    for (let n = 1; n <= 40; n++) {
      own += 10;
      if (n === 20) owed = 500;
      cash(String(own + owed));
      sum(String(own + owed));
      // what was theirs at one of the last seconds: never a sum with the loan in it, and never one from longer ago
      for (const is of [second(), second()]) expect(lately.slice(-9)).toContain(is);
    }
    for (let n = 0; n < 6; n++) second();
    expect(total()).toBe('1400');
  });
  // Catches: "couldn't be read" for a moment each time that somebody comes back to a room, because the last change is long ago by then.
  it('goes on with what the exchange said while the same list is read anew', async () => {
    const { money, cash, sum, total } = await borrower('1000');
    vi.advanceTimersByTime(1_000);
    cash('1500');
    sum('1500');
    loansAgain(owes('500'));
    expect([total(), money.have.read().is]).toEqual(['1000', 'known']);
    vi.advanceTimersByTime(600_000);
    const reading = [...w.readings].findLast(([key]) => key.startsWith('next-loans:0xann:'))![1];
    reading.set({ data: null, failure: null, at: 0 });
    expect([total(), money.have.read().is]).toEqual(['1000', 'old']);
    reading.set(now(owes('500.02')));
    expect([total(), money.have.read().is]).toEqual(['999.98', 'known']);
  });
  // Catches: $1,500 for $1,000 that stands for longer than half a minute after 500 were borrowed. For some seconds nobody can know: the list of loans was
  // read four seconds before the page opened, or the exchange's figure of the account came before its balance.
  it('is right again at the next list of loans where the first one was a little too old', async () => {
    const { set, total } = await borrower('1500', '0', { ...ok([]), at: Date.now() - 4_000 });
    expect(total()).toBe('1500');
    // each of them is asked for so often, and never says something older than 28 seconds (`account.test.ts`)
    for (const list of ['loans', 'own-moves', 'arrivals', 'departures'])
      expect([list, w.every.get(`next-${list}:0xann`)]).toEqual([list, 13_000]);
    vi.advanceTimersByTime(26_000);
    set('next-loans:0xann', owes('500'));
    expect(total()).toBe('1000');
  });
  it('is right again with the balance where the account’s own figure came before it', async () => {
    const { cash, sum, total } = await borrower('1000');
    vi.advanceTimersByTime(45_000);
    sum('1500');
    expect(total()).toBe('1500');
    // it is read every two seconds, and what is borrowed is asked for in the same moment
    vi.advanceTimersByTime(2_000);
    cash('1500');
    vi.advanceTimersByTime(1_000);
    loansAgain(owes('500'));
    expect(total()).toBe('1000');
  });
  // Catches: $40 borrowed that stand among their own for up to a minute, because $10,000 of open trades can win or lose as much between two looks. Above
  // $1 and half a percent of what is open, the exchange is asked at once.
  it('takes a small loan beside big trades for their result until the exchange’s list names it', async () => {
    const { cash, set, sum, total } = await borrower('1000', '10000');
    vi.advanceTimersByTime(20_000);
    cash('1040');
    sum('1040');
    vi.advanceTimersByTime(14_000);
    expect(total()).toBe('1040');
    vi.advanceTimersByTime(12_000);
    const row = { moveId: 'b', with: 'loan', direction: 'in', asset: 'USDC', amount: '40', place: '', movedAt: new Date().toISOString() };
    set('next-own-moves:0xann', [row]);
    loansAgain(owes('40'));
    expect(total()).toBe('1000');

    vi.advanceTimersByTime(1_000);
    cash('1092');
    sum('1092');
    expect(total()).toBe('1000');
    loansAgain(owes('92'));
    expect(total()).toBe('1000');
  });
  /*
   * The cases of the outside readings of 27 Dec 2026 (#19648, #19586), kept whole: a total that is added up from answers of different moments. The
   * bar is the same for all of them: the total is what was theirs in one of the last thirty seconds, or it isn't known. `it.fails` is a case in which
   * the app still says something else. Whoever repairs it learns so here, and takes the mark away.
   */
  const list = (owed: number) => now(owed === 0 ? [] : owes(String(owed)));
  const lastLoans = () => [...w.readings].findLast(([key]) => key.startsWith('next-loans:0xann'))![1];
  /** Which of the two answers is there first, and how many seconds before the other. */
  type Order = readonly ['balance' | 'summary', 0 | 1];
  type Answer = 'after three seconds' | 'never, for a minute' | 'failed, for a minute';
  /** $1,000 of their own, $10 more every two seconds, and after forty seconds what they owe changes.  */
  const steady = async ([first, apart]: Order, before: number, after: number, loans: Answer = 'after three seconds') => {
    const { money, cash, sum, total } = await borrower(String(1_000 + before), '0', list(before));
    onTestFinished(money.drawnAccount.watch(() => undefined));
    const asked = new Set(w.readings.keys());
    let [own, owed, seconds] = [1_000, before, 0];
    let last: (typeof w.readings extends Map<string, infer R> ? R : never) | undefined;
    const lately: number[] = [own];
    const wrong: string[] = [];
    const look = () => {
      const is = total();
      if (is !== null && !lately.slice(-45).includes(Number(is))) wrong.push(`${seconds} s: ${is} beside ${own}`);
    };
    const answer = (reading: NonNullable<typeof last>, what: unknown) => void setTimeout(() => (reading.set(what), look()), 3_000);
    const second = () => {
      for (const [key, reading] of w.readings) {
        if (asked.has(key) || !key.startsWith('next-loans:')) continue;
        asked.add(key);
        if (loans === 'after three seconds' || seconds >= 60) answer(reading, list(owed));
        else {
          last = reading;
          if (loans === 'failed, for a minute') answer(reading, no);
        }
      }
      if (seconds === 60 && last) answer(last, list(owed));
      seconds += 1;
      vi.advanceTimersByTime(1_000);
      lately.push(own);
      look();
    };
    vi.advanceTimersByTime(1_000);
    for (let n = 1; n <= 40; n++) {
      own += 10;
      lately.push(own);
      if (n === 20) owed = after;
      const says = String(own + owed);
      const come = first === 'balance' ? [cash, sum] : [sum, cash];
      come[0]!(says);
      if (apart) second();
      come[1]!(says);
      second();
      if (!apart) second();
    }
    for (let n = 0; n < 6; n++) second();
    return { wrong, total: total() };
  };
  it.each<[string, Order, number, number, Answer?]>([
    ['with no loan at all', ['balance', 0], 0, 0],
    ['with $500 borrowed', ['balance', 0], 0, 500],
    ['with $500 paid back', ['balance', 0], 500, 0],
    ['with $500 borrowed, and the balance a second before the summary', ['balance', 1], 0, 500],
    ['with $500 paid back, and the balance a second before the summary', ['balance', 1], 500, 0],
    ['while the loans never answer for a minute', ['balance', 0], 0, 0, 'never, for a minute'],
    ['while the loans can’t be read for a minute', ['balance', 0], 0, 0, 'failed, for a minute'],
  ])('says only what was theirs while money comes in every two seconds, %s', async (_, order, before, after, loans) => {
    expect(await steady(order, before, after, loans)).toEqual({ wrong: [], total: '1400' });
  });
  // $1,700 for $1,200 for three seconds, and $700 for $1,200: the summary is from after the loan and the balance from before it. One moment is enough.
  it.fails.each<[string, 0 | 1, number, number]>([
    ['in the same second, with $500 borrowed', 0, 0, 500],
    ['in the same second, with $500 paid back', 0, 500, 0],
    ['a second apart, with $500 borrowed', 1, 0, 500],
    ['a second apart, with $500 paid back', 1, 500, 0],
  ])('says only what was theirs where the summary comes before the balance, %s', async (_, apart, before, after) => {
    expect(await steady(['summary', apart], before, after)).toEqual({ wrong: [], total: '1400' });
  });
  it.fails.each<[string, number, number]>([
    ['borrowed', 0, 500],
    ['paid back', 500, 0],
  ])('says only what was theirs where the summary comes a second before the balance and 500 dollars are %s', async (_, before, after) => {
    const { cash, sum, total } = await borrower(String(1_000 + before), '0', list(before));
    vi.advanceTimersByTime(10_000);
    const first = String(1_190 + before);
    sum(first);
    vi.advanceTimersByTime(1_000);
    cash(first);
    const [reading, old] = [lastLoans(), list(before)];
    const said = [total()];
    vi.advanceTimersByTime(1_000);
    sum(String(1_200 + after));
    said.push(total());
    vi.advanceTimersByTime(1_000);
    cash(String(1_200 + after));
    said.push(total());
    vi.advanceTimersByTime(1_000);
    reading.set(old);
    said.push(total());
    const [next, current] = [lastLoans(), list(after)];
    vi.advanceTimersByTime(2_999);
    said.push(total());
    vi.advanceTimersByTime(1);
    next.set(current);
    said.push(total());
    // $700 with $500 paid back, $1,700 with $500 borrowed
    expect(said.filter((one) => ![null, '1000', '1190', '1200'].includes(one))).toEqual([]);
    expect(said.at(-1)).toBe('1200');
  });
  it('is a few steps behind and no more where a new balance comes every two seconds and every list takes three', async () => {
    const { cash, sum, total } = await borrower('1000', '0', list(0));
    const said: number[] = [];
    vi.advanceTimersByTime(2_000);
    for (let n = 1; n <= 40; n++) {
      cash(String(1_000 + n * 10));
      sum(String(1_000 + n * 10));
      const [reading, answer] = [lastLoans(), list(0)];
      setTimeout(() => reading.set(answer), 3_000);
      vi.advanceTimersByTime(2_000);
      said.push(Number(total()));
    }
    // the first ones wait for the first list
    expect(said.flatMap((is, i) => (i > 1 && is < 1_000 + (i - 2) * 10 ? [[i, is]] : []))).toEqual([]);
    vi.advanceTimersByTime(3_000);
    lastLoans().set(list(0));
    expect(total()).toBe('1400');
  });
  it('doesn’t know it half a minute after the first of five payments where the loans never answer', async () => {
    const { cash, sum, total } = await borrower('1000', '0', list(0));
    vi.advanceTimersByTime(1_000);
    const said: unknown[] = [];
    for (const is of ['1700', '1900', '2100', '2300', '2500']) {
      cash(is);
      sum(is);
      vi.advanceTimersByTime(20_000);
      said.push(total());
    }
    expect(said).toEqual(['1000', null, null, null, null]);
  });
  /** $1,000 of their own and $500 borrowed. They leave the room, and come back after ten minutes: the list of loans is read anew, and everything else answers. */
  const comesBack = async (loans: unknown) => {
    account('0xann', 'ann', '1500');
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    w.answers.set('next-loans:0xann', list(500));
    const money = await import('./index');
    const { totalOf } = await import('../../base/total');
    const total = () => {
      const drawn = money.drawnAccount.read();
      return 'value' in drawn ? totalOf(drawn.value) : drawn.is;
    };
    const leave = money.drawnAccount.watch(() => undefined);
    expect(total()).toBe('1000');
    leave();
    vi.advanceTimersByTime(600_000);
    lastLoans().set(loans);
    const answers = () => {
      for (const key of ['b:0xann', 'perps-account-summary:0xann', 'p:0xann:true']) {
        const reading = w.readings.get(key)!;
        reading.set({ ...(reading.read() as object), at: Date.now() });
      }
    };
    answers();
    onTestFinished(money.drawnAccount.watch(() => undefined));
    return {
      total,
      after: (seconds: number) => {
        for (let n = 0; n < seconds; n += 2) {
          vi.advanceTimersByTime(2_000);
          answers();
        }
        return total();
      },
    };
  };
  // $1,000 stood as known for as long as anybody looked: the last list was from ten minutes ago, and nothing ended it.
  it.fails('doesn’t know it half a minute after they came back to a room where the loans never answer', async () => {
    const { total, after } = await comesBack({ data: null, failure: null, at: 0 });
    expect(total()).toBe('1000');
    expect([after(30), after(90)]).toEqual([null, null]);
  });
  it('knows it again with the list of loans after they came back to a room', async () => {
    const { total, after } = await comesBack({ data: null, failure: null, at: 0 });
    after(4);
    lastLoans().set(now(owes('500.02')));
    expect(total()).toBe('999.98');
  });
  it('doesn’t know it after they came back to a room where the loans can’t be read', async () => {
    const { total, after } = await comesBack(no);
    expect([total(), after(120)]).toEqual([null, null]);
  });
  it('takes what they owe off a balance that lies in two lists of the exchange', async () => {
    const { money, set, total } = await borrower('1000', '0', list(500));
    vi.advanceTimersByTime(1_000);
    set('b:0xann', [
      { asset: 'USDC-PERP', total: '1000', free: '800', locked: '200' },
      { asset: 'USDC', total: '500', free: '500', locked: '0' },
    ]);
    const xyz = { dexEquity: [{ dex: 'xyz', equity: '500', usedMargin: '100', asset: 'USDC' }], freeOn: [{ dex: 'xyz', free: '400' }] };
    const main = { asset: 'USDC-PERP', equity: '1000', free: '800', usedMargin: '200', withdrawable: '800' };
    set('perps-account-summary:0xann', { ...main, ...xyz, dexEquity: { known: true, value: xyz.dexEquity } });
    lastLoans().set(list(500));
    expect(total()).toBe('1500');
    vi.advanceTimersByTime(60_000);
    lastLoans().set(list(500));
    expect(total()).toBe('1500');
    expect(money.ownAccount.read()).toMatchObject({
      value: { loans: { lent: '0', owed: '500' }, together: { equity: '1500', free: '1200' } },
    });
  });
  // $1,700 for $1,000 of their own, $200 that came in and $500 that they owe, for as long as the balance can't be read.
  it.fails('doesn’t count what they owe as theirs where the summary answers and the balance can’t be read', async () => {
    const { set, sum, total } = await borrower('1500', '0', list(500));
    expect(total()).toBe('1000');
    vi.advanceTimersByTime(1_000);
    sum('1700');
    w.readings.get('b:0xann')!.set(no);
    vi.advanceTimersByTime(60_000);
    set('next-loans:0xann', owes('500'));
    expect([null, '1000', '1200']).toContain(total());
  });
  // Catches: a debt of 10 HYPE that costs nothing as long as nobody knows its price, and $1,000 told as theirs (#19648).
  it('doesn’t know what they have while a debt has no price', async () => {
    account('0xann', 'ann', '1000');
    w.answers.set('next-loans:0xann', now([{ asset: 'HYPE', lent: '0', owed: '10' }]));
    const [money, { totalOf }] = [await import('./index'), await import('../../base/total')];
    const own = money.ownAccount.read();
    expect(own).toMatchObject({ value: { equity: '1000', inTrading: null, loans: null } });
    expect('value' in own && totalOf(own.value)).toBeNull();
    expect(money.have.read()).toMatchObject({ value: { everything: null } });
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

  // Catches: $84,070 on Home that becomes $7,628 half a minute after the exchange stopped answering, and grows back when it does again.
  it('keeps the last whole total, with its time, while a place that had answered is silent', async () => {
    account('0xann', 'ann', '1000');
    w.answers.set('wallet', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '200' }], unread: [] }));
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const money = await import('./index');
    const at = Date.now() - 30_000;
    const reading = (start: string) => [...w.readings].find(([key]) => key.startsWith(start))![1];
    const fresh = (of: unknown) => ({ ...(of as object), at });
    const amounts = () => {
      const now = money.holdings.read();
      return 'value' in now ? now.value.map((one) => [one.where, one.amount]) : now;
    };
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '1200' } });
    const [balances, inWallet] = [reading('b:0xann'), reading('next-wallet:')];
    for (const one of [balances, inWallet]) one.set(fresh(one.read()));

    // the network of the wallet is silent, and trading goes on: what lies there is of now, and the total isn't told as if it were
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '1200' } });
    inWallet.set(no);
    reading('perps-account-summary:0xann').set(ok({ asset: 'USDC', equity: '1010', free: '1010', usedMargin: '0', withdrawable: '1010' }));
    expect(money.drawnAccount.read()).toMatchObject({ is: 'old', value: { everything: '1200' } });
    const own = money.ownAccount.read();
    expect(own).toMatchObject({ is: 'known', value: { equity: '1010', inTrading: '1010' } });
    // an earlier sum never stands there as one of now
    expect('value' in own && 'everything' in own.value).toBe(false);
    // what the change of a day is counted from agrees with the rows: else what moved since would be told as a gain of the coins
    expect(money.have.read()).toMatchObject({ is: 'known', value: { everything: '1210', stands: { everything: '1200' } } });
    expect(money.holdings.read().is).toBe('known');
    expect(amounts()).toEqual([
      ['trading', '1010'],
      ['wallet', '200'],
    ]);
    const gaps = money.gaps.read();
    expect('value' in gaps && gaps.value.map((one) => one.words)).toEqual(['Your wallet on Base Sepolia couldn’t be read']);

    // the exchange as well, however long
    balances.set(no);
    vi.useFakeTimers({ now: Date.now() + 3_600_000, toFake: ['Date'] });
    try {
      w.tickers = { ...w.tickers };
      expect(money.drawnAccount.read()).toMatchObject({ is: 'old', value: { everything: '1200' } });
      expect(money.holdings.read().is).toBe('old');
      expect(amounts()).toContainEqual(['trading', '1010']);
    } finally {
      vi.useRealTimers();
    }

    // both answer again
    inWallet.set(ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '200' }], unread: [] }));
    balances.set(ok([{ asset: 'USDC', free: '1010', locked: '0', total: '1010' }]));
    money.drawnAccount.read();
    loansAgain();
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '1210' } });

    // and the next person has nothing of it
    w.answers.set('b:0xben', no);
    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    expect(JSON.stringify([money.drawnAccount.read(), money.holdings.read()])).not.toMatch(/1210|1010|200/);
  });

  // Catches: a partner that stays away freezing the total for good.
  it('counts without a place beside the trading account once it was silent for ten minutes, and names it', async () => {
    const { createStands } = await import('./stands');
    const say = createStands();
    const at = Date.now();
    const place = (asset: string, amount: string) => [{ asset, amount, sure: true }];
    const lies = (amount: string) => ({
      value: { coins: place('USDC', amount), leaves: '1000', stays: false, apart: [], positions: [], orders: [] },
      at,
    });
    let exchange: string | null = 'INTAFACED';
    const seen = (spending: unknown, between: unknown = { value: [], at }, trading: unknown = lies('1000')) =>
      ({
        value: {
          address: '0xann',
          exchange,
          trading,
          wallet: [],
          spending,
          between,
          price: () => '1',
          change: () => '0',
          name: () => null,
        },
        at,
      }) as Parameters<typeof say>[1];
    const [bank, silent] = [
      { value: { label: 'Partner', coins: place('USDC', '50'), leaves: null }, at },
      { missing: 'unread', why: 'No.' },
    ];
    expect(say('ann', seen(bank))).toMatchObject({ value: { everything: '1050' } });
    const stands = say('ann', seen(silent));
    expect(stands).toMatchObject({ value: { everything: '1050', stands: { since: at, everything: '1050', without: ['spending'] } } });
    expect('late' in stands).toBe(false);
    // who keeps the money is one name: never a stand-in first, and never gone again while the exchange doesn't say it (the beta, 25 Dec 2026)
    const keeper = (one: ReturnType<typeof say>) => 'value' in one && one.value.places.find((p) => p.where === 'trading')!.keptBy;
    exchange = null;
    expect(keeper(say('ann', seen(silent)))).toBe('INTAFACED');
    expect(keeper(createStands()('ann', seen(silent)))).toBe('');
    exchange = 'INTAFACED';

    // 500 on its way: while nobody says whether it arrived it isn't in the rows, and the total doesn't fall by it. Nor does it stand there twice
    // when it did arrive and trading goes silent as well
    const other = createStands();
    const way = { value: [{ id: 'd', to: 'trading', asset: 'USDC', amount: '500' }], at };
    expect(other('ann', seen(bank, way))).toMatchObject({ value: { everything: '1550' } });
    for (const [trading, rows] of [
      [lies('1000'), '1050'],
      [lies('1500'), '1550'],
      [silent, '1550'],
    ])
      expect(other('ann', seen(bank, silent, trading))).toMatchObject({
        value: {
          everything: rows,
          gaps: expect.arrayContaining([expect.objectContaining({ id: 'between' })]),
          stands: { everything: '1550' },
        },
      });
    const arrived = other('ann', seen(bank, undefined, lies('1500')));
    expect(arrived).toMatchObject({ value: { everything: '1550' } });
    expect('value' in arrived && arrived.value.stands).toBeUndefined();
    vi.useFakeTimers({ now: at + 10 * 60_000, toFake: ['Date'] });
    try {
      const now = say('ann', seen(silent));
      expect(now).toMatchObject({ value: { everything: '1000', gaps: [{ id: 'spending' }] } });
      expect('value' in now && now.value.stands).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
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
  // Catches: Home waiting on a month of detail just to place the first deposit, before anyone asks for a chart.
  it('dates the first move from the full record alone and still reads the finer record for a three-month chart', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { began, worth } = await import('./then');
    const stop = began.watch(() => undefined);
    const first = began.read();
    stop();
    if (first.is !== 'known' || first.value === null) throw new Error('missing first deposit');
    expect(Math.round((Date.now() - first.value) / 86_400_000)).toBe(5);
    const ranges = () => [...w.readings.keys()].filter((key) => key.startsWith('perps-account-history:'));
    expect(ranges()).toEqual(['perps-account-history:0xann:all']);
    worth('3M', 'everything').read();
    expect(ranges()).toContain('perps-account-history:0xann:month');
  });
  // Catches: Month disappearing for an eight-day account when the full record starts only six days ago.
  it.each([
    [6, 9, 8, true],
    [6, 7, 7, true],
    [6, 5, 6, true],
    [8, 9, 8, false],
    [9, 6, 8, false],
  ])('dates an eight-day deposit with records starting %i and %i days ago', async (all, month, start, needsMonth) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const now = Date.now();
    const ago = (days: number) => now - days * 86_400_000;
    const at = (days: number) => new Date(ago(days)).toISOString();
    const record = (days: number) =>
      ok({
        pnl: {
          known: true,
          value: [
            { at: at(days), value: '0' },
            { at: at(0), value: '20.5' },
          ],
        },
        accountValue: {
          known: true,
          value: [
            { at: at(days), value: days < 8 ? '1000' : '0' },
            { at: at(0), value: '1020.5' },
          ],
        },
      });
    w.answers.set('perps-account-history:0xann:all', record(all));
    w.answers.set('perps-account-history:0xann:month', record(month));
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: at(8) }]));
    const { began } = await import('./then');
    expect(began.read()).toMatchObject({ is: 'known', value: ago(start) });
    expect(w.readings.has('perps-account-history:0xann:month')).toBe(needsMonth);
  });
  // Catches: "since you began" over a line that only starts where the exchange's record does, long after their first deposit.
  it.each([
    ['nothing was there before it', [5, 6], false],
    ['something was there before it', [5, 200], true],
  ])('says of a line that starts late whether %s', async (_what, days, before) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const came = days.map((ago, i) => ({
      arrivalId: `1:${ago}`,
      kind: 'deposit',
      asset: 'USDC',
      amount: i === 0 ? '999.6' : '0.4',
      arrivedAt: new Date(Date.now() - ago * 86_400_000).toISOString(),
    }));
    w.answers.set('next-arrivals:0xann', ok(came));
    const { began, worth } = await import('./then');
    const [line, first] = [worth('1Y', 'everything').read(), began.read()];
    if (!('value' in line) || !('value' in first)) throw new Error('nothing is known');
    expect(line.value[0]?.gap ?? false).toBe(before);
    expect(Math.round((Date.now() - first.value!) / 86_400_000)).toBe(before ? 7 : 6);
  });
  // Catches: months of trades worked out again at every answer that says nothing new, which kept an open page busy with nothing.
  it('works out a trade once, and again only when the exchange says something else about it', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const looked = { trades: 0, deposits: 0 };
    const count = <T extends object>(what: keyof typeof looked, amount: string, row: T) =>
      Object.defineProperty(row, 'amount', { enumerable: true, get: () => ((looked[what] += 1), amount) });
    const day = new Date(Date.now() - 86_400_000).toISOString();
    const rest = { venueClientOrderId: null, symbol: 'ETH-USDC', side: 'buy', price: '2000', role: 'taker', realisedPnl: null };
    const trade = (fillId: string, amount: string) =>
      count('trades', amount, { ...rest, fillId, venueFee: '1', builderFee: '0', feeAsset: 'USDC', filledAt: day });
    const deposit = (arrivalId: string, amount: string) =>
      count('deposits', amount, { arrivalId, kind: 'deposit', asset: 'USDC', arrivedAt: new Date().toISOString() });
    const [first, second, came] = [trade('x', '0.1'), trade('y', '0.2'), deposit('1:0x1', '1000')];
    w.answers.set('next-fills-all:0xann', ok([first, second]));
    w.answers.set('next-arrivals:0xann', ok([came]));
    const { listed } = await import('./lists');
    const reading = (key: string) => w.readings.get(`${key}:0xann`)!;
    const moved = () => {
      const now = listed.read();
      return 'value' in now ? now.value.moved : [];
    };
    const [before, once] = [moved(), { ...looked }];
    expect(before).toHaveLength(3);

    // the same deposits, read again a moment later
    reading('next-arrivals').set({ ...(reading('next-arrivals').read() as object), at: 2_000 });
    expect(moved()).toBe(before);
    expect(looked).toEqual(once);

    // one more of them, and the trades are still the same two
    reading('next-arrivals').set(ok([came, deposit('1:0x2', '7')]));
    expect(moved().map((one) => one.amount)).toContain('7');
    expect(looked.trades).toBe(once.trades);

    // the exchange corrects one trade
    reading('next-fills-all').set(ok([trade('x', '0.3'), second]));
    expect(moved().map((one) => one.more)).toEqual(expect.arrayContaining(['0.3 at 2000', '0.2 at 2000']));
    expect(moved()).toHaveLength(4);
  });
  // Catches: a coin's own day that is another figure than its line under the sum of the day, where nothing of it was sold.
  it('gives a coin that was only bought the same day, to the cent, as the sum does', async () => {
    account('0xann', 'ann', '8828.74');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.1, 1.01, 0.5, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) }]));
    const rest = { venueClientOrderId: null, symbol: 'BTC-USDC', role: 'taker', builderFee: '0', feeAsset: 'USDC', realisedPnl: null };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '90000', amount: '0.013', venueFee: '1.26', filledAt: at(0.8) };
    w.answers.set('next-fills-all:0xann', ok([bought]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '8828.74'), lies('BTC', '0.013')]));
    w.tickers = { 'BTC-USDC': { mark: '90555.55', last: '90555.55', changePct: '0.01' } };
    const then = await import('./then');
    const [day, own] = [then.change('1D', 'everything').read(), then.holdings.read()];
    expect('value' in day && day.value.by).toMatchObject([{ asset: 'BTC', made: '5.96', exact: '5.96215' }]);
    expect('value' in own && own.value.map((one) => [one.asset, one.day, one.sold])).toEqual([
      ['USDC', '0', undefined],
      ['BTC', '5.96', undefined],
    ]);
  });
  // Catches: "Solana −$0.61" for what is left of a coin bought and partly sold that day while its price is missing, as if it were worth nothing: the
  // future has a price, so the past was counted with it (#18673). Under a dollar it passed for a fee that no list shows.
  it('doesn’t know what a time brought in which a coin was bought that has no price now', async () => {
    account('0xann', 'ann', '9999.37808896');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [34, 31.01, 7.01, 1.01, 0.3, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const one of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${one}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(35) }]));
    const rest = { venueClientOrderId: null, symbol: 'SOL-USDC', role: 'taker', venueFee: '0', builderFee: '0', feeAsset: 'USDC' };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '63.4', amount: '0.24', realisedPnl: null, filledAt: at(0.8) };
    const sold = { ...rest, fillId: 'b', side: 'sell', price: '63.36', amount: '0.230336', realisedPnl: null, filledAt: at(0.4) };
    w.answers.set('next-fills-all:0xann', ok([sold, bought]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '9999.37808896'), lies('SOL', '0.009664')]));
    const candles = (minutes: number) => {
      const last = Math.floor(Date.now() / (minutes * 60_000)) * minutes * 60_000;
      return Array.from({ length: 372 }, (_, i) => ({
        openAt: new Date(last - (371 - i) * minutes * 60_000).toISOString(),
        openPrice: '63.4',
        closePrice: '63.4',
        highPrice: '63.4',
        lowPrice: '63.4',
      }));
    };
    for (const [step, minutes] of [
      ['15m', 15],
      ['30m', 30],
      ['2h', 120],
      ['1d', 1440],
    ] as const)
      for (const market of ['SOL-USDC', 'SOL-PERP'])
        w.answers.set(`next-past:${market} ${step}`, { ...ok(candles(minutes)), at: Date.now() });
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const quote = { mark: '63.4', last: '63.4', changePct: '0' };
    const ranges = ['1D', '1W', '1M'] as const;

    w.tickers = { 'SOL-PERP': quote };
    const blind = await import('./then');
    const why = 'The price of SOL isn’t known right now.';
    expect(ranges.map((range) => blind.change(range, 'everything').read())).toEqual(ranges.map(() => ({ is: 'unknown', why })));
    // a month that begins where the price went missing would be kept so for good
    expect(blind.pastFor('ALL recorded').read()).toMatchObject({ is: 'known', value: { stopped: why, partial: true } });

    // with its price the same coin did what the sale lost
    vi.resetModules();
    w.readings.clear();
    w.tickers = { 'SOL-USDC': quote, 'SOL-PERP': quote };
    const { change } = await import('./then');
    for (const range of ranges)
      expect(change(range, 'everything').read()).toMatchObject({ value: { by: [{ asset: 'SOL', exact: '-0.00921344' }] } });
  });
  // Catches: "In the last 24 hours" standing empty until the price history of every coin was read, and a coin's own day that is another figure than
  // its line under that sum.
  it('knows the last 24 hours without any price history, and each coin says the same as the sum', async () => {
    account('0xann', 'ann', '8836.9342');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.1, 1.01, 0.5, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) };
    w.answers.set('next-arrivals:0xann', ok([came]));
    const fill = (fillId: string, side: string, amount: string, price: string, venueFee: string, days: number) => ({
      fillId,
      venueClientOrderId: null,
      symbol: 'BTC-USDC',
      side,
      price,
      amount,
      role: 'taker',
      venueFee,
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: null,
      filledAt: at(days),
    });
    w.answers.set(
      'next-fills-all:0xann',
      ok([fill('b', 'sell', '0.007', '91234.5', '0.4473', 0.4), fill('a', 'buy', '0.02', '90000', '1.26', 0.8)]),
    );
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '8836.9342'), lies('BTC', '0.013')]));
    w.tickers = { 'BTC-USDC': { mark: '90555.55', last: '90555.55', changePct: '0.01' } };

    const then = await import('./then');
    expect(then.worth('1D', 'everything').read().is).toBe('loading');
    expect(then.began.read()).toMatchObject({ is: 'known', value: Date.parse(came.arrivedAt) });
    // Catches: "what did I pay in fees this month?" waiting a minute for prices that no fee needs.
    expect(then.change('1M', 'everything').read().is).toBe('loading');
    for (const range of ['1D', '1W', '1M']) expect(then.fees(range).read()).toMatchObject({ is: 'known', value: '-1.7073' });
    expect(then.change('1D', 'everything').read()).toMatchObject({
      is: 'known',
      value: {
        from: '10000',
        to: '10014.15635',
        coins: '15.86365',
        fees: '-1.7073',
        by: [{ asset: 'BTC', where: 'trading', made: '14.16', exact: '14.15635', had: '1800' }],
      },
    });
    // the trading account with its coins says the same, where its dollars alone fell by what the coin cost (#17483)
    expect(then.change('1D', 'place').read()).toMatchObject({
      value: { from: '10000', to: '10014.15635', deposits: '0', withdrawals: '0', trading: '0', coins: '15.86365', fees: '-1.7073' },
    });
    // Catches: "+$0.08" beside 48 cents of a coin, made by what had been sold of it: 0.013 of the 0.02 are left, and their part of 1,801.26 was 1,170.819.
    const own = then.holdings.read();
    expect('value' in own && own.value.map(({ asset, day, sold }) => [asset, day, sold])).toEqual([
      ['USDC', '0', undefined],
      ['BTC', '6.40315', true],
    ]);

    // Catches: "+$4 in 24h" where it was +$303, for the minute in which the past of a copied account is still being read.
    const { isHere, pastComes, standsAnew } = await import('./settled');
    const { ALL_HERE, NONE_YET } = await import('../copy/words');
    const day = () => then.change('1D', 'everything').read().is;
    const coins = () => {
      const now = then.holdings.read();
      return 'value' in now ? now.value.map((one) => one.day) : null;
    };
    pastComes(NONE_YET);
    expect([day(), then.changeSince(Date.now() - 86_400_000).read().is, coins()]).toEqual(['loading', 'loading', [null, null]]);
    pastComes(ALL_HERE);
    standsAnew();
    // it is there, and these lists were still read before that
    expect(day()).toBe('loading');
    for (const [key, one] of w.readings) {
      const now = one.read() as { data?: unknown };
      // the exchange's clock, seconds behind this one
      if (/0xann/.test(key) && now.data) one.set({ ...now, at: Date.now() - 5_000 });
    }
    expect([day(), coins()]).toEqual(['known', ['0', '6.40315']]);

    // Catches: a day that waits for funding of months ago, a month told without it, or either thrown away when it comes.
    const month = () => isHere((one) => one.read(), then.beganBy('1M'));
    expect(month()).toBe(true);
    pastComes(Date.now() - 8 * 86_400_000);
    expect([day(), coins(), month()]).toEqual(['known', ['0', '6.40315'], false]);
    expect(then.change('1M', 'everything').read().is).toBe('loading');
    pastComes(ALL_HERE);
    // it is with our service, and this page has the funding of before
    expect([day(), month()]).toEqual(['known', false]);
    const paid = w.readings.get('next-funding-all:0xann')!;
    const was = paid.read() as { data?: unknown };
    paid.set({ ...was, at: Date.now() + 1 } as never);
    expect([day(), month()]).toEqual(['known', true]);

    // Catches: the week that has just become whole going back to dots while the funding of the month before it is read.
    const week = () => isHere((one) => one.read(), then.beganBy('1W'));
    const readAgain = (after: number) => paid.set({ ...was, at: Date.now() + after } as never);
    pastComes(Date.now() - 2 * 86_400_000);
    // after everything was here less of it can't be: that is another copy, and nothing of it is known before its lists are read
    expect([day(), week()]).toEqual(['known', false]);
    pastComes(Date.now() - 9 * 86_400_000);
    expect([day(), week()]).toEqual(['known', false]);
    readAgain(2);
    expect([week(), month()]).toEqual([true, false]);
    pastComes(Date.now() - 40 * 86_400_000);
    expect([week(), month()]).toEqual([true, false]);
    readAgain(3);
    expect([week(), month()]).toEqual([true, true]);

    // somebody else, or another wallet, waits for nobody's past
    pastComes(NONE_YET);
    expect(day()).toBe('loading');
    w.owner.set({ address: '0xben', unknown: false });
    const { settled } = await import('./settled');
    expect(settled.read()).toBe(true);
  });
  // Catches: "It began with" $258,779, $258,905 and $258,848 within a minute, with nothing moved (the beta, 25 Dec 2026). The exchange's records are
  // read up to a minute apart, and what the open trade made in between was taken off, or added to, every day of last month.
  it('says one and the same of a day that is over, whenever each record and the balance were read', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      const at = (text: string) => new Date(`2026-${text}:00.000Z`).toISOString();
      const line = (...of: [string, string][]) => of.map(([when, value]) => ({ at: at(when), value }));
      const known = (value: unknown) => ({ known: true, value });
      /** Every record ends with the moment it was read, and with what the trade had made by then. */
      const read = (all: [string, string], month: [string, string], now: string, balanceAt: number) => {
        const worth = (made: string) => String(1000 + Number(made));
        const answers: Record<string, unknown> = {
          'perps-account-history:0xann:all': {
            pnl: known(line(['11-14T00:00', '0'], ['11-30T10:00', '50'], ['12-20T00:00', '80'], all)),
            accountValue: known(line(['11-14T00:00', '1000'], [all[0], worth(all[1])])),
          },
          // it counts from the day on which it begins, when 40 had been made
          'perps-account-history:0xann:month': {
            pnl: known(
              line(
                ['11-24T12:00', '0'],
                ['11-30T10:00', '10'],
                ['11-30T22:00', '12'],
                ['12-20T00:00', '40'],
                [month[0], String(Number(month[1]) - 40)],
              ),
            ),
            accountValue: known(line(['11-24T12:00', '1040'], [month[0], worth(month[1])])),
          },
          // the last day shares no moment with any other record
          'perps-account-history:0xann:day': {
            pnl: known(line(['12-23T11:55', '0'], ['12-24T06:00', '7'], [month[0], String(Number(month[1]) - 90)])),
            accountValue: known(line(['12-23T11:55', '1090'], [month[0], worth(month[1])])),
          },
          'perps-account-summary:0xann': { asset: 'USDC', equity: worth(now), free: '0', usedMargin: '0', withdrawable: '0' },
        };
        for (const [key, value] of Object.entries(answers)) {
          const answer = { data: { value }, failure: null, at: balanceAt };
          w.answers.set(key, answer);
          w.readings.get(key)?.set(answer);
        }
      };
      account('0xann', 'ann', '1118');
      history('0xann');
      w.answers.set(
        'next-arrivals:0xann',
        ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: at('11-13T00:00') }]),
      );
      const held = {
        symbol: 'SOL-PERP',
        side: 'long',
        size: '80',
        entryPrice: '97',
        markPrice: '100',
        unrealisedPnl: '118',
        margin: '400',
      };
      w.answers.set('p:0xann:true', ok([{ ...held, liquidationPrice: { known: false } }]));
      read(['12-24T11:59', '100'], ['12-24T12:00', '115'], '118', 1_000);

      const [then, { moneyWith }] = [await import('./then'), await import('./rooms')];
      const seen = () => {
        const [papers, day] = [moneyWith().statements.read(), then.change('1D', 'place').read()];
        return [
          'value' in papers ? papers.value.map((one) => [one.id, one.start]) : papers,
          'value' in day ? [day.value.from, day.value.trading] : day,
        ];
      };
      // Catches: "It began with" the very sum of now, going up and down with every price, while the past of a copied account is still being read
      const { pastComes } = await import('./settled');
      const { ALL_HERE, NONE_YET } = await import('../copy/words');
      pastComes(NONE_YET);
      expect(moneyWith().statements.read()).toEqual({ is: 'loading' });
      pastComes(ALL_HERE);
      // 1,000 came in and 52 had been made by the last record of November; a day ago it was 90
      const began = [
        ['2026-12', '1052'],
        ['2026-11', '1000'],
      ];
      expect(seen()).toEqual([began, ['1090', '28']]);
      // half a minute later, each read at another moment and the trade elsewhere again
      read(['12-24T12:00', '131'], ['12-24T11:59', '96'], '104', 1_500);
      expect(seen()).toEqual([began, ['1090', '14']]);
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: a month that is over told with other cents to the next device or in March, one that is kept after a single look or while a place is silent,
  // and a list that can't be read passed off as the figures that were kept.
  it('keeps a month that is over once it was told the same way twice, and then tells what is kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      const known = (...of: [string, string][]) => ({
        known: true,
        value: of.map(([day, value]) => ({ at: `2026-${day}:00.000Z`, value })),
      });
      account('0xann', 'ann', '1118.004');
      history('0xann');
      const record = ok({
        pnl: known(['11-14T00:00', '0'], ['12-01T00:00', '52.006'], ['12-24T12:00', '118.004']),
        accountValue: known(['11-14T00:00', '1000'], ['12-24T12:00', '1118.004']),
      });
      for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
      const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: '2026-11-13T00:00:00.000Z' };
      w.answers.set('next-arrivals:0xann', ok([came]));
      w.answers.set('wallet', ok({ rows: [], unread: [] }));
      w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
      const asked: { opening: unknown; months: { id: string; start: string; end: string; made: string }[] }[] = [];
      w.api.set({ call: (_record: unknown, input: (typeof asked)[number]) => Promise.resolve({ ok: true, data: asked.push(input) }) });
      const { moneyWith } = await import('./rooms');
      const { statements } = moneyWith();
      const seen = () => {
        const now = statements.read();
        return 'value' in now ? now.value.map((one) => [one.id, one.start, one.trading, one.end]) : now;
      };
      const looks = (seconds: number) => {
        vi.setSystemTime(Date.now() + seconds * 1_000);
        // a new answer of the exchange, which says the same
        w.readings.get('perps-account-summary:0xann')?.set({ ...(w.answers.get('perps-account-summary:0xann') as object) });
        return seen();
      };
      const told = [
        ['2026-12', '1052.01', '65.99', '1118'],
        ['2026-11', '1000', '52.01', '1052.01'],
      ];
      expect([looks(0), looks(59), asked]).toEqual([told, told, []]);
      expect(looks(2)).toEqual(told);
      expect(asked).toMatchObject([
        {
          opening: { at: '2026-11-14T00:00:00.000Z', value: '1000' },
          months: [{ id: '2026-11', start: '1000', end: '1052.01', made: '52.006' }],
        },
      ]);
      // what another device told first stands, also where it is another figure, and the month that runs begins with it
      const [first] = asked;
      const kept = { ...first!.months[0]!, trading: '51.5', end: '1051.5', made: '51.5' };
      w.readings.get('next-months:ann v:0xann:')!.set(ok({ opening: first!.opening, months: [kept] }));
      expect(looks(5)).toEqual([
        ['2026-12', '1051.5', '66.5', '1118'],
        ['2026-11', '1000', '51.5', '1051.5'],
      ]);
      // Catches: the room empty for a minute, or a correction shown that is gone again a moment later, because one list came before another.
      const list = w.readings.get('next-arrivals:0xann')!;
      const corrects = () => {
        const now = statements.read();
        return 'value' in now ? [now.is, now.value.map((one) => one.corrected), now.value[1]!.end] : now;
      };
      list.set(ok([came, { ...came, arrivalId: '1:0x2', amount: '0.5', arrivedAt: '2026-11-20T00:00:00.000Z' }]));
      expect([looks(1), corrects()]).toEqual([expect.any(Array), ['old', [undefined, undefined], '1051.5']]);
      list.set(ok([came]));
      expect([looks(1), corrects()]).toEqual([expect.any(Array), ['known', [undefined, undefined], '1051.5']]);
      list.set(ok([came, { ...came, arrivalId: '1:0x2', amount: '0.5', arrivedAt: '2026-11-20T00:00:00.000Z' }]));
      expect([looks(1), looks(61), corrects()]).toEqual([expect.any(Array), expect.any(Array), ['known', ['0.5', undefined], '1051.5']]);
      w.readings.get('next-months:ann v:0xann:')!.set(no);
      const now = statements.read();
      expect('value' in now && now.value[1]!.note).toContain('can’t be read right now');
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: thirteen coins read one after another, so that a month's line came after half a minute.
  it('asks for the prices of every coin at once', async () => {
    account('0xann', 'ann', '100');
    history('0xann');
    const coins = ['BTC', 'ETH', 'SOL'];
    w.answers.set('b:0xann', ok(coins.map((asset) => ({ asset, free: '1', locked: '0', total: '1' }))));
    w.tickers = Object.fromEntries(coins.map((asset) => [`${asset}-USDC`, { mark: '10', last: '10', changePct: '0' }]));
    const then = await import('./then');
    expect(then.worth('1M', 'place').read().is).toBe('loading');
    const asked = [...w.readings.keys()].filter((key) => key.startsWith('next-past:')).map((key) => key.split(/[: ]/)[1]);
    expect(new Set(asked)).toEqual(new Set(['BTC-USDC', 'ETH-USDC', 'SOL-USDC']));
  });
  // Catches: "not known" for good on every range after a move to a sub-account or a vault, and that move told as a loss or as money sent away.
  it('still knows what changed after a move to a sub-account and into a vault and back', async () => {
    // 1,000 came in and trading made 20.50; 300 went to a sub-account and 50 of it came back, 200 went into a vault and 210 came back
    account('0xann', 'ann', '780.5');
    history('0xann');
    const { change } = await import('./then');
    expect(change('1W', 'everything').read()).toMatchObject({
      is: 'unknown',
      why: expect.stringContaining('doesn’t explain your balance'),
    });

    vi.resetModules();
    w.readings.clear();
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const move = (moveId: string, kind: string, direction: string, amount: string, days: number) => ({
      moveId,
      with: kind,
      direction,
      asset: 'USDC-PERP',
      amount,
      place: `0x${'a1'.repeat(20)}`,
      movedAt: at(days),
    });
    const moves = [
      move('a', 'sub_account', 'out', '300', 4),
      move('b', 'sub_account', 'in', '50', 3),
      move('c', 'vault', 'out', '200', 1.5),
      move('d', 'vault', 'in', '210', 1),
    ];
    w.answers.set('next-own-moves:0xann', ok(moves));
    const then = await import('./then');
    for (const range of ['1W', '1M', '3M', '1Y', 'ALL'] as const)
      for (const of of ['everything', 'trading'] as const)
        expect(then.change(range, of).read()).toMatchObject({
          is: 'known',
          value: { from: '0', to: '780.5', deposits: '1000', withdrawals: '0', apart: '-240', trading: '20.5', coins: '0', fees: '0' },
        });
    expect(then.change('1W', 'trading').read()).toMatchObject({
      value: { note: 'Money in a sub-account or a vault isn’t counted here.' },
    });
    expect(then.worth('1W', 'everything').read()).toMatchObject({ value: [{ v: 0 }, { v: 750 }, { v: 780.5 }] });

    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    expect(money.activity({ what: 'money' }).read()).toMatchObject({
      value: {
        lines: [
          { words: 'USDC moved from a vault', what: 'transfer', amount: '210', effect: '210' },
          { words: 'USDC moved to a vault', what: 'transfer', amount: '-200', effect: '-200' },
          { words: 'USDC moved from a sub-account', what: 'transfer', amount: '50', effect: '50' },
          { words: 'USDC moved to a sub-account', what: 'transfer', amount: '-300', effect: '-300' },
          { words: 'USDC deposited' },
        ],
        sums: { in: '1000', out: '0', apart: '-240', earned: '0', net: '760' },
        gaps: [],
      },
    });
    expect(money.people.read()).toMatchObject({ value: [] });
    expect(money.results('1W').read()).toMatchObject({ value: { total: '20.5' } });
  });
  // Catches: $10,000 told as $9,640 on the days between buying coins and staking them, and no day before known, because no list said that they left.
  it('knows what lay there before coins went into staking', async () => {
    account('0xann', 'ann', '9600');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.5, 4, 1, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) }]));
    const rest = { venueClientOrderId: null, symbol: 'HYPE-USDC', role: 'taker', venueFee: '0', builderFee: '0', feeAsset: 'USDC' };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '40', amount: '10', realisedPnl: null, filledAt: at(3) };
    w.answers.set('next-fills-all:0xann', ok([bought]));
    const staked = { moveId: 's', with: 'staking', direction: 'out', asset: 'HYPE', amount: '9', place: '', movedAt: at(2) };
    w.answers.set('next-own-moves:0xann', ok([staked]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '9600'), lies('HYPE', '1')]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' } };
    for (const [step, minutes] of [
      ['30m', 30],
      ['1d', 1440],
    ] as const) {
      const last = Math.floor(Date.now() / (minutes * 60_000)) * minutes * 60_000;
      const candles = Array.from({ length: 372 }, (_, i) => ({
        openAt: new Date(last - (371 - i) * minutes * 60_000).toISOString(),
        openPrice: '40',
        closePrice: '40',
        highPrice: '40',
        lowPrice: '40',
      }));
      w.answers.set(`next-past:HYPE-USDC ${step}`, { ...ok(candles), at: Date.now() });
    }
    const then = await import('./then');
    const line = then.worth('1W', 'everything').read();
    const worth = (days: number) => ('value' in line ? line.value.findLast((one) => one.t <= Date.parse(at(days)))?.v : null);
    expect([5.2, 4, 2.5, 1].map(worth)).toEqual([0, 10_000, 10_000, 9_640]);
    expect(then.change('1W', 'everything').read()).toMatchObject({
      value: { deposits: '10000', apart: '-360', coins: '0', note: expect.stringContaining('Coins in staking aren’t counted here.') },
    });
    const { moneyWith } = await import('./rooms');
    expect(moneyWith().activity({ what: 'money' }).read()).toMatchObject({
      value: { lines: [{ words: 'HYPE moved to staking', more: null, coin: '-9', effect: '-360' }, { words: 'USDC deposited' }], gaps: [] },
    });
  });
  // Catches: every day before a reward told too high by the reward, because the coins that are held now counted as owned all along (#19172).
  it.each([
    // what was given, and the worth 5.2, 4, 2.1 and 1 day ago
    ['a reward in a coin', [], '10000', [0, 10_000, 10_000, 10_080], { deposits: '10080', fees: '0', coins: '0' }],
    [
      'an airdrop, a reward in dollars and the fee for opening the account',
      [
        { moveId: 'o', with: 'opening', direction: 'out', asset: 'USDC', amount: '1', movedAt: 4.9 },
        { moveId: 'a', with: 'airdrop', direction: 'in', asset: 'PURR', amount: '100', movedAt: 2.2 },
        { moveId: 'd', with: 'reward', direction: 'in', asset: 'USDC', amount: '50', movedAt: 1.5 },
      ],
      '10049',
      [0, 9_999, 10_009, 10_139],
      { deposits: '10130', fees: '-1', coins: '10' },
    ],
    [
      'coins that were lent out, and dollars that were borrowed',
      [
        { moveId: 'l', with: 'lending', direction: 'out', asset: 'USDC', amount: '1000', movedAt: 3 },
        { moveId: 'b', with: 'loan', direction: 'in', asset: 'USDC', amount: '500', movedAt: 1.5 },
      ],
      '9500',
      // 0.50 was earned and 0.20 is owed on top of it: what is known only as it stands now counts at the last loan
      [0, 10_000, 10_000, 10_080.3],
      { deposits: '10080', withdrawals: '0', fees: '0', coins: '0.3', note: expect.stringContaining('What lending made') },
    ],
  ])('knows what lay there before the exchange gave them %s', async (_, more, dollars, was, change) => {
    account('0xann', 'ann', dollars);
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.5, 4, 2.1, 1, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) }]));
    const reward = { moveId: 'r', with: 'reward', direction: 'in', asset: 'HYPE', amount: '2', movedAt: 2 };
    w.answers.set('next-own-moves:0xann', ok([reward, ...more].map((one) => ({ ...one, place: '', movedAt: at(one.movedAt) }))));
    if (more.some((one) => one.with === 'loan')) w.answers.set('next-loans:0xann', now([{ asset: 'USDC', lent: '1000.5', owed: '500.2' }]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    const given = more.some((one) => one.asset === 'PURR');
    w.answers.set('b:0xann', ok([lies('USDC', dollars), lies('HYPE', '2'), ...(given ? [lies('PURR', '100')] : [])]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' }, 'PURR-USDC': { mark: '0.1', last: '0.1', changePct: '0' } };
    alwaysAt('HYPE-USDC', '40');
    alwaysAt('PURR-USDC', '0.1');
    const then = await import('./then');
    const line = then.worth('1W', 'everything').read();
    const worth = (days: number) => ('value' in line ? line.value.findLast((one) => one.t <= Date.parse(at(days)))?.v : null);
    expect([5.2, 4, 2.1, 1].map(worth)).toEqual(was);
    expect(then.change('1W', 'everything').read()).toMatchObject({ value: change });
    const { moneyWith } = await import('./rooms');
    const told = moneyWith().activity({ what: 'money' }).read();
    const lines = 'value' in told ? told.value.lines.map(({ words, more: beside, effect }) => [words, beside, effect]) : [];
    const ROWS: Record<string, readonly (string | null)[]> = {
      r: ['HYPE reward claimed', 'From the exchange', '80'],
      o: ['Fee for opening your account', 'Taken once', '-1'],
      a: ['PURR airdrop received', 'Given out before anybody could trade it', '0'],
      d: ['USDC reward claimed', 'From the exchange', '50'],
      l: ['USDC lent out', null, '-1000'],
      b: ['USDC borrowed', null, '500'],
    };
    for (const { moveId } of [reward, ...more]) expect(lines).toContainEqual(ROWS[moveId]);
    expect(lines).toHaveLength(2 + more.length);
  });
  // Catches: "$1,080 yesterday" for $1,000, as something known, until the exchange's list told of a reward that already lay there: the list was read
  // ten seconds before the balance, and nobody asked whether it could know.
  it.each([
    ['on the first look', false],
    ['while the page is open', true],
  ])('says nothing of yesterday with a reward that its list can’t know yet, %s', async (_, open) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', '1000');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const read = (value: unknown, ago = 0) => ({ ...ok(value), at: Date.now() - ago * 1_000 });
    const pnl = [5.5, 4, 2, 1, 0].map((days) => ({ at: at(days), value: '0' }));
    for (const range of ['day', 'week', 'month', 'all'])
      w.answers.set(`perps-account-history:0xann:${range}`, read({ pnl: { known: true, value: pnl }, accountValue: { known: false } }));
    for (const list of ['arrivals', 'departures', 'own-moves']) {
      const was = w.answers.get(`next-${list}:0xann`) as { data: { value: unknown } };
      w.answers.set(`next-${list}:0xann`, read(was.data.value, 10));
    }
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    const [dollars, reward] = [lies('USDC', '1000'), lies('HYPE', '2')];
    w.answers.set('b:0xann', read(open ? [dollars] : [dollars, reward]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '10' } };
    alwaysAt('HYPE-USDC', '40');
    const [then, { ownAccount, holdings }] = [await import('./then'), await import('./index')];
    const line = then.worth('1W', 'everything');
    onTestFinished(line.watch(() => undefined));
    const yesterday = () => {
      const now = line.read();
      return now.is === 'known' ? now.value.findLast((one) => one.t <= Date.parse(at(1)))!.v : now.is;
    };
    const day = () => {
      const [now, all] = [then.change('1D', 'everything').read(), holdings.read()];
      return ['value' in now ? now.value.from : now.is, 'value' in all ? all.value.find((one) => one.asset === 'HYPE')?.day : all.is];
    };
    if (open) {
      expect([yesterday(), day()[0]]).toEqual([1_000, '1000']);
      vi.setSystemTime(Date.now() + 1_000);
      w.readings.get('b:0xann')!.set(read([dollars, reward]));
    }
    // what they have now is known as soon as the exchange said that none of it is borrowed
    if (open) {
      expect(ownAccount.read()).toMatchObject({ value: { everything: '1000' } });
      loansAgain();
    }
    expect(ownAccount.read()).toMatchObject({ value: { everything: '1080' } });
    expect(yesterday()).toBe(open ? 1_000 : 'loading');
    expect(day()).toEqual([open ? '1000' : 'loading', null]);

    // the same list once more, from before it could know: still nothing
    vi.setSystemTime(Date.now() + 1_000);
    w.readings.get('next-own-moves:0xann')!.set(read([], 10));
    expect(yesterday()).toBe(open ? 1_000 : 'loading');
    vi.setSystemTime(Date.now() + 5_000);
    const told = { moveId: 'r', with: 'reward', direction: 'in', asset: 'HYPE', amount: '2', place: '', movedAt: at(0.001) };
    w.readings.get('next-own-moves:0xann')!.set(read([told]));
    expect(yesterday()).toBe(1_000);
    expect(then.change('1W', 'everything').read()).toMatchObject({ value: { from: '0', to: '1080', deposits: '1080', coins: '0' } });
  });
  /** $1,000 paid in five days ago, and $80 in HYPE that the exchange gave them just now and that `told` tells of. */
  const givenHype = async (coins: boolean, readAgo: number) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', '1000');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const read = (value: unknown, ago = 0) => ({ ...ok(value), at: Date.now() - ago * 1_000 });
    const pnl = [5.5, 4, 2, 1, 0].map((days) => ({ at: at(days), value: '0' }));
    for (const range of ['day', 'week', 'month', 'all'])
      w.answers.set(`perps-account-history:0xann:${range}`, read({ pnl: { known: true, value: pnl }, accountValue: { known: false } }));
    for (const list of ['arrivals', 'departures', 'own-moves']) {
      const was = w.answers.get(`next-${list}:0xann`) as { data: { value: unknown } };
      w.answers.set(`next-${list}:0xann`, read(was.data.value, readAgo));
    }
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    const [dollars, reward] = [lies('USDC', '1000'), lies('HYPE', '2')];
    w.answers.set('b:0xann', read(coins ? [dollars, reward] : [dollars]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' } };
    alwaysAt('HYPE-USDC', '40');
    const then = await import('./then');
    const [line, day] = [then.worth('1W', 'everything'), then.change('1D', 'everything')];
    const heard = vi.fn();
    for (const one of [line, day]) onTestFinished(one.watch(heard));
    const before = Date.parse(at(1));
    return {
      heard,
      comes: () => {
        w.readings.get('b:0xann')!.set(read([dollars, reward]));
        // none of it is borrowed
        loansAgain();
      },
      /** Every list is read again: `told`, and it tells of the reward now. */
      again: (told: boolean) => {
        for (const list of ['arrivals', 'departures'])
          w.readings.get(`next-${list}:0xann`)!.set(read((w.answers.get(`next-${list}:0xann`) as { data: { value: unknown } }).data.value));
        const row = { moveId: 'r', with: 'reward', direction: 'in', asset: 'HYPE', amount: '2', place: '', movedAt: at(0.0001) };
        w.readings.get('next-own-moves:0xann')!.set(read(told ? [row] : []));
      },
      /** Each sum that the line draws of the days before the reward, which begin before the deposit, and what the last day began with. */
      past: () => {
        const [drawn, began] = [line.read(), day.read()];
        const sums = 'value' in drawn ? drawn.value.flatMap((one) => (one.t <= before ? [one.v] : [])) : [];
        return ['value' in drawn ? [...new Set(sums)] : drawn, 'value' in began ? began.value.from : began.is, drawn.is];
      },
    };
  };
  // Catches: a past that came out wrong and stays so: "$1,080 yesterday" for $1,000, because the list was four seconds older than the balance, or was
  // read after the reward and didn't tell of it yet. Nobody can know better then. The next list does, and it comes within 28 seconds (`MOVES_MS`).
  it.each([
    ['was read four seconds before the page opened', true, 4],
    ['is read after the reward and doesn’t tell of it yet', false, 0],
  ])('draws every day anew at the next list where the first one %s', async (_, coins, ago) => {
    const { again, comes, heard, past } = await givenHype(coins, ago);
    if (!coins) {
      expect(past()).toEqual([[0, 1_000], '1000', 'known']);
      vi.advanceTimersByTime(20_000);
      comes();
      expect(past()).toEqual([[0, 1_000], '1000', 'known']);
      vi.advanceTimersByTime(1_000);
      again(false);
    }
    expect(past()).toEqual([[80, 1_080], '1080', 'known']);
    vi.advanceTimersByTime(13_000);
    again(false);
    expect(past()).toEqual([[80, 1_080], '1080', 'known']);
    vi.advanceTimersByTime(13_000);
    heard.mockClear();
    again(true);
    expect(past()).toEqual([[0, 1_000], '1000', 'known']);
    expect(heard).toHaveBeenCalled();
    // and it stays so
    vi.advanceTimersByTime(60_000);
    expect(past()).toEqual([[0, 1_000], '1000', 'known']);
  });
  // Catches: a past that stands for ever, or a page that loads for ever, while no list comes that can know of the reward. Nothing else changes meanwhile.
  it.each([
    ['on the first look', true],
    ['while the page is open', false],
  ])('says after a minute that the past isn’t known where no list catches up, %s', async (_, coins) => {
    const { again, comes, heard, past } = await givenHype(coins, 10);
    if (!coins) {
      expect(past()).toEqual([[0, 1_000], '1000', 'known']);
      vi.advanceTimersByTime(1_000);
      comes();
    }
    const meanwhile = coins ? [{ is: 'loading' }, 'loading', 'loading'] : [[0, 1_000], '1000', 'known'];
    vi.advanceTimersByTime(29_000);
    expect(past()).toEqual(meanwhile);
    // the next list should have come by now, so it is told as what was known before
    vi.advanceTimersByTime(30_000);
    expect(past()).toEqual([...meanwhile.slice(0, 2), coins ? 'loading' : 'old']);
    heard.mockClear();
    vi.advanceTimersByTime(1_000);
    const why = 'What moved at the exchange was read before your balance changed, so what changed it isn’t known.';
    expect(past()).toEqual([{ is: 'unknown', why }, 'unknown', 'unknown']);
    expect(heard).toHaveBeenCalled();
    again(true);
    expect(past()).toEqual([[0, 1_000], '1000', 'known']);
  });
  // Catches: the first trade's fee counted twice where the exchange's record begins after it, and an unread wallet that nobody names.
  it('counts what trading made from nothing, and names a place that it can’t read', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const all = w.answers.get('perps-account-history:0xann:all') as { data: { value: { pnl: { value: { at: string }[] } } } };
    const { pnl, ...rest } = all.data.value;
    const value = [
      { at: pnl.value[1]!.at, value: '-0.5' },
      { at: pnl.value.at(-1)!.at, value: '20.5' },
    ];
    w.answers.set('perps-account-history:0xann:all', ok({ ...rest, pnl: { known: true, value } }));
    const { change } = await import('./then');
    expect(change('1W', 'trading').read()).toMatchObject({ value: { from: '0', deposits: '1000', trading: '20.5' } });
    expect(change('1W', 'trading').read()).not.toHaveProperty('value.note');
    expect(change('1W', 'everything').read()).toMatchObject({
      value: { note: expect.stringMatching(/^Your wallet on .+ couldn’t be read, so it isn’t counted here\.$/) },
    });
  });
  // Catches: "It began with −$8.78" (Hyperliquid's test network, 24 Dec 2026): the wallet couldn't be read, so it was missing from the total, and
  // what came into it still counted as money that came in.
  it.each([
    ['the whole wallet', no, '1000'],
    ['one coin of it', ok({ rows: [{ symbol: 'ETH', token: null, amount: '0' }], unread: ['USDC'] }), '1000'],
    ['nothing of it', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '500' }], unread: [] }), '1500'],
  ])('counts no move of what it leaves out: %s', async (_what, coins, deposits) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const at = Date.now() - 3 * 86_400_000;
    const row = { id: 'x', hash: '0x2', at, network: 'Base Sepolia', asset: 'USDC', amount: '500', way: 'in', with: '0xben', sure: true };
    const rows = [{ ...row, failed: false, link: null }];
    w.answers.set('passage', ok({ network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows, costs: [] }));
    w.answers.set('wallet', coins);
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const { change } = await import('./then');
    expect(change('1W', 'everything').read()).toMatchObject({ value: { from: '0', deposits, trading: '20.5' } });
  });
  // Catches: "It began with $9,996.46" for some seconds after $5 was sent, where it was $10,001.54 (the beta, 25 Dec 2026): the wallet is read more
  // often than the list of what moved in it.
  it('says one and the same of the days before a payment while its list doesn’t have it yet', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const at = Date.now() - 3 * 86_400_000;
    const base = { hash: '0x2', at, network: 'Base Sepolia', asset: 'USDC', with: '0xben', sure: true, failed: false, link: null };
    const came = { ...base, id: 'x', amount: '500', way: 'in' };
    const passage = (rows: unknown[]) => ok({ network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows, costs: [] });
    const lies = (amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
    w.answers.set('passage', passage([came]));
    w.answers.set('wallet', lies('500'));
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const [{ change }, { have }] = [await import('./then'), await import('./index')];
    const reading = (start: string) => [...w.readings].find(([key]) => key.startsWith(start))![1];
    const before = { value: { from: '0', deposits: '1500', withdrawals: '0', trading: '20.5' } };
    expect(change('1W', 'everything').read()).toMatchObject(before);

    reading('next-wallet:').set(lies('495'));
    expect(have.read()).toMatchObject({ value: { everything: '1515.5' } });
    expect(change('1W', 'everything').read()).toMatchObject(before);
    reading('next-passage:').set(
      passage([{ ...came }, { ...base, id: 'y', hash: '0x3', at: Date.now() - 60_000, amount: '5', way: 'out' }]),
    );
    expect(change('1W', 'everything').read()).toMatchObject({
      value: { from: '0', to: '1515.5', deposits: '1500', withdrawals: '-5', trading: '20.5' },
    });
  });
  it('says that it doesn’t know what changed when a list is silent', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('next-arrivals:0xann', no);
    const { change } = await import('./then');
    expect(change('1W', 'everything').read()).toEqual({ is: 'unknown', why: 'Your deposits at the exchange couldn’t be read.' });
  });

  // Catches: Home without its line for everybody because the moves on one network that holds nothing couldn't be read (#17416), and a deposit
  // out of that very network told as money from outside.
  it('leaves out a silent network that holds nothing, back to the last time money went anywhere, and books no statement', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('passage', no);
    w.answers.set('wallet', ok({ rows: [{ symbol: 'ETH', token: null, amount: '0' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const [then, { moneyWith }] = [await import('./then'), await import('./rooms')];
    const why = 'What moved in your wallet on Base Sepolia couldn’t be read';
    // the deposit of five days ago may have come from there, so nothing is said about the time before it
    const worth = then.worth('1W', 'everything').read();
    expect('value' in worth && worth.value.map((one) => one.v)).toEqual([1000, 1020.5]);
    expect(then.change('1W', 'everything').read()).toEqual({ is: 'unknown', why: `${why}.` });
    expect(then.pastFor('1W everything').read()).toMatchObject({ value: { note: `${why}, so it isn’t counted here.` } });
    expect(moneyWith().statements.read()).toEqual({ is: 'unknown', why: `${why}.` });
  });
  // Catches: "Correction −$11,848.56" and a month that begins under zero (the beta, 27 Dec 2026): the exchange paid into the person's own wallet, the
  // money went on from there, and the wallet's list begins later or lost it. Then the way in counted alone. Nothing but the figures shows it.
  it.each([
    ['begins later', 3, [400, 420.5], 'What moved in your wallet on Base Sepolia before then isn’t listed.'],
    ['lost it', null, [400, 400, 420.5], 'Some dollars left your wallet in a way no list shows, so you may have had more then.'],
  ])('counts nothing back past a payment to an empty wallet whose list %s', async (_what, days, line, why) => {
    account('0xann', 'ann', '420.5');
    history('0xann');
    const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const known = (...of: [number, string][]) => ({ known: true, value: of.map(([n, value]) => ({ at: ago(n), value })) });
    const pnl = known([6.9, '0'], [3.5, '0'], [2, '0'], [0, '20.5']);
    const record = ok({ pnl, accountValue: known([6.9, '0'], [3.5, '400'], [2, '400'], [0, '420.5']) });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    const fees = { fee: { known: true, value: '0' }, networkFee: { known: true, value: '1' } };
    const left = { nonce: '1', asset: 'USDC', amount: '600', destination: '0xann', status: 'done', askedAt: ago(4), ...fees };
    w.answers.set('next-withdrawals:0xann', ok([left]));
    const from = days === null ? 0 : Date.parse(ago(days));
    w.answers.set('passage', ok({ network: 'Base Sepolia', chainId: 84532, from, coins: null, rows: [], costs: [] }));
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    // the first month was kept while the list still told all of it
    w.answers.set('months', ok({ opening: { at: ago(6.9), value: '0', made: '0', prices: [] }, months: [] }));
    const [then, { moneyWith }] = [await import('./then'), await import('./rooms')];
    const worth = then.worth('1W', 'everything').read();
    expect('value' in worth && worth.value.map((one) => one.v)).toEqual(line);
    expect(then.change('1W', 'everything').read()).toEqual({ is: 'unknown', why });
    const now = moneyWith().statements.read();
    if (!('value' in now)) throw new Error(now.is);
    const first = now.value.at(-1)!;
    expect([first.start, first.note, now.value.some((one) => one.corrected)]).toEqual(['400', why, false]);
  });
  // Catches: "Your first month begins when money comes in" for somebody who has money, for as long as one of their networks is silent.
  it('says why a first month can’t be told, instead of that no money ever came', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('wallet', no);
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const at = new Date(Date.now() - 6.9 * 86_400_000).toISOString();
    w.answers.set('months', ok({ opening: { at, value: '250', made: '0', prices: [] }, months: [] }));
    const { moneyWith } = await import('./rooms');
    expect(moneyWith().statements.read()).toEqual({
      is: 'unknown',
      why: 'Your wallet on Base Sepolia couldn’t be read, so it isn’t counted here.',
    });
  });
  it.each([
    ['holds something', ok({ rows: [{ symbol: 'ETH', token: null, amount: '1' }], unread: [] })],
    ['has a coin that can’t be read', ok({ rows: [], unread: ['USDC'] })],
    ['can’t be read at all', no],
  ])('knows nothing of the past where the silent network %s', async (_what, coins) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('passage', no);
    w.answers.set('wallet', coins);
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const { worth } = await import('./then');
    expect(worth('1W', 'everything').read()).toMatchObject({ is: 'unknown' });
  });
  // Catches: "Trading made, 10 Dec to today +$43,844.45" over days that came to +$44,759.18, because the days began only where the line of worth does.
  it('has a day for everything that was booked, so the days come to the sum over them', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const paid = (days: number, amount: string) => ({
      paymentId: `paid-${days}`,
      symbol: 'ETH-PERP',
      side: 'long',
      size: '1',
      markPrice: null,
      rate: '0.0001',
      amount,
      asset: 'USDC',
      periodAt: new Date(Date.now() - days * 86_400_000).toISOString(),
    });
    w.answers.set('next-funding-all:0xann', ok([paid(1, '-3.25'), paid(12, '-2.5')]));
    const came = {
      arrivalId: '1:0x1',
      kind: 'deposit',
      asset: 'USDC',
      amount: '1000',
      arrivedAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    };
    w.answers.set('next-arrivals:0xann', ok([came]));
    const { moneyWith } = await import('./rooms');
    const money = moneyWith(),
      [days, weeks, all] = [money.days!('ALL').read(), money.days!('ALL', 'week').read(), money.activity({}).read()];
    if (!('value' in days) || !('value' in weeks) || !('value' in all)) throw new Error('nothing is known');
    expect(all.value.sums?.earned).toBe('-5.75');
    expect([days.value.at(-1)!.soFar, weeks.value.at(-1)!.soFar]).toEqual(['-5.75', '-5.75']);
    // and it begins there: the deposit of 40 days ago booked nothing, and would stand over weeks of empty days
    expect(days.value[0]).toMatchObject({ booked: '-2.5' });
    // a range that begins after it still begins there
    const week = money.days!('1W').read();
    expect('value' in week && week.value.at(-1)!.soFar).toBe('-3.25');
  });
  // Catches: a calendar of what each day made going blank because the list of deposits didn't answer, which no day's result needs.
  it('still says what each day made while only the deposits are silent', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('next-arrivals:0xann', no);
    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    expect(money.days!('1M').read()).toMatchObject({ is: 'known' });
    expect(money.years!.read().is).toBe('unknown');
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
  // Catches: the whole line of what everything was worth gone because one place keeps no past, and that place's money of now printed as
  // the money of then on a statement.
  it('counts Spending as it is now and says so, and leaves it out of a statement', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const heldAt = { label: 'Partner', asOf: new Date().toISOString() };
    w.answers.set('next-money-spaces:ann', ok([{ assetId: 'USDC', balance: '300', heldAt }]));
    w.answers.set('next-money-partner-holds:ann', ok({ held: false }));
    w.answers.set('next-money-own-moves:ann', ok([]));
    w.answers.set('next-money-pay-yourself:ann', ok({ payIn: { unset: 'not_set' }, partnerFee: null, credits: [] }));
    const [then, { moneyWith }] = [await import('./then'), await import('./rooms')];
    const [change, worth] = [then.change('1W', 'everything').read(), then.worth('1W', 'everything').read()];
    expect(change).toMatchObject({
      is: 'known',
      value: {
        from: '300',
        to: '1320.5',
        deposits: '1000',
        trading: '20.5',
        note: expect.stringContaining('Spending counts here as it is now'),
      },
    });
    expect('value' in worth && worth.value.map((one) => one.v)).toEqual([300, 1300, 1320.5]);
    expect(then.change('1W', 'trading').read()).toMatchObject({ value: { to: '1020.5' } });
    const { statements } = moneyWith();
    const now = statements.read();
    if (!('value' in now)) throw new Error(now.is);
    expect(now.value[0]).toMatchObject({ end: '1020.5', note: expect.stringContaining('Spending isn’t in here') });
    // Catches: the statement omits why a transfer to Spending appears as money out (#17645).
    expect(now.value[0]!.note).toContain('what you move there counts as gone out');
    expect('value' in change && change.value.note).not.toContain('counts as gone out');
    expect(now.value.at(-1)!.start).toBe('0');
  });
  // Catches: a statement of money that isn't real handed to somebody who can't know it, and one of real money that says it isn't.
  it('says in a file that the money isn’t real, exactly where it isn’t', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    const listed = money.statements.read();
    if (!('value' in listed)) throw new Error(listed.is);
    const month = listed.value[0]!.id;
    const texts = async () => {
      const files = await Promise.all([money.file({ activity: {} }), money.file({ statement: month })]);
      return files.map((one) => ('text' in one ? one.text : one.refused));
    };
    const its = 'It isn’t real money.';
    for (const text of await texts()) {
      expect(text).toContain('USD');
      expect(text).not.toContain(its);
    }
    const venue = { id: 'practice', displayName: 'Practice', practice: true };
    w.venueSays.set({ value: { venue, chainId: 84532, deposit: null }, at: 1 });
    for (const text of await texts()) {
      expect(text.trimEnd().split('\r\n').at(-1)).toContain(its);
      expect(text).not.toContain('Practice');
    }
    w.venueSays.set({ missing: 'unread', why: 'No answer.' });
    expect(await texts()).toEqual(['money.unread', 'money.unread']);
  });
  it('shows the lines it has and names what is missing, but books no day from half a list', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('next-fills-all:0xann', no);
    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    const why = 'Your trades at the exchange couldn’t be read';
    expect(money.activity().read()).toMatchObject({
      is: 'known',
      value: { lines: [{ amount: '1000' }], sums: null, coming: [why], gaps: [] },
    });
    for (const one of [money.days!('1M'), money.years!, money.results('1M'), money.statements])
      expect(one.read()).toEqual({ is: 'unknown', why: `${why}.` });
  });
  // Catches: a failed list of withdrawals or of what was sent told as "nothing left trading", so that profit already taken out was offered again (#19651).
  it('knows what left trading only once the exchange’s lists of it are read', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const [{ leftRead }, { moneyWith }] = [await import('./lists'), await import('./rooms')];
    expect(leftRead.read()).toBe(true);
    const nothing = { data: null, failure: null, at: 0 };
    for (const list of ['next-withdrawals:0xann', 'next-departures:0xann']) {
      const reading = w.readings.get(list)!;
      reading.set(no);
      expect([moneyWith().moves.read().is, leftRead.read()]).toEqual(['known', false]);
      reading.set(nothing);
      expect(leftRead.read()).toBe(false);
      reading.set(ok([]));
      expect(leftRead.read()).toBe(true);
    }
  });
  // Catches: eight lists silent at once, and the headline of the week went from $1,207.25 to $1,210.25, the fees of those that were left, over days
  // that came to $1,207.26 (a walk on the beta, 25 Dec 2026).
  it('keeps the last whole sum when a list goes silent that had answered, and adds nothing up while one has never answered', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const paid = (days: number, amount: string) => ({
      paymentId: `paid-${days}`,
      symbol: 'ETH-PERP',
      side: 'long',
      size: '1',
      markPrice: null,
      rate: '0.0001',
      amount,
      asset: 'USDC',
      periodAt: new Date(Date.now() - days * 86_400_000).toISOString(),
    });
    // a third of a cent in each: every day by itself comes to a cent more or less than their sum
    w.answers.set('next-funding-all:0xann', ok([paid(1, '-3.333'), paid(2, '-3.333'), paid(3, '-3.333'), paid(12, '-2.0051')]));
    const { drawn, moneyWith } = await import('./rooms');
    const money = moneyWith(),
      all = money.activity({}),
      stop = [drawn.watch(() => undefined), all.watch(() => undefined)];
    const sum = (of: readonly string[]) => of.reduce((n, one) => n + Math.round(Number(one) * 100), 0) / 100;
    const says = () => {
      const [page, list] = [drawn.read(), all.read()];
      if (!('value' in page) || !('value' in list)) throw new Error('nothing is known');
      return {
        days: sum(page.value.days.map((one) => one.cents)),
        weeks: sum(page.value.weeks.map((one) => one.cents)),
        sum: list.value.sums?.earned,
        coming: list.value.coming,
      };
    };
    const whole = { days: -12, weeks: -12, sum: '-12.0041', coming: undefined };
    expect(says()).toEqual(whole);
    for (const list of ['next-funding-all:0xann', 'next-fills-all:0xann', 'next-departures:0xann']) w.readings.get(list)!.set(no);
    expect(says()).toEqual(whole);
    expect(drawn.read().is).toBe('old');

    // somebody else, whose funding has never answered: nothing of the one before, and no sum of what is left
    account('0xben', 'ben', '5');
    history('0xben');
    w.answers.set('next-funding-all:0xben', no);
    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    expect(all.read()).toMatchObject({ value: { sums: null, coming: ['Your funding at the exchange couldn’t be read'] } });
    expect(drawn.read()).toMatchObject({ is: 'unknown' });
    for (const end of stop) end();
  });
  // What left their wallet and hasn't come in, and what somebody sent there while the exchange knew nothing of it.
  const beside = (owner: string) => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const row = { hash: '0xab', network: 'Base Sepolia', asset: 'USDC', sure: true, failed: false, link: null };
    const rows = [
      { ...row, id: 'went', at: Date.parse(ago(1)), amount: '9', way: 'out', with: '0xdoor' },
      { ...row, id: 'came', hash: '0xcd', at: Date.parse(ago(3)), amount: '500', way: 'in', with: '0xben' },
    ];
    w.answers.set('passage', ok({ network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows, costs: [] }));
    w.answers.set('wallet', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '491' }], unread: [] }));
    const waits = { status: 'confirming', txHash: '0xab', depositRef: 'd', asset: 'USDC', amount: '9', seenAt: ago(1) };
    w.answers.set(`next-deposits:${owner}`, ok([waits]));
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    const up = { venue: { id: 'v', displayName: 'Hyperliquid', practice: true }, chainId: 84532, deposit };
    w.venueStatus.set({ up, closed: null });
    w.venueSays.set({ value: up, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: owner, chainId: 84532 });
  };
  // Catches: 9 dollars that never came in told as money in trading: "You added +$9" on the line, and a past that nothing explained any more.
  it('counts no money in trading that is still on its way there', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    const { change } = await import('./then');
    expect(change('1W', 'trading').read()).toMatchObject({ value: { deposits: '1000', trading: '20.5', to: '1020.5' } });
    // it left nothing of theirs: with it on its way there everything is as much as before
    expect(change('1W', 'everything').read()).toMatchObject({ value: { deposits: '1500', trading: '20.5', to: '1520.5' } });
  });
  // Catches: $100 on its way to their own wallet missing from the total, and a month that began $100 lower, until the exchange's list told of it.
  it('counts what this browser just withdrew before any list tells of it, and once when it does', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    const [open, key] = [{ to: null, into: null, way: null, door: null, gas: null, code: false, approval: null }, 'if.next.money.0xann.m'];
    const sent = {
      id: 'm',
      kind: 'withdraw',
      owner: '0xann',
      asset: 'USDC',
      coin: 'USDC',
      amount: '100',
      fee: '1',
      signed: '100',
      ...open,
    };
    const now = { takes: 10, network: null, key: 'k', at: Date.now(), is: 'left', confirmedAt: null, sentAt: Date.now(), endedAt: null };
    const text = JSON.stringify({ ...sent, ...now, nonce: '77', count: null, tx: null, why: null, back: false, doubt: false });
    vi.stubGlobal('localStorage', { length: 1, key: () => key, getItem: () => text });
    const [{ change }, money] = [await import('./then'), await import('./index')];
    const month = change('1W', 'everything');
    const reading = (start: string) => [...w.readings].find(([name]) => name.startsWith(start))![1];
    const said = () => {
      const [now, past] = [money.drawnAccount.read(), month.read()];
      if (!('value' in now) || !('value' in past)) throw new Error(`${now.is} ${past.is}`);
      return [now.value.everything, past.value.from, past.value.to];
    };
    const stops = [month, money.drawnAccount].map((one) => one.watch(() => undefined));
    expect(said()).toEqual(['1520.5', '0', '1520.5']);

    // trading is read again, and no list knows of it: the total goes on without the fee, and the month waits
    reading('b:0xann').set(ok([{ asset: 'USDC', free: '920.5', locked: '0', total: '920.5' }]));
    // its other read doesn't have it yet, and with it on its way it would count twice
    expect(said()).toEqual(['1520.5', '0', '1520.5']);
    reading('perps-account-summary:0xann').set(
      ok({ asset: 'USDC', equity: '920.5', free: '920.5', usedMargin: '0', withdrawable: '920.5' }),
    );
    expect(said()).toEqual(['1519.5', '0', '1520.5']);
    // it lies in the wallet, and then its list tells of it for the first time
    reading('next-wallet:').set(ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '590' }], unread: [] }));
    expect(said()).toEqual(['1519.5', '0', '1520.5']);
    const [askedAt, none] = [new Date().toISOString(), { known: true, value: '0' }];
    const row = {
      nonce: '77',
      asset: 'USDC',
      amount: '100',
      destination: '0xann',
      status: 'done',
      askedAt,
      arrivedAt: askedAt,
      txHash: '0xef',
    };
    reading('next-withdrawals:').set(ok([{ ...row, fee: none, networkFee: { known: true, value: '1' } }]));
    expect(said()).toEqual(['1519.5', '0', '1519.5']);
    for (const stop of stops) stop();
    vi.unstubAllGlobals();
  });
  // Catches: "It began with" $5 higher until the wallet was read again, because the list of what left it was read first.
  it('keeps what the month began with whichever of the wallet and its list tells of a payment first', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    const { change } = await import('./then');
    const month = change('1W', 'everything');
    const stop = month.watch(() => undefined);
    const reading = (start: string) => [...w.readings].find(([name]) => name.startsWith(start))![1];
    const ends = () => {
      const now = month.read();
      return 'value' in now ? [now.value.from, now.value.withdrawals, now.value.to] : now;
    };
    const lies = (amount: string) => reading('next-wallet:').set(ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] }));
    const listed = reading('next-passage:').read() as { data: { value: { rows: Record<string, unknown>[] } } };
    const { value } = listed.data;
    const tells = (hash: string) => {
      const row = { ...value.rows[0], id: hash, hash, at: Date.now() - 60_000, amount: '5', way: 'out', with: '0xben' };
      value.rows = [...value.rows, row];
      reading('next-passage:').set(ok({ ...value }));
    };
    expect(ends()).toEqual(['0', '0', '1520.5']);
    tells('0x01');
    expect(ends()).toEqual(['0', '0', '1520.5']);
    lies('486');
    expect(ends()).toEqual(['0', '-5', '1515.5']);
    // and the other way round
    lies('481');
    expect(ends()).toEqual(['0', '-5', '1515.5']);
    tells('0x02');
    expect(ends()).toEqual(['0', '-10', '1510.5']);
    stop();
  });
  // Catches: "Money arrives +$1,023.01, late" on Home and "on its way" in Money for a transfer that arrived hours ago, as soon as a public account was
  // copied (seen on the beta, 25 Dec 2026): the copy never got it, and the wallet still lists it. After "Clear" the same for what went into the copy.
  it('says that a transfer arrived which another account of theirs here received', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    w.answers.set('next-deposits:0xann', ok([]));
    const says = (copy: boolean, paidElsewhere: string[] | null) => ({
      is: 'known',
      value: { account: '2', copy, paidElsewhere },
      at: 1,
    });
    const which = w.store<unknown>({ is: 'loading' });
    (await import('./copied')).asksWhich(which as never);
    const [money, { change }] = [(await import('./rooms')).moneyWith(), await import('./then')];
    const it = () => {
      const now = money.moves.read();
      if (!('value' in now)) throw new Error(now.is);
      return now.value.find((one) => one.id === 'went');
    };
    // nobody knows yet whose it was: neither "late" nor "arrived"
    expect(it()).toMatchObject({ state: 'moving', late: false, unread: true, expected: null });
    which.set(says(true, null));
    expect(it()).toMatchObject({ state: 'moving', late: false, unread: true });

    for (const copy of [true, false]) {
      which.set(says(copy, ['84532:0xAB:0']));
      expect(it()).toMatchObject({
        kind: 'deposit',
        state: 'arrived',
        late: false,
        amount: '9',
        endedAt: expect.any(Number),
        elsewhere: true,
        now: { words: 'It arrived in the account you had then.' },
      });
      expect(it()).not.toHaveProperty('unread');
      const said = money.activity({ what: 'money' }).read();
      expect('value' in said && said.value.lines.find((one) => one.id === 'went')).toMatchObject({
        words: 'USDC moved to trading',
        more: 'To the account you had then',
        state: 'done',
        amount: '9',
      });
    }
    // it is gone from the wallet, and the account that stands here never had it
    expect(change('1W', 'trading').read()).toMatchObject({ value: { deposits: '1000', withdrawals: '0', to: '1020.5' } });
    expect(change('1W', 'everything').read()).toMatchObject({ value: { deposits: '1500', withdrawals: '-9', to: '1511.5' } });

    // one that no account of theirs received is still missing, and is told so
    which.set(says(true, []));
    expect(it()).toMatchObject({ state: 'moving', late: true });
    // unless the list that would have it can't be read
    [...w.readings].find(([name]) => name === 'next-arrivals:0xann')![1].set(no);
    expect(it()).toMatchObject({ state: 'moving', late: false, unread: true });
  });
  // Catches: the same "late" for a move this browser wrote down itself: a deposit that a copy received, told on the account that "Clear" brought back,
  // and a deposit or a withdrawal from before a move named its account, told on a copy.
  it('tells of what this browser sent only what the account that stands here sent or received', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    w.answers.set('next-deposits:0xann', ok([]));
    const old = Date.now() - 86_400_000;
    const usual = { to: null, owner: '0xann', asset: 'USDC', coin: 'USDC', amount: '9', fee: '0', signed: '9', takes: 60, network: null };
    const open = { way: null, door: null, gas: null, at: old, is: 'left', code: false, approval: null, confirmedAt: null, sentAt: old };
    const left = { ...usual, ...open, endedAt: null, nonce: null, count: null, tx: null, why: null, back: false, doubt: false };
    const sent = (id: string, kind: string, of: { account: string | null; tx?: string; nonce?: string }) => ({
      ...left,
      id,
      key: id,
      kind,
      ...of,
    });
    const kept = [
      sent('old deposit', 'deposit', { account: null, tx: '0xab' }),
      sent('old withdrawal', 'withdraw', { account: null, nonce: '7' }),
      sent('own deposit the copy got', 'deposit', { account: '1', tx: '0xa1' }),
      sent('missing in the copy', 'deposit', { account: '2', tx: '0xa2' }),
      sent('missing', 'deposit', { account: '1', tx: '0xa3' }),
    ].map((one) => [`if.next.money.0xann.${one.id}`, JSON.stringify(one)] as const);
    vi.stubGlobal('localStorage', {
      length: kept.length,
      key: (i: number) => kept[i]?.[0] ?? null,
      getItem: (key: string) => kept.find(([name]) => name === key)?.[1] ?? null,
    });
    const { accountHeard } = await import('../../../shared/account-stands');
    const which = w.store<unknown>({ is: 'loading' });
    (await import('./copied')).asksWhich(which as never);
    const { joinSending } = await import('../moves/sending');
    const { rows } = joinSending({ acting: () => null as never, status: () => null, whileAsked: (one) => () => one.read() });
    let asked = 0;
    const stands = (account: string, copy: boolean, paidElsewhere: string[] | null) => {
      asked += 1;
      accountHeard('0xann', { venueId: 'v', account, asOf: new Date(Date.now() + asked * 1_000).toISOString() });
      which.set({ is: 'known', value: { account, copy, paidElsewhere }, at: 1 });
    };
    const told = () => {
      const now = rows.read();
      if (!('value' in now)) throw new Error(now.is);
      return Object.fromEntries(now.value.map(({ move }) => [move.id, move.unread ? 'nobody knows' : move.late ? 'late' : move.state]));
    };
    stands('2', true, null);
    expect(told()).toEqual({ 'old deposit': 'nobody knows', 'missing in the copy': 'nobody knows' });
    stands('2', true, ['84532:0xAB:0']);
    expect(told()).toEqual({ 'missing in the copy': 'late' });

    // cleared: the person's own account is back, with what it sent and received itself
    const done = { nonce: '7', asset: 'USDC', amount: '9', destination: '0xann', status: 'done', askedAt: new Date(old).toISOString() };
    const none = { known: true, value: '0' };
    [...w.readings].find(([name]) => name.startsWith('next-withdrawals:'))![1].set(ok([{ ...done, fee: none, networkFee: none }]));
    [...w.readings]
      .find(([name]) => name === 'next-arrivals:0xann')![1]
      .set(ok([{ arrivalId: '84532:0xab:0', kind: 'deposit', asset: 'USDC', amount: '9', arrivedAt: new Date(old).toISOString() }]));
    stands('1', false, ['84532:0xA1:0']);
    expect(told()).toEqual({ 'old deposit': 'arrived', 'old withdrawal': 'arrived', missing: 'late' });
    vi.unstubAllGlobals();
  });
  // Catches: "+$500 came in" on the account of somebody else, for money that a friend sent to the person's own wallet.
  it('adds nothing they moved themselves to a copied account, and still lists it', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    (await import('./copied')).asksWhich(w.store({ is: 'known', value: { account: '2', copy: true, paidElsewhere: [] }, at: 1 }) as never);
    const [then, { moneyWith }] = [await import('./then'), await import('./rooms')];
    expect(then.change('1W', 'everything').read()).toMatchObject({ value: { deposits: '1000', trading: '20.5', to: '1020.5' } });
    const money = moneyWith();
    const [said, now] = [money.activity({ what: 'money' }).read(), then.began.read()];
    if (!('value' in said) || !('value' in now)) throw new Error(`${said.is} ${now.is}`);
    expect(said.value.sums).toMatchObject({ in: '1000', out: '0', fees: '0', net: '1000', lines: 3 });
    expect(said.value.lines.map(({ amount, aside, effect }) => [amount, aside ?? false, effect])).toEqual([
      ['9', true, '0'],
      ['500', true, '0'],
      ['1000', false, '1000'],
    ]);
  });
  // Catches: a year for the tax that leaves out a fee whose coin has no price, and says nothing.
  it('adds up no day and no year over a fee that it can’t put in dollars', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const bought = {
      fillId: 'x',
      symbol: 'AAA-BBB',
      side: 'buy',
      price: '2',
      amount: '5',
      role: 'taker',
      venueFee: '0.1',
      builderFee: '0',
    };
    const at = new Date(Date.now() - 86_400_000).toISOString();
    w.answers.set('next-fills-all:0xann', ok([{ ...bought, venueClientOrderId: null, feeAsset: 'AAA', realisedPnl: null, filledAt: at }]));
    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    for (const one of [money.days!('1M'), money.years!])
      expect(one.read()).toMatchObject({ is: 'unknown', why: expect.stringContaining('What AAA was worth on') });
    expect(money.activity().read()).toMatchObject({ value: { gaps: [expect.stringContaining('isn’t known')] } });
    expect(await money.file({ year: '2026' })).toMatchObject({ refused: 'money.unread' });
  });
  // Catches: "−$0.16 in fees this week" in the search beside $3.24 on the desk: it was made from the trades alone, without withdrawals and the network.
  it('tells the search every fee that the results of the week count, and none while a list or a price is missing', async () => {
    // 1,000 came in and 20.50 was made; 100 went out, and the coin that was bought and sold again left the 0.06 of its fee
    account('0xann', 'ann', '920.44');
    history('0xann');
    const at = Date.now() - 3_600_000;
    const one = { side: 'buy', price: '2', amount: '5', role: 'taker', builderFee: '0', venueClientOrderId: null, realisedPnl: null };
    const filledAt = new Date(at).toISOString();
    w.answers.set(
      'next-fills-all:0xann',
      ok([
        { ...one, fillId: 'futures', symbol: 'ETH-PERP', venueFee: '0.1', feeAsset: 'USDC', filledAt },
        { ...one, fillId: 'coin', symbol: 'PURR-USDC', venueFee: '0.03', feeAsset: 'PURR', filledAt },
        { ...one, fillId: 'sold', symbol: 'PURR-USDC', side: 'sell', amount: '4.97', venueFee: '0', feeAsset: 'USDC', filledAt },
      ]),
    );
    const left = { nonce: '7', asset: 'USDC', amount: '100', destination: '0xben', status: 'done', askedAt: filledAt };
    w.answers.set('next-withdrawals:0xann', ok([{ ...left, fee: { known: false }, networkFee: { known: true, value: '3' } }]));
    const paidIn = (asset: string) =>
      ok({
        network: 'Test',
        chainId: 84532,
        from: 0,
        coins: null,
        rows: [],
        costs: [{ hash: '0x9', at, network: 'Test', asset, amount: '0.08', failed: false }],
      });
    w.answers.set('passage', paidIn('USDC'));
    const [{ answersFrom, createRest }, { moneyWith }] = [await import('../rest'), await import('./rooms')];
    const none = { read: () => ({ is: 'known', value: [], at: 1 }), watch: () => () => undefined };
    const who = { ...none, read: () => ({ is: 'known', value: { as: 'person' }, at: 1 }) };
    const { paid } = createRest(none as never, () => ({}) as never);
    const { told, uncounted } = answersFrom({ who, positions: none, events: none, paid, reach: 0, now: Date.now } as never);
    expect(moneyWith().results('1W').read()).toMatchObject({ value: { fees: '-3.24' } });
    const asks = 'what did I pay in fees in the last 7 days?';
    expect(told(asks)).toMatchObject({
      title: '−$3.24 in fees in the last 7 days',
      lines: [
        { words: 'Trading', amount: '-0.16' },
        { words: 'Withdrawals', amount: '-3' },
        { words: 'Network', amount: '-0.08' },
        { words: 'Funding' },
      ],
    });
    const wallet = [...w.readings].find(([key]) => key.startsWith('next-passage:'))![1];
    wallet.set(paidIn('AAA'));
    expect([told(asks), uncounted(asks)]).toEqual([null, expect.stringContaining('What AAA was worth on')]);
  });
  it.each([
    ['next-withdrawals:0xann', no, 'unknown'],
    ['next-fills-all:0xann', { data: null, failure: null, at: 0 }, 'loading'],
  ])('knows no fee of the week while %s is missing', async (list, answer, is) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set(list, answer);
    const { weekFees } = await import('./rooms');
    expect(weekFees.read()).toMatchObject({ is });
  });
  // Catches: "we take nothing", told while nobody knows yet what we take.
  it('says nothing about our part of the fees before it is read', async () => {
    const known = (value: string) => ({ known: true, value });
    const row = { symbol: 'ETH-USDC', kind: 'spot', makerFeeBps: known('4'), takerFeeBps: known('7') };
    w.listing.set(ok([row]));
    w.answers.set('next-fee-tier:0xann', ok({ account: null, schedule: { tiers: [] } }));
    w.answers.set('next-builder-fee:0xann', ok('0'));
    const { fees } = (await import('./rooms')).moneyWith();
    const venue = { id: 'v', displayName: 'Hyperliquid' };
    const says = (builder: unknown) => (
      w.venueStatus.set({ up: { venue, chainId: 1, deposit: null, builder }, closed: null }),
      fees.read()
    );
    w.venueStatus.set({ up: null, closed: null });
    expect(fees.read().is).toBe('loading');
    expect(says({ feeBps: 'none' }).is).toBe('unknown');
    // Of a coin we take our part when it is sold, and nothing when it is bought.
    expect(says({ feeBps: '2' })).toMatchObject({
      value: {
        trading: [
          { name: 'Buying a coin', now: { exchange: '0.0007', ours: '0' } },
          { name: 'Selling a coin', now: { exchange: '0.0007', ours: '0.0002' } },
        ],
      },
    });
    expect(says(null)).toMatchObject({ value: { trading: [{ name: 'Coins to own', now: { exchange: '0.0007', ours: '0' } }] } });
  });
  it('sends nothing', async () => {
    const { moneyWith } = await import('./rooms');
    const money = moneyWith();
    const draft = { do: 'move', asset: 'USDC', amount: '1', from: 'wallet', to: 'trading' } as const;
    expect(money.preview(draft).problems).toMatchObject([{ weight: 'stops' }]);
    expect(await money.review(draft)).toMatchObject({ refused: 'money.closed' });
    expect(await money.reply('one', 'go on')).toMatchObject({ refused: 'money.closed' });
  });

  // Catches: `ends` creating fresh `price`/`paid` closures every 2s tick, missing WayKept 100% of the time and re-walking moves.
  it('reuses ends wayBack cache across steady-state balance ticks and updates when 24h prices change', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      account('0xann', 'ann', '1070.5');
      history('0xann');
      const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
      const record = ok({
        pnl: {
          known: true,
          value: [
            { at: at(6.9), value: '0' },
            { at: at(1.01), value: '0' },
            { at: at(0), value: '20.5' },
          ],
        },
        accountValue: { known: false },
      });
      for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
      w.answers.set(
        'next-arrivals:0xann',
        ok([
          { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: at(5) },
          { arrivalId: '1:0x2', kind: 'deposit', asset: 'USDC', amount: '50', arrivedAt: at(0.5) },
        ]),
      );

      const day = await import('./then');
      const change = day.change('1D', 'everything');
      const first = change.read();
      expect(first).toMatchObject({ is: 'known', value: { from: '1000', to: '1070.5', deposits: '50', trading: '20.5' } });

      // Spy on the recent move's legs getter on a subsequent tick: `ends` must hit WayKept and not re-walk moved legs on dollar-only ticks.
      const { listed } = await import('./lists');
      const movedNow = listed.read();
      if (!('value' in movedNow)) throw new Error('expected listed');
      let legReads = 0;
      const recent = movedNow.value.moved.find((one) => one.id === '1:0x2')!;
      const origLegs = recent.legs;
      Object.defineProperty(recent, 'legs', {
        configurable: true,
        enumerable: true,
        get() {
          legReads += 1;
          return origLegs;
        },
      });

      // Advance clock by 2s and update equity/balance within drift tolerance (dollar-only tick, no new moves).
      vi.setSystemTime(Date.now() + 2_000);
      w.readings
        .get('perps-account-summary:0xann')!
        .set(ok({ asset: 'USDC', equity: '1071', free: '1071', usedMargin: '0', withdrawable: '1071' }));
      w.readings.get('b:0xann')!.set(ok([{ asset: 'USDC', free: '1071', locked: '0', total: '1071' }]));

      const second = change.read();
      expect(second).toMatchObject({ is: 'known', value: { from: '1000', to: '1071', deposits: '50', trading: '21' } });
      expect(legReads).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
