// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { createPoller, setDefaultPoller } from '../../../data/poll';
import { marketDirection, MarketSpark } from '../../../shared/MarketSpark';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import type { VenueUp } from '../../trade';
import { HomeMarkets } from './HomeMarkets';
import { StandingFigure, StandingScope, StandingSpendable, useHomeSpendable, useHomeValuationUnavailable } from './HomeStanding';
import PayYourself from './PayYourself';

const OWNER = '0x1111111111111111111111111111111111111111';
const SUMMARY = {
  payIn: { unset: true },
  partnerFee: null,
  realised: { since: '2026-12-01T00:00:00.000Z', asOf: '2026-12-04T00:00:00.000Z', amount: '10', owner: OWNER },
  moves: [],
  credits: [],
  rule: null,
};
const rest = vi.fn(async () => ({ ok: false, reason: 'unavailable', message: 'TEST' }));
const call = vi.fn(async () => ({ ok: true, data: { tokens: [] } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (partner: unknown, venue: unknown, summaryFailed = false) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={{ api: { rest, call }, userId: 'u1' }}>
        <TestWalletProvider value={{ sign: async () => ({ status: 'rejected' }) }}>
          <TestPolledProvider
            value={() => ({
              data: SUMMARY as never,
              failure: summaryFailed ? ({ ok: false, reason: 'unreachable', status: 503, message: 'unavailable' } as never) : null,
              reload: () => {},
            })}
          >
            <PayYourself
              owner={OWNER}
              status={{ venue: { displayName: 'TEST venue' } } as never}
              partner={partner as never}
              venue={venue as never}
              networks={[{ chainId: 421614, name: 'TEST chain', data: { ok: false }, unlisted: false, asked: true }]}
            />
          </TestPolledProvider>
        </TestWalletProvider>
      </TestSessionProvider>,
    ),
  );

describe('Spendable now with a source that could not be read', () => {
  it('J-bank-31 #1: shows the partner figure, with the unread wallet named beside it as not counted (#14895)', async () => {
    await render(
      { state: 'read', label: 'TEST partner', asOf: '2026-12-04T00:00:00.000Z', rows: [{ asset: 'USDC', amount: '1000' }] },
      { data: { asOf: '2026-12-04T00:00:00.000Z', rows: [] }, failure: null },
    );
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-total"]')?.textContent).toMatch(/^1,000(\.00)? USD$/);
    expect(spendable!.querySelector('[data-testid="spendable-no-total"]')).toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-not-counted"]')?.textContent).toBe(
      'Not counted, because it couldn’t be read: Stablecoins in your wallet.',
    );
    expect(spendable!.querySelector('[data-spendable="wallet"]')?.textContent).toContain('Couldn’t be read right now, so not counted.');
  });

  // Catches: the unnamed partner fallback carrying its own "At", so the part reads "At At your partner account".
  it('names an unread partner "At your partner account" once, never "At At" (#15132)', async () => {
    await render({ state: 'unread' }, { data: { asOf: '2026-12-04T00:00:00.000Z', rows: [] }, failure: null });
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-spendable="partner"] [data-part-name]')?.textContent).toBe('At your partner account');
    expect(spendable!.querySelector('[data-testid="spendable-not-counted"]')?.textContent).toBe(
      'Not counted, because it couldn’t be read: At your partner account, Stablecoins in your wallet.',
    );
  });

  it('shows the kit’s empty state with its reason when no source could be read', async () => {
    await render({ state: 'unread' }, { data: null, failure: { reason: 'unavailable' } });
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-total"]')).toBeNull();
    const empty = spendable!.querySelector('.lit-empty');
    expect(empty, spendable!.innerHTML).not.toBeNull();
    expect(empty!.querySelector('[data-part="title"]')?.textContent).toBe('No total');
    expect(empty!.textContent).toContain('No source below could be read, so there is nothing to add up.');
  });

  // Catches: old payment terms still being offered after a failed summary refresh.
  it('drops a retained Pay yourself summary on failure and restores it on recovery', async () => {
    const partner = { state: 'none' };
    const venue = { data: { asOf: SUMMARY.realised.asOf, rows: [] }, failure: null };
    const read = () => host.querySelector('[data-testid="pay-in-unset"]');
    await render(partner, venue);
    expect(read()).not.toBeNull();
    await render(partner, venue, true);
    expect(read()).toBeNull();
    expect(host.querySelector('[data-testid="pay-yourself-unread"]')).not.toBeNull();
    await render(partner, venue);
    expect(read()).not.toBeNull();
  });

  // Catches: retained venue.data on venue.failure rendering 0 USD + stale timestamp in locked-in-trades.
  it('uses one validated venue snapshot for locked-in-trades across zero, live, failed-with-retained-data, and recovered refreshes', async () => {
    const p = { state: 'read', label: 'TEST partner', asOf: SUMMARY.realised.asOf, rows: [{ asset: 'USDC', amount: '100' }] };
    const lk = () => host.querySelector('[data-testid="locked-in-trades"]')!;
    const sp = () => host.querySelector('[data-testid="spendable-total"]')?.textContent;
    const t1 = '2026-12-04T00:00:00.000Z',
      t2 = '2026-12-04T00:05:00.000Z';
    const row = (w: string, l: string) => ({ asset: 'USDC', free: w, withdrawable: w, locked: l, total: String(+w + +l) });
    const at = () => [
      lk().querySelector('[data-locked-amount]')?.textContent ?? null,
      lk().querySelector('time')?.getAttribute('datetime') ?? null,
      sp(),
    ];
    await render(p, { data: { asOf: t1, rows: [row('50', '0')] }, failure: null });
    expect(at()).toEqual(['0 USD', t1, '150 USD']);
    const live = { asOf: t1, rows: [row('50', '250')] };
    await render(p, { data: live, failure: null });
    expect(at()).toEqual(['250 USD', t1, '150 USD']);
    await render(p, { data: live, failure: { ok: false, reason: 'unavailable', message: '503' } });
    expect(at()).toEqual([null, null, '100 USD']);
    expect(lk().textContent).toContain('Couldn’t be read right now.');
    expect(lk().textContent).not.toContain('0 USD');
    await render(p, { data: { asOf: t2, rows: [row('80', '125')] }, failure: null });
    expect(at()).toEqual(['125 USD', t2, '180 USD']);
  });
});

const PUB: ValuationPrices = {
  published: true,
  test: true,
  source: 'TEST',
  asOf: SUMMARY.realised.asOf,
  prices: [{ asset: 'USDC', usd: '1' }],
};
const UNPUB: ValuationPrices = { published: false, code: 'valuation.prices_unset' };
const V_UP: VenueUp = {
  available: true,
  test: true,
  chainId: 421614,
  venue: { id: 'hl', displayName: 'TEST venue' },
  deposit: null,
} as never;

function Probe({ hidden }: { hidden: boolean }) {
  const s = useHomeSpendable();
  const unavail = useHomeValuationUnavailable();
  return (
    <>
      <b data-p="sp">{s?.total ?? (unavail ? 'view-sources' : 'none')}</b>
      <StandingFigure
        hidden={hidden}
        drawn={{ head: () => 'Total', figure: ({ value }) => <b data-p="tot">${value}</b>, sheet: (l) => l }}
      />
      <div data-p="dr">
        <StandingSpendable hidden={hidden} waiting={<i data-p="wait">w</i>} />
      </div>
    </>
  );
}

describe('Valuation price outages on standing and spendable', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(SUMMARY.realised.asOf));
  });
  afterEach(() => vi.useRealTimers());
  const tid = (id: string) => host.querySelector(`[data-testid="${id}"]`);
  const ok = (data: unknown) => ({ data: data as never, failure: null, reload: () => {} });
  const q = (p: string) => host.querySelector(`[data-p="${p}"]`);
  const polled =
    (data: ValuationPrices | null, failure: unknown = null, venueFail: unknown = null) =>
    (_l: unknown, k: string) => {
      if (k === 'standing:prices') return { data: data as never, failure: failure as never, reload: () => {} };
      if (k.startsWith('assets:venue:'))
        return {
          data: {
            asOf: SUMMARY.realised.asOf,
            rows: [{ asset: 'USDC', total: '4210', withdrawable: '4210', locked: '0' }],
            vaults: { read: false, notOffered: false },
            staking: { read: false, detail: '' },
          } as never,
          failure: venueFail as never,
          reload: () => {},
        };
      if (k.startsWith('assets:withdrawals:')) return ok({ asOf: SUMMARY.realised.asOf, value: [] });
      if (k.startsWith('standing:partner:')) return ok([]);
      if (k.startsWith(`${OWNER}:84532:`)) return ok({ ok: true, asOf: SUMMARY.realised.asOf, rows: [], unread: [] });
      if (k.startsWith(`${OWNER}:`))
        return ok({ ok: true, asOf: SUMMARY.realised.asOf, rows: [{ symbol: 'USDC', amount: '100' }], unread: [] });
      return ok(SUMMARY);
    };
  const draw = (data: ValuationPrices | null, failure: unknown = null, hidden = false, venueFail: unknown = null) =>
    act(async () => {
      root.render(
        <TestSessionProvider value={{ api: { rest, call }, userId: 'u1' }}>
          <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: 421614 }}>
            <TestPolledProvider value={polled(data, failure, venueFail)}>
              <StandingScope status={V_UP}>
                <Probe hidden={hidden} />
              </StandingScope>
            </TestPolledProvider>
          </TestWalletProvider>
        </TestSessionProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

  // Catches: premature No total/no-price on cold load or unreachable PayYourself/stale totals on outage.
  it('clears the hero total on outage, keeps the dollar-coin total when unpublished, while keeping PayYourself source cash openable, drops stale source amounts on failure, and masks cleanly', async () => {
    await draw(null);
    expect([
      q('wait')?.textContent,
      q('sp')?.textContent,
      tid('standing-no-total'),
      tid('standing-prices')?.getAttribute('data-state'),
    ]).toEqual(['w', 'none', null, 'reading']);
    expect(host.textContent).not.toContain('No price is published');
    await draw(PUB);
    expect([q('tot')?.textContent, q('sp')?.textContent, tid('spendable-valuation-note')]).toEqual(['$4310.00', '4310', null]);
    await draw(PUB, { ok: false, reason: 'unavailable', message: '503' });
    expect([q('tot'), q('sp')?.textContent, tid('spendable-total')?.textContent]).toEqual([null, 'view-sources', '4,310 USD']);
    expect(tid('spendable-valuation-note')?.textContent).toContain('1:1 par');
    await draw(PUB, null, false, { ok: false, reason: 'unavailable', message: '503' });
    expect([q('tot')?.textContent, q('sp')?.textContent]).toEqual(['$100.00', '100']);
    expect(host.textContent).not.toMatch(/4,?310|4,?210/);
    expect([tid('spendable-total')?.textContent, tid('locked-in-trades')?.querySelector('[data-locked-amount], time')]).toEqual([
      '100 USD',
      null,
    ]);
    await draw(PUB);
    expect([q('tot')?.textContent, q('sp')?.textContent, tid('spendable-valuation-note')]).toEqual(['$4310.00', '4310', null]);
    await draw(UNPUB);
    expect([q('tot')?.textContent, q('sp')?.textContent]).toEqual(['$4310.00', 'view-sources']);
    expect(tid('spendable-valuation-note')?.textContent).toContain('independent of portfolio prices');
    await draw(UNPUB, null, true);
    expect(q('dr')?.textContent).toBe('');
    expect(host.innerHTML).not.toMatch(/4,?310|4,?210|data-(total|value)-usd/);
  });

  // Catches: HomeMarkets inventing directional trend or treating null gaps as zero on unknown/zero 24h change.
  it('keeps HomeMarkets and MarketSpark neutral on unknown/zero 24h change and padded gaps without turning gaps into zero', async () => {
    const t0 = Date.UTC(2026, 11, 11, 0),
      hr = (h: number) => new Date(t0 + h * 3_600_000).toISOString();
    setDefaultPoller(createPoller());
    const candleRest = async (_p: string, _s: unknown, o?: { query?: { symbol?: string } }) => ({
      ok: true,
      data: {
        asOf: hr(23),
        value:
          o?.query?.symbol === 'ETH-PERP'
            ? [
                { openAt: hr(0), closePrice: '100' },
                { openAt: hr(1), closePrice: '120' },
              ]
            : [
                { openAt: hr(0), closePrice: '10' },
                { openAt: hr(23), closePrice: '20' },
              ],
      },
    });
    const rows = ['BTC', 'ETH'].map((b) => ({ symbol: `${b}-PERP`, base: b, quote: 'USDC', perp: true }) as never);
    const tk = (symbol: string, changePct24h: string | null) => ({ symbol, last: '10', changePct24h }) as never;
    const show = (a: string | null, b: string | null) =>
      act(async () => {
        root.render(
          <TestSessionProvider value={{ api: { rest: candleRest, call }, userId: 'u1' }}>
            <HomeMarkets
              source="venue"
              moving={{ gainers: [], losers: [], volume: rows }}
              tall={false}
              tickers={{ status: 'ready', asOf: 1, data: { 'BTC-PERP': tk('BTC-PERP', a), 'ETH-PERP': tk('ETH-PERP', b) } }}
              loading={false}
              broken={false}
            />
            <MarketSpark points={[null, '100', '120', null]} times={[t0, t0 + 3_600_000, t0 + 7_200_000, t0 + 82_800_000]} trend="gain" />
          </TestSessionProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });
    try {
      await show(null, '0');
      expect([
        host.querySelectorAll('.app-spark--gain, .app-spark--loss').length,
        host.querySelectorAll('.app-spark--flat').length,
      ]).toEqual([0, 3]);
      await show('0.10', '0.10');
      expect(host.querySelectorAll('.app-spark--gain')).toHaveLength(1);
    } finally {
      setDefaultPoller(null);
    }
  });
});

// Catches: a nonzero ticker colouring a flat close-to-open day despite a real intraday swing.
it('requires price movement in the claimed direction', () => {
  const day = [
    { value: '101', open: '100', time: 0 },
    { value: '98', time: 43200000 },
    { value: '100', time: 86400000 },
  ];
  for (const trend of ['gain', 'loss'] as const) {
    expect(marketDirection(day, trend, { requireTimed: true, requireOpen: true })).toEqual({ trend: 'flat', baseline: null });
    expect(marketDirection([{ value: '100' }, { value: '102' }, { value: '100' }], trend).trend).toBe('flat');
  }
});
