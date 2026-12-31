import { afterEach, describe, expect, it } from 'vitest';
import { formatAmount, mul } from '@intafaced/ledger-client/money';
import { ACCOUNT_RATE_TERMS, marketFeeRate, type MaybeKnown } from '@intafaced/venue-contracts';
import type { RealMarket } from '@intafaced/market-reader';
import { feeOn } from './fees.js';
import { feeTermsOf, practiceMarket } from './market.js';
import { a, exit, f, fillsOf, market, money, order, person, positionOf, send, world, type World } from './practice.testkit.js';
import { buildPublicScenario, runTwinFutures } from './replay/run.js';
import { buildRecordedScenarios } from './replay/scenarios.js';
import { listedOf } from './serve.js';

const open: World[] = [];
afterEach(() => open.splice(0).forEach((w) => w.close()));

/** The three kinds of futures market, with the words that Hyperliquid's own list had for each on 27 Dec 2026. */
const listed = (coin: string, words: Pick<RealMarket, 'deployerFeeScale' | 'growthMode'>): RealMarket => ({
  coin,
  dex: coin.includes(':') ? { name: 'xyz', fullName: 'XYZ' } : null,
  szDecimals: 5,
  maxLeverage: 20,
  onlyIsolated: false,
  marginTiers: [{ from: '0', maxLeverage: 20 }],
  ...words,
});
const BTC = listed('BTC', { deployerFeeScale: null, growthMode: null });
const GOLD = listed('xyz:GOLD', { deployerFeeScale: '1.0', growthMode: null });
const TSLA = listed('xyz:TSLA', { deployerFeeScale: '1.0', growthMode: 'enabled' });

const told = (rate: MaybeKnown<bigint> | undefined): string | null => (rate?.known ? formatAmount(rate.value) : null);

describe('what a trade costs on the play exchange', () => {
  // Catches: one rate for every market, which took half of what gold really costs and five times what a stock costs.
  it.each([
    // Before the repair each of the three cost $4.50 to take and $1.50 to wait for.
    { what: 'one of the exchange’s own, such as Bitcoin', row: BTC, takes: '4.5', waits: '1.5', counts: '20000' },
    { what: 'one that others list, such as gold', row: GOLD, takes: '9', waits: '3', counts: '20000' },
    { what: 'one that others list in growth mode, such as a stock', row: TSLA, takes: '0.9', waits: '0.3', counts: '2000' },
  ])('ten thousand dollars of $what cost $takes to take and $waits to wait for', async ({ row, takes, waits, counts }) => {
    const w = world();
    open.push(w);
    const ann = person('ann');
    const symbol = `${row.coin}-PERP`;
    w.venue.list([listedOf(row)]);
    w.live(row.coin, { bid: '399.99', ask: '400', mark: '400' });

    const intent = market('buy', { symbol, amount: '25', price: '420' });
    const { value: shown } = await w.venue.preview(ann.account, intent);
    expect(shown.venueFee).toMatchObject({ known: true, value: { amount: a(takes) } });
    expect([told(shown.rates?.takerFeeBps), told(shown.rates?.makerFeeBps)]).toEqual([takes, waits]);
    expect(await send(w, ann, intent)).toMatchObject({ accepted: true });
    expect(await money(w, ann)).toBe(f(a('10000') - a(takes)));

    expect(await send(w, ann, order('sell', { symbol, amount: '25', price: '400', timeInForce: 'ALO' }))).toMatchObject({ accepted: true });
    w.trade(row.coin, { px: '400.5', sz: '1000', takerSide: 'buy' });
    expect((await fillsOf(w, ann)).map((x) => [x.role, f(x.venueFee)])).toEqual([
      ['taker', takes],
      ['maker', waits],
    ]);
    expect(await money(w, ann)).toBe(f(a('10000') - a(takes) - a(waits)));

    // The list shows the same rate, and what was traded counts toward the tier as it does on the exchange.
    const shownIn = (await w.venue.markets(ann.account)).value.find((m) => m.symbol === symbol);
    expect([told(shownIn?.takerFeeBps), told(shownIn?.makerFeeBps)]).toEqual([takes, waits]);
    const { account } = (await w.venue.feeStatus(ann.account)).value;
    expect(told(account?.volume)).toBe(counts);
  });

  // Catches: the rule worked out from its description alone. Each row is a real trade of one public account on 27 Dec 2026, which paid
  // 1.152 basis points of its own to wait: the price, the size and the fee as the exchange listed them.
  it.each([
    [BTC, '49393', '0.00942', '0.0536'],
    [GOLD, '3640.3', '0.0946', '0.079343'],
    [TSLA, '391.65', '0.03', '0.00027'],
  ])('is what a real account paid', (row, price, size, fee) => {
    const rate = marketFeeRate({ known: true, value: a('1.152') }, practiceMarket(listedOf(row)).feeTerms);
    if (!rate.known) throw new Error('its terms are known');
    expect(f(feeOn(mul(a(price), a(size)), rate.value))).toBe(fee);
    // The planted opposite: the account's own rate alone is right for the exchange's own market only.
    expect(f(feeOn(mul(a(price), a(size)), a('1.152'))) === fee).toBe(row === BTC);
  });

  // Catches: a guessed fee where the exchange's words for a market can't be read.
  it('is never a guess: a market whose terms are not known fills nothing until they are', async () => {
    const strange = listedOf({ ...GOLD, growthMode: 'half' });
    expect(feeTermsOf(strange)).toEqual({ known: false });
    expect(feeTermsOf(listedOf({ ...GOLD, deployerFeeScale: null }))).toEqual({ known: false });
    expect(feeTermsOf(listedOf(BTC))).toEqual({ known: true, value: ACCOUNT_RATE_TERMS });

    const w = world();
    open.push(w);
    const ann = person('ann');
    const buy = () => market('buy', { symbol: 'xyz:GOLD-PERP', amount: '1', price: '4200' });
    const live = () => w.live('xyz:GOLD', { bid: '3999', ask: '4000' });
    w.venue.list([listedOf(GOLD)]);
    live();
    expect(await send(w, ann, buy())).toMatchObject({ accepted: true });

    w.venue.list([strange]);
    live();
    await expect(send(w, ann, buy())).rejects.toThrow('What xyz:GOLD-PERP charges is not known right now.');
    const [row] = (await w.venue.markets(ann.account)).value.filter((m) => m.symbol === 'xyz:GOLD-PERP');
    expect(row).toMatchObject({ status: 'cancel_only', takerFeeBps: { known: false }, feeTerms: { known: false } });

    w.venue.list([listedOf(GOLD)]);
    expect(await send(w, ann, buy())).toMatchObject({ accepted: true });
    expect((await fillsOf(w, ann)).map((x) => f(x.venueFee))).toEqual(['3.6', '3.6']);
  });

  // Catches: a stop that never goes off, because the price that reached it came while the market's terms were not known, nobody judged it when
  // they were known again, and the next price had recovered. Only with both the repair of the first moment after a cut (#19668) and #19499.
  it.each([false, true])('judges a stop the moment the terms are known again (only needed books: %s)', async (onlyNeeded) => {
    const w = world({ onlyNeeded });
    open.push(w);
    const ann = person('ann');
    const symbol = 'xyz:GOLD-PERP';
    const live = (bid: string, ask: string) => w.live('xyz:GOLD', { bid, ask });
    w.venue.list([listedOf(GOLD)]);
    live('3999', '4000');
    expect(await send(w, ann, market('buy', { symbol, amount: '1', price: '4200' }))).toMatchObject({ accepted: true });
    expect(await send(w, ann, exit('stop_loss', 'sell', { symbol, amount: '1', at: '3950' }))).toMatchObject({ accepted: true });

    w.venue.list([listedOf({ ...GOLD, growthMode: 'half' })]);
    live('3940', '3941');
    expect(await fillsOf(w, ann)).toHaveLength(1);
    w.venue.list([listedOf(GOLD)]);
    live('3990', '3991');
    expect((await fillsOf(w, ann)).at(-1)).toMatchObject({ side: 'sell', price: a('3940') });
    expect(await positionOf(w, ann, symbol)).toBeNull();
  });
});

// Catches: a replay that shows and takes the account's own rate for gold or a stock.
it('a replay shows and takes what each market charges', async () => {
  const [, squeeze] = buildRecordedScenarios();
  if (!squeeze) throw new Error('the recorded scenario is gone');
  const { feeTerms } = listedOf(GOLD);
  if (!feeTerms) throw new Error('its terms are known');
  const dear = { ...squeeze, listedCoins: squeeze.listedCoins.map((c) => (c.coin === 'ETH' ? { ...c, feeTerms } : c)) };
  expect(buildPublicScenario(dear).markets.map((m) => [m.symbol, f(m.takerFeeBps ?? 0n), f(m.makerFeeBps ?? 0n)])).toEqual([
    ['BTC-PERP', '4.5', '1.5'],
    ['ETH-PERP', '9', '3'],
  ]);
  const feesOf = async (scenario: typeof squeeze) => {
    const { changed } = await runTwinFutures(scenario, null, {
      kind: 'close',
      symbol: 'ETH-PERP',
      share: a('1'),
      orderType: 'market',
      price: null,
      stopPrice: null,
      targetPrice: null,
    });
    return changed.breakdown.feesTotal;
  };
  expect(await feesOf(dear)).toBe(2n * (await feesOf(squeeze)));
});
