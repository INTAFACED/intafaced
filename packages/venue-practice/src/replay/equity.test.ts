import { describe, expect, it, vi } from 'vitest';
import { add, formatAmount, sub, ZERO } from '@intafaced/ledger-client/money';
import type {
  RealCoin,
  RealCoins,
  RealFill,
  RealFunding,
  RealList,
  RealMarginMove,
  RealMoney,
  RealPosition,
  RealRecord,
} from '@intafaced/address-reader';
import { a } from '../practice.testkit.js';
import { rebuildMarginAtT0 } from './equity.js';
import { buildScenarioFromAddress, type ReplayAddressReads } from './from-address.js';
import { buildPublicScenario, runTwinFutures } from './run.js';
import { BTC_ETH_COINS, buildRecordedScenarios } from './scenarios.js';
import { MINUTE_MS } from './types.js';

const PUBLIC = '0x1234567890abcdef1234567890abcdef12345678';

function btcSelloffCandles() {
  const [selloff] = buildRecordedScenarios();
  if (!selloff) throw new Error('expected starter scenario');
  const lead = selloff.leadCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
  const ten = selloff.revealedCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
  return {
    startMs: selloff.startMs,
    rows: [...lead, ...ten].map((c) => ({
      openMs: c.openMs,
      open: formatAmount(c.openPrice),
      high: formatAmount(c.highPrice),
      low: formatAmount(c.lowPrice),
      close: formatAmount(c.closePrice),
      volume: formatAmount(c.baseVolume),
    })),
  };
}

function makeHistory(
  rows: readonly { openMs: number; open: string; high: string; low: string; close: string; volume: string }[],
  nowMs: number,
) {
  return {
    candles: vi.fn(async () => rows),
    candlesSoFar: vi.fn(async () => ({ rows, wholeToMs: nowMs })),
    wideBook: vi.fn(async () => {
      throw new Error('unused');
    }),
    fundingHistory: vi.fn(async () => []),
  };
}

function makeReads(args: {
  readonly money: RealMoney;
  readonly lists: readonly RealList[];
  readonly spot: readonly RealCoin[];
  readonly record: RealRecord;
  readonly fills: readonly RealFill[];
  readonly funding?: readonly RealFunding[] | null;
  readonly marginMoves?: readonly RealMarginMove[] | null;
  readonly coins?: RealCoins;
  readonly states?: ReplayAddressReads['states'];
  readonly spotRead?: ReplayAddressReads['spot'];
}): ReplayAddressReads {
  const { money, lists, spot, record, fills, funding = [], marginMoves = [], coins, states, spotRead } = args;
  return {
    account: vi.fn(async () => {
      throw new Error('positions() path should be used');
    }),
    money: vi.fn(async () => money),
    spot: spotRead ?? vi.fn(async () => spot),
    positions: vi.fn(async () => lists),
    states: states ?? vi.fn(async (_addr, dexes) => lists.filter((l) => dexes.includes(l.list))),
    fillsByTime: vi.fn(async (_addr, { fromMs }) => ({
      fromMs,
      lines: fills.filter((f) => f.atMs >= fromMs),
      truncated: false,
    })),
    fills: vi.fn(async () => ({ fromMs: null, lines: fills })),
    funding: vi.fn(async () => funding),
    marginMoves: vi.fn(async () => marginMoves),
    record: vi.fn(async () => record),
    role: vi.fn(async () => ({ is: 'account' as const })),
    volume: vi.fn(async () => new Map()),
    ...(coins ? { coins: vi.fn(async () => coins) } : {}),
  };
}

describe('exact margin-backing equity reconstruction at T0', () => {
  // Catches: portfolio accountValueHistory inflating starting trading equity with vaults, hiding real liquidations and mispricing margin.
  it('excludes vaults from starting trading equity and preserves accurate liquidation behavior', async () => {
    const { startMs } = btcSelloffCandles();
    const nowMs = startMs + 4 * 60 * MINUTE_MS;

    // Account holds $7,500 in a vault (so portfolio history shows ~$11,800) while actual trading equity at T0 is $4,300.
    // Open 3.2 BTC long at $49,200 (40x cross -> $3,936 initial margin <= $4,300). Market drops from $49,200 to $48,000:
    // at true $4,300 equity the -$3,840 move liquidates (equity $460 < $1,920 maint), whereas vault-inflated $11,754 would falsely survive!
    // Position closes at $48,200 (realised -$3,200, fee $69.41) -> current trading USDC at now = 4300 - 3200 - 69.41 = $1,030.59.
    const crashRows = [
      ...Array.from({ length: 60 }, (_, i) => ({
        openMs: startMs - (60 - i) * MINUTE_MS,
        open: '49200',
        high: '49210',
        low: '49190',
        close: '49200',
        volume: '20',
      })),
      ...Array.from({ length: 10 }, (_, i) => {
        const o = 49_200 - i * 120;
        const c = 49_200 - (i + 1) * 120;
        return {
          openMs: startMs + i * MINUTE_MS,
          open: String(o),
          high: String(o + 5),
          low: String(c - 5),
          close: String(c),
          volume: '20',
        };
      }),
    ];
    const openBtcNow: RealPosition = {
      coin: 'BTC',
      size: a('3.2'),
      value: a('154240'),
      profit: a('-3200'),
      margin: a('3856'),
      isolated: false,
      leverage: 40,
    };
    const fills: RealFill[] = [
      {
        id: 'v-open',
        orderId: 'vo1',
        coin: 'BTC',
        side: 'buy',
        price: a('49200'),
        size: a('3.2'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('70.85'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs - 5 * MINUTE_MS,
      },
    ];
    const vaultInflatedRecord: RealRecord = {
      now: { worth: a('11825.77'), futures: a('-3200') },
      points: [
        { atMs: startMs - MINUTE_MS, worth: a('11754.97'), made: ZERO },
        { atMs: startMs + 10 * MINUTE_MS, worth: a('11825.77'), made: a('-3200') },
      ],
      futures: [
        { atMs: startMs - MINUTE_MS, made: ZERO },
        { atMs: startMs + 10 * MINUTE_MS, made: a('-3200') },
      ],
    };

    // Both `by list` and `together` modes exclude the $7,500 vault completely and start at exact $4,300.00
    // (now trading equity = 4300 - 3200 = $1,100; bookedNow = 1100 - (-3200) = $4,300; unrealisedAtT0 = 0 => equityAtT0 = $4,300).
    for (const mode of ['by list', 'together'] as const) {
      const built = await buildScenarioFromAddress({
        rawAddress: PUBLIC,
        shown: false,
        id: `vault-${mode}`,
        nowMs,
        listedCoins: BTC_ETH_COINS,
        reads: makeReads({
          money: mode,
          lists: [{ list: '', token: 0, worth: mode === 'by list' ? a('1100') : ZERO, positions: [openBtcNow], atMs: nowMs }],
          spot: mode === 'together' ? [{ token: 0, name: 'USDC', total: a('1100') }] : [],
          record: vaultInflatedRecord,
          fills,
        }),
        history: makeHistory(crashRows, nowMs),
      });
      expect(built.ok).toBe(true);
      if (!built.ok) continue;
      const pub = buildPublicScenario(built.scenario);
      expect(pub.startEquity).toBe(a('4300'));
      expect(pub.gaps.join(' ')).toContain('Vaults, staking');

      // At true $4,300 equity, the $1,200/BTC crash liquidates in Do nothing (whereas vault-inflated $11,754 would have survived).
      const run = await runTwinFutures(built.scenario, { kind: 'close_all' }, null);
      expect(run.baseline.startEquity).toBe(a('4300'));
      expect(run.baseline.events.some((e) => e.what === 'liquidation')).toBe(true);
      expect(run.receipt.reduce((s, r) => add(s, r.cents), ZERO)).toBe(run.differenceCents);
    }

    // Conversely, if $3,000 was deposited INTO a vault AFTER T0, that $3,000 DID back trades at T0 and is restored + disclosed.
    const movedToVault = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'vault-deposit-after',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads({
        money: 'together',
        lists: [{ list: '', token: 0, worth: ZERO, positions: [openBtcNow], atMs: nowMs }],
        spot: [{ token: 0, name: 'USDC', total: a('1100') }],
        record: vaultInflatedRecord,
        fills,
        marginMoves: [
          { id: 'vd-1', atMs: startMs + 60 * MINUTE_MS, kind: 'vaultDeposit', perpDelta: a('-3000'), unifiedDelta: a('-3000') },
        ],
      }),
      history: makeHistory(crashRows, nowMs),
    });
    expect(movedToVault.ok).toBe(true);
    if (movedToVault.ok) {
      expect(buildPublicScenario(movedToVault.scenario).startEquity).toBe(a('7300'));
      expect(movedToVault.scenario.gaps.join(' ')).toContain('$3,000.00 left this trading balance');
    }
  });

  // Catches: staked HYPE inflating portfolio equity or cStakingTransfer distorting margin reconstruction.
  it('excludes staked HYPE and non-USDC staking transfers from starting trading equity', async () => {
    const { startMs, rows } = btcSelloffCandles();
    const nowMs = startMs + 4 * 60 * MINUTE_MS;

    // Still holding 1.5 BTC long at now ($48,600 mark -> value $72,900, entry $49,260 -> unrealised -$990).
    // Trading equity at now = $4,910 -> bookedNow = 4910 - (-990) = $5,900.
    // Paid -$15.50 hourly funding after T0 -> bookedAtT0 = 5900 - (-15.50) = $5,915.50.
    // At T0 ($49,199 open): unrealised = -$91.50 -> exact equityAtT0 = $5,824.00.
    // Meanwhile 1,000 staked HYPE (~$70,000) inflates portfolio history to ~$75,000 and cStakingTransfer moved 200 HYPE after T0.
    const openBtc: RealPosition = {
      coin: 'BTC',
      size: a('1.5'),
      value: a('72900'),
      profit: a('-990'),
      margin: a('3645'),
      isolated: false,
      leverage: 20,
    };
    const fills: RealFill[] = [
      {
        id: 's-open',
        orderId: 'so1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs - 5 * MINUTE_MS,
      },
    ];
    const stakedRecord: RealRecord = {
      now: { worth: a('74910'), futures: a('-1005.5') },
      points: [
        { atMs: startMs - MINUTE_MS, worth: a('75824'), made: ZERO },
        { atMs: startMs + 10 * MINUTE_MS, worth: a('74910'), made: a('-1005.5') },
      ],
      futures: [
        { atMs: startMs - MINUTE_MS, made: ZERO },
        { atMs: startMs + 10 * MINUTE_MS, made: a('-1005.5') },
      ],
    };

    const built = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'staked-hype',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads({
        money: 'together',
        lists: [{ list: '', token: 0, worth: ZERO, positions: [openBtc], atMs: nowMs }],
        spot: [
          { token: 0, name: 'USDC', total: a('4910') },
          { token: 150, name: 'HYPE', total: a('500') },
        ],
        record: stakedRecord,
        fills,
        funding: [{ coin: 'BTC', size: a('1.5'), rate: a('0.0002'), amount: a('-15.5'), atMs: startMs + 45 * MINUTE_MS }],
        marginMoves: [{ id: 'stk-1', atMs: startMs + 90 * MINUTE_MS, kind: 'cStakingTransfer', perpDelta: ZERO, unifiedDelta: ZERO }],
      }),
      history: makeHistory(rows, nowMs),
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(buildPublicScenario(built.scenario).startEquity).toBe(a('5824'));
    expect(built.scenario.gaps.join(' ')).not.toContain('left this trading balance');
    expect(built.scenario.gaps.join(' ')).not.toContain('entered this trading balance');
  });

  // Catches: withdrawals (with fee) omitted when rebuilding T0 equity, or withdrawals listed right after T0 creating ambiguous starting equity.
  it('restores withdrawals with fees when clear, discloses them, and skips windows beside an ambiguous withdrawal', async () => {
    const { startMs, rows } = btcSelloffCandles();
    const nowMs = startMs + 5 * 60 * MINUTE_MS;

    const fills: RealFill[] = [
      {
        id: 'w-open',
        orderId: 'wo1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs - 5 * MINUTE_MS,
      },
      {
        id: 'w-close',
        orderId: 'wo2',
        coin: 'BTC',
        side: 'sell',
        price: a('48720'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-810'),
        taker: true,
        fee: a('32.88'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs + 8 * MINUTE_MS,
      },
    ];
    const record: RealRecord = {
      now: { worth: a('4247.62'), futures: a('-842.88') },
      points: [
        { atMs: startMs - MINUTE_MS, worth: a('10000'), made: ZERO },
        { atMs: startMs + 10 * MINUTE_MS, worth: a('9157.12'), made: a('-842.88') },
      ],
      futures: [
        { atMs: startMs - MINUTE_MS, made: ZERO },
        { atMs: startMs + 10 * MINUTE_MS, made: a('-842.88') },
      ],
    };

    // 1. Clear withdrawal ($5,000 + $1 fee = $5,001) signed & listed 2h after T0:
    // now = $4,247.62; fills = -$842.88; withdraw = -$5,001; unrealisedAtT0 = -$91.50
    // => bookedAtT0 = 4247.62 + 842.88 + 5001 = $10,091.50 => exact equityAtT0 = $10,000.00!
    const withdrawn = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'withdrawal-in-between',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads({
        money: 'by list',
        lists: [{ list: '', token: 0, worth: a('4247.62'), positions: [], atMs: nowMs }],
        spot: [],
        record,
        fills,
        marginMoves: [
          {
            id: 'wd-1',
            atMs: startMs + 120 * MINUTE_MS,
            leftAtMs: startMs + 114 * MINUTE_MS,
            kind: 'withdraw',
            perpDelta: a('-5001'),
            unifiedDelta: a('-5001'),
          },
        ],
      }),
      history: makeHistory(rows, nowMs),
    });
    expect(withdrawn.ok).toBe(true);
    if (!withdrawn.ok) return;
    expect(buildPublicScenario(withdrawn.scenario).startEquity).toBe(a('10000'));
    expect(withdrawn.scenario.subtitle).toContain('Before $5,001.00 left');
    expect(withdrawn.scenario.gaps.join(' ')).toContain('$5,001.00 left this trading balance');

    // 2. Withdrawal listed 6 minutes after T0 (within Hyperliquid's withdrawal listing delay): window MUST be skipped and another verified moment picked.
    const secondStartMs = startMs + 120 * MINUTE_MS;
    const twoWindowNow = secondStartMs + 30 * MINUTE_MS;
    const flatOrigin = startMs - 60 * MINUTE_MS;
    const twoWindowBars = new Map<number, { openMs: number; open: string; high: string; low: string; close: string; volume: string }>();
    for (let t = flatOrigin; t < twoWindowNow; t += MINUTE_MS) {
      twoWindowBars.set(t, { openMs: t, open: '49200', high: '49205', low: '49195', close: '49200', volume: '10' });
    }
    // Larger drop at startMs (-$1,500 on 1.5 BTC) right beside the ambiguous withdrawal, plus smaller verified drop at secondStartMs (-$750).
    for (let step = 0; step < 10; step += 1) {
      const t1 = startMs + step * MINUTE_MS;
      twoWindowBars.set(t1, {
        openMs: t1,
        open: String(49_200 - step * 100),
        high: String(49_205 - step * 100),
        low: String(49_100 - step * 100),
        close: String(49_100 - step * 100),
        volume: '10',
      });
      const t2 = secondStartMs + step * MINUTE_MS;
      twoWindowBars.set(t2, {
        openMs: t2,
        open: String(49_200 - step * 50),
        high: String(49_205 - step * 50),
        low: String(49_150 - step * 50),
        close: String(49_150 - step * 50),
        volume: '10',
      });
    }
    const twoWindowRows = [...twoWindowBars.values()].sort((x, y) => x.openMs - y.openMs);
    const twoWindowFills: RealFill[] = [
      { ...fills[0]!, id: 'w2-open-1', atMs: startMs - 5 * MINUTE_MS },
      { ...fills[1]!, id: 'w2-close-1', price: a('48200'), made: a('-1590'), atMs: startMs + 12 * MINUTE_MS },
      { ...fills[0]!, id: 'w2-open-2', price: a('49200'), atMs: secondStartMs - 5 * MINUTE_MS },
      { ...fills[1]!, id: 'w2-close-2', price: a('48700'), made: a('-750'), fee: a('32.88'), atMs: secondStartMs + 12 * MINUTE_MS },
    ];
    const fallbackAfterAmbiguous = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'withdrawal-ambiguous-fallback',
      nowMs: twoWindowNow,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads({
        money: 'by list',
        lists: [{ list: '', token: 0, worth: a('9217.12'), positions: [], atMs: twoWindowNow }],
        spot: [],
        record: {
          now: { worth: a('9217.12'), futures: a('-2340') },
          points: [
            { atMs: startMs - MINUTE_MS, worth: a('16000'), made: ZERO },
            { atMs: secondStartMs - MINUTE_MS, worth: a('10000'), made: a('-1590') },
          ],
          futures: [
            { atMs: startMs - MINUTE_MS, made: ZERO },
            { atMs: startMs + 15 * MINUTE_MS, made: a('-1590') },
            { atMs: secondStartMs - MINUTE_MS, made: a('-1590') },
            { atMs: secondStartMs + 15 * MINUTE_MS, made: a('-2340') },
          ],
        },
        fills: twoWindowFills,
        marginMoves: [
          {
            id: 'wd-ambig',
            atMs: startMs + 6 * MINUTE_MS,
            leftAtMs: startMs - 1 * MINUTE_MS,
            kind: 'withdraw',
            perpDelta: a('-5001'),
            unifiedDelta: a('-5001'),
          },
        ],
      }),
      history: makeHistory(twoWindowRows, twoWindowNow),
    });
    expect(fallbackAfterAmbiguous.ok).toBe(true);
    if (fallbackAfterAmbiguous.ok) {
      expect(fallbackAfterAmbiguous.scenario.startMs).toBe(secondStartMs);
      expect(buildPublicScenario(fallbackAfterAmbiguous.scenario).startEquity).toBe(a('10000'));
      expect(fallbackAfterAmbiguous.scenario.gaps.join(' ')).toContain('withdrawal');
    }
  });

  // Catches: rebuilding equity drifting from a plain account's exact figure when there are no vaults, staking, or transfers.
  it('keeps a plain account’s exact starting equity unchanged to the cent', async () => {
    const { startMs, rows } = btcSelloffCandles();
    const nowMs = startMs + 3 * 60 * MINUTE_MS;

    // Plain `by list` account: started at exact $25,000.00 equity at T0 (open 1.5 BTC @ $49,260, T0 mark $49,199 -> unrealised -$91.50, booked $25,091.50).
    // Closed 1.5 BTC @ $48,720 (-$810, fee $32.88) and paid -$12.12 funding at T0 + 45m (before flat) => now perp equity = 25091.50 - 842.88 - 12.12 = $24,236.50.
    const fills: RealFill[] = [
      {
        id: 'p-open',
        orderId: 'po1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs - 5 * MINUTE_MS,
      },
      {
        id: 'p-close',
        orderId: 'po2',
        coin: 'BTC',
        side: 'sell',
        price: a('48720'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-810'),
        taker: true,
        fee: a('32.88'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs + 8 * MINUTE_MS,
      },
    ];
    const plainRecord: RealRecord = {
      now: { worth: a('24236.5'), futures: a('-855') },
      points: [
        { atMs: startMs - MINUTE_MS, worth: a('25000'), made: ZERO },
        { atMs: startMs + 60 * MINUTE_MS, worth: a('24236.5'), made: a('-855') },
      ],
      futures: [
        { atMs: startMs - MINUTE_MS, made: ZERO },
        { atMs: startMs + 60 * MINUTE_MS, made: a('-855') },
      ],
    };

    const built = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'plain-account',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads({
        money: 'by list',
        lists: [{ list: '', token: 0, worth: a('24236.5'), positions: [], atMs: nowMs }],
        spot: [],
        record: plainRecord,
        fills,
        funding: [
          // Funding AT exact startMs already settled before T0 and must NOT be double-subtracted!
          { coin: 'BTC', size: a('1.5'), rate: a('0.0001'), amount: a('-7.38'), atMs: startMs },
          { coin: 'BTC', size: a('1.5'), rate: a('0.0001'), amount: a('-12.12'), atMs: startMs + 45 * MINUTE_MS },
        ],
      }),
      history: makeHistory(rows, nowMs),
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const pub = buildPublicScenario(built.scenario);
    expect(pub.startEquity).toBe(a('25000'));
    const run = await runTwinFutures(built.scenario, { kind: 'close_all' }, null);
    expect(run.baseline.startEquity).toBe(a('25000'));
    expect(run.receipt.reduce((s, r) => add(s, r.cents), ZERO)).toBe(run.differenceCents);
  });

  // Catches: portfolioMargin (`with loans`), spot fills on unified accounts, tick skew between HTTP reads, or unknown ledger events guessing silently.
  it('refuses portfolioMargin, confirms steady unified reads, unwinds USDC spot fills, and refuses unknown moves/funding', async () => {
    const { startMs, rows } = btcSelloffCandles();
    const nowMs = startMs + 2 * 60 * MINUTE_MS;
    const baseRecord: RealRecord = {
      now: { worth: a('100000'), futures: a('-842.88') },
      points: [{ atMs: startMs - MINUTE_MS, worth: a('100842.88'), made: ZERO }],
      futures: [
        { atMs: startMs - MINUTE_MS, made: ZERO },
        { atMs: startMs + 10 * MINUTE_MS, made: a('-842.88') },
      ],
    };

    // 1. Portfolio margin (`with loans`) is refused honestly rather than guessing collateral haircuts or borrow interest.
    const pm = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'portfolio-margin',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads({
        money: 'with loans',
        lists: [{ list: '', token: 0, worth: a('50000'), positions: [], atMs: nowMs }],
        spot: [{ token: 0, name: 'USDC', total: a('50000') }],
        record: baseRecord,
        fills: [],
      }),
      history: makeHistory(rows, nowMs),
    });
    expect(pm.ok).toBe(false);
    if (!pm.ok) expect(pm.words).toContain('portfolio margin');

    // 2. Unified account (`together`) unwinds USDC-quoted spot buys/sells cleanly and retries a tick-skewed HTTP snapshot until steady.
    const openBtc: RealPosition = {
      coin: 'BTC',
      size: a('1.5'),
      value: a('72900'),
      profit: a('-990'),
      margin: a('3645'),
      isolated: false,
      leverage: 20,
    };
    const spotFills: RealFill[] = [
      {
        id: 'u-open',
        orderId: 'uo1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs - 5 * MINUTE_MS,
      },
      // Bought 10 HYPE at $25 on spot pair @107 (spent $250 USDC, fee paid in HYPE so 0 USDC fee) after T0!
      {
        id: 'u-spot-buy',
        orderId: 'uo2',
        coin: '@107',
        side: 'buy',
        price: a('25'),
        size: a('10'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('0.005'),
        feeCoin: 'HYPE',
        liquidates: false,
        atMs: startMs + 30 * MINUTE_MS,
      },
    ];
    // At now: spot USDC = $9,750, openProfit = -$990 -> bookedNow = $10,740.
    // Reversing the -$250 spot buy -> bookedAtT0 = $10,990; unrealisedAtT0 = -$91.50 -> exact equityAtT0 = $10,898.50.
    let spotCall = 0;
    const skewedSpot = vi.fn(async (): Promise<readonly RealCoin[]> => {
      spotCall += 1;
      // First reading drifted by $100 because price moved between clearinghouseState and spotClearinghouseState; 2nd & 3rd agree!
      return [{ token: 0, name: 'USDC', total: spotCall === 1 ? a('9850') : a('9750') }];
    });
    const unifiedRes = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'unified-spot-and-steady',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads({
        money: 'together',
        lists: [{ list: '', token: 0, worth: ZERO, positions: [openBtc], atMs: nowMs }],
        spot: [{ token: 0, name: 'USDC', total: a('9750') }],
        spotRead: skewedSpot,
        record: baseRecord,
        fills: spotFills,
        coins: { prices: new Map([[0, a('1')]]), pairs: new Map([['@107', { token: 150, paidIn: 0 }]]), named: new Map([['USDC', 0]]) },
      }),
      history: makeHistory(rows, nowMs),
    });
    expect(unifiedRes.ok).toBe(true);
    expect(spotCall).toBe(3);
    if (unifiedRes.ok) {
      expect(buildPublicScenario(unifiedRes.scenario).startEquity).toBe(a('10898.5'));
    }

    // 3. Direct pure-unit checks: unknown ledger update, daily-aggregated funding straddling T0, and separate `by list` dexes refuse cleanly.
    const common = {
      money: 'by list' as const,
      lists: [
        { list: '', token: 0, worth: a('10000'), positions: [], atMs: nowMs },
        { list: 'xyz', token: 0, worth: a('5000'), positions: [], atMs: nowMs },
      ],
      spot: [],
      snapAtMs: nowMs,
      startMs,
      heldCoins: ['BTC'],
      unrealisedAtT0: ZERO,
      rawFills: [],
      funding: [],
      moves: [],
      spotPairs: null,
      isPerpCoin: () => true,
    };
    const unknownMove = rebuildMarginAtT0({
      ...common,
      moves: [{ id: 'u1', atMs: startMs + MINUTE_MS, kind: 'liquidation', perpDelta: null, unifiedDelta: null }],
    });
    expect(unknownMove.ok).toBe(false);
    if (!unknownMove.ok) expect(unknownMove.reason).toContain('liquidation');

    const dayStart = Math.floor(startMs / (24 * 3_600_000)) * 24 * 3_600_000;
    const groupedFunding = rebuildMarginAtT0({
      ...common,
      funding: [{ coin: 'BTC', size: a('1'), rate: a('0.0001'), amount: a('-5'), atMs: dayStart, samples: 24 }],
    });
    expect(groupedFunding.ok).toBe(false);
    if (!groupedFunding.ok) expect(groupedFunding.reason).toContain('full-day total');

    const splitDex = rebuildMarginAtT0({ ...common, heldCoins: ['BTC', 'xyz:TSLA'] });
    expect(splitDex.ok).toBe(false);
    if (!splitDex.ok) expect(splitDex.reason).toContain('separate perp margin pools');

    // Pure `accountClassTransfer` moves cash into perp on `by list`, and nets to 0 on `together`.
    const actByList = rebuildMarginAtT0({
      ...common,
      moves: [{ id: 'a1', atMs: startMs + MINUTE_MS, kind: 'accountClassTransfer', perpDelta: a('2000'), unifiedDelta: ZERO }],
    });
    expect(actByList.ok).toBe(true);
    if (actByList.ok) expect(sub(actByList.equityNow, actByList.equityAtT0)).toBe(a('2000'));
  });
});
