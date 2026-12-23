// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import { savePreferences } from '../../../shared/preferences';
import { HistoryChart } from '../../../shared/HistoryChart';
import { TestResourceProvider } from '../../../shared/resource';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { ChangeInValueCard, ValueOverTimeCard, type ValueTime } from './pnl/ValueOverTime';
import { valueLine, type BankValueBridge } from './value-time-model';
import type { VenueVaults } from './standing-data';
import { WhereItSits } from './WhereItSits';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bridge: BankValueBridge = {
  openingUsd: '0',
  depositsUsd: '1000',
  withdrawalsUsd: '100',
  feesUsd: '3',
  otherFlowsUsd: '0',
  marketMoveUsd: '-97',
  closingUsd: '800',
  missing: [],
};
function draw(values: (string | null)[], summary: BankValueBridge, hidden = false) {
  const at = (i: number) => new Date(Date.UTC(2026, 9, 12 + i)).toISOString();
  const points = values.map((valueUsd, i) => ({
    at: at(i),
    valueUsd,
    missing: valueUsd === null ? [{ assetId: asAssetId('BTC'), reason: 'no_price' as const }] : [],
  }));
  const value: ValueTime = {
    read: { status: 'ready', data: { from: at(0), to: at(points.length - 1), interval: '1d', points, bridge: summary } },
    offset: 0,
    points: valueLine(points),
  };
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <>
      <ValueOverTimeCard value={value} search="" picker={false} hidden={hidden} />
      <ChangeInValueCard value={value} hidden={hidden} />
    </>,
  );
  return host;
}
// Catches: treating deposits as gains or dismissing a real market gain when a withdrawal leaves the balance unchanged.
it('keeps the actual balance neutral and displays the verified cash and market legs for the selected range', () => {
  const full = draw(['0', '0', '1000', '800', '800'], bridge);
  const vertices = full.querySelector('svg[data-chart="value-over-time"] polyline[data-run]')?.getAttribute('points')?.split(' ');
  expect(vertices?.map((pair) => Number(pair.split(',')[0]))).toEqual([0, 250, 500, 750, 1000]);
  expect(full.querySelector('.app-scale :is(.app-gain, [stroke="var(--app-gain)"])')).toBeNull();
  expect([...full.querySelectorAll('[data-leg]')].map((el) => el.getAttribute('data-usd'))).toEqual([
    '0',
    '1000',
    '100',
    '3',
    '0',
    '-97',
    '800',
  ]);
  const last = draw(['800', '800'], { ...bridge, openingUsd: '800', depositsUsd: '0', feesUsd: '0', marketMoveUsd: '100' });
  expect(last.querySelector('.app-chart--flat')).not.toBeNull();
  expect(last.querySelector('[data-leg="withdrawals"] td')?.textContent).toContain('−$100.00');
  expect(last.querySelector('[data-leg="marketMove"] td')?.textContent).toContain('+$100.00');
});
// Catches: interpolating a missing BTC valuation or leaking private chart samples through accessible tables.
it('keeps missing observations separate from zero and removes chart data and bridge attributes in privacy mode', () => {
  const view = draw(['0', '1000', null, '800'], {
    ...bridge,
    marketMoveUsd: null,
    missing: [{ assetId: asAssetId('BTC'), reason: 'no_price' }],
  });
  expect(view.querySelectorAll('svg[data-chart="value-over-time"] [data-run]')).toHaveLength(2);
  expect(view.querySelector('[data-line]')?.getAttribute('d')?.match(/M/g)).toHaveLength(2);
  expect(view.querySelector('[data-usd="missing"]')).not.toBeNull();
  expect(view.querySelector('[data-leg="marketMove"]')?.getAttribute('data-usd')).toBe('unknown');
  const hidden = draw(['0', '1000', '800'], bridge, true);
  expect(hidden.querySelector('.app-scale, [data-usd], [data-value-point], [role="slider"]')).toBeNull();
  expect(hidden.textContent).not.toMatch(/1,?000|800/);
});

// Catches: flat loss painted green, reverse caliper inverting sign, or stale cursor/anchor substituting newest on arrival rolloff.
it('renders flat signed P&L without false wash, orders reverse caliper chronologically, and drops expired cursor on rolloff', () => {
  const flatLoss = document.createElement('div');
  flatLoss.innerHTML = renderToStaticMarkup(
    <HistoryChart
      kind="pnl"
      label="Flat loss"
      points={[
        { time: 1_700_000_000_000, at: 'T0', value: '-500' },
        { time: 1_700_003_600_000, at: 'T1', value: '-500' },
      ]}
    />,
  );
  expect(flatLoss.querySelector('.app-scale__wedge.app-down')).not.toBeNull();
  expect(flatLoss.querySelector('[stroke-dasharray="3 4"]')).toBeNull();
  expect(flatLoss.querySelector('use[clip-path]')).toBeNull();

  const flatGain = document.createElement('div');
  flatGain.innerHTML = renderToStaticMarkup(
    <HistoryChart
      kind="pnl"
      label="Flat gain"
      points={[
        { time: 1_700_000_000_000, at: 'T0', value: '500.25' },
        { time: 1_700_003_600_000, at: 'T1', value: '500.25' },
      ]}
    />,
  );
  expect(flatGain.querySelector('.app-scale__wedge.app-gain')).not.toBeNull();
  expect(flatGain.querySelector('.app-scale__values span')?.textContent).toBe('+$500.25');

  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const pts = [
    { time: 1_700_000_000_000, at: 'T0', value: '100' },
    { time: 1_700_003_600_000, at: 'T1', value: '200' },
    { time: 1_700_007_200_000, at: 'T2', value: '350' },
  ];
  try {
    act(() => root.render(<HistoryChart kind="pnl" label="P&L" points={pts} />));
    const slider = host.querySelector<HTMLElement>('[role="slider"]')!;
    act(() => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    act(() => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    act(() => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    const readout = host.querySelector('.app-scale__readout')!;
    expect(readout.textContent).toContain('Start · +$100.00 T0');
    expect(readout.textContent).toContain('End · +$350.00 T2');
    expect(readout.textContent).toContain('+$250.00');
    expect(readout.getAttribute('data-at')).toBe(new Date(1_700_000_000_000).toISOString());

    act(() => root.render(<HistoryChart kind="pnl" label="P&L" points={[...pts, { time: 1_700_010_800_000, at: 'T3', value: '400' }]} />));
    expect(host.querySelector('.app-scale__readout')?.getAttribute('data-at')).toBe(new Date(1_700_000_000_000).toISOString());

    act(() =>
      root.render(
        <HistoryChart
          kind="pnl"
          label="P&L"
          points={[
            { time: 1_700_003_600_000, at: 'T1', value: '200' },
            { time: 1_700_007_200_000, at: 'T2', value: '350' },
            { time: 1_700_010_800_000, at: 'T3', value: '400' },
          ]}
        />,
      ),
    );
    expect(host.querySelector('.app-scale__readout')).toBeNull();
    expect(host.querySelector('.app-scale__caliper')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

// Catches: Money showing premature No total or No price published while valuation.prices is still loading.
it('suppresses premature No total and no-price refusals on Money while valuation.prices is cold-loading', async () => {
  const own = '0x1111111111111111111111111111111111111111',
    asOf = '2026-12-04T00:00:00.000Z';
  const ok = (data: unknown) => ({ data: data as never, failure: null, reload: () => {} });
  const fail = async () => ({ ok: false, reason: 'unavailable', message: 'TEST' });
  const v = {
    asOf,
    rows: [{ asset: 'USDC', total: '4210', free: '4210', withdrawable: '4210', locked: '0', split: null, orders: [] }],
    vaults: { read: false, notOffered: false } as VenueVaults,
    staking: { read: false, detail: '' },
  };
  const w = { ok: true, asOf, block: '1', chainId: 421614, rows: [{ symbol: 'USDC', amount: '100', token: null }], unread: [] as string[] };
  const st = { available: true, test: true, chainId: 421614, venue: { id: 'hl', displayName: 'TEST' }, deposit: null } as never;
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    tid = (id: string) => host.querySelector(`[data-testid="${id}"]`);
  const res = (_l: unknown, k: string) => ({
    resource: k.startsWith('where-moving:') ? { status: 'ready' as const, data: { value: [] } as never } : { status: 'loading' as const },
    reload: () => {},
  });
  const retained = {
    from: asOf,
    to: asOf,
    rows: [
      {
        assetId: 'USDC',
        startAmount: '100',
        endAmount: '4210',
        change: '4110',
        startPriceUsd: null,
        endPriceUsd: null,
        startValueUsd: null,
        endValueUsd: null,
      },
    ],
  };
  const withEth = { ...v, rows: [...v.rows, { ...v.rows[0], asset: 'ETH', free: '1', total: '1', withdrawable: '1' }] };
  const quotes = {
    asOf,
    venueName: 'hl',
    test: true,
    byAsset: new Map([['ETH', { symbol: 'ETH-USDC', open: '1900', last: '2000', windowStart: Date.parse(asOf) }]]),
  };
  const show = (prices: ValuationPrices | null, failed = false, eth = false, spending?: string, wallet = w, trading = v) =>
    act(async () => {
      root.render(
        <TestResourceProvider value={res}>
          <TestSessionProvider value={{ api: { rest: fail, call: fail }, userId: 'u1' }}>
            <TestWalletProvider value={{ status: 'connected', address: own, chainId: 421614 }}>
              <TestPolledProvider
                value={(_l, k) => {
                  const failure = failed ? { ok: false as const, reason: 'unreachable' as const, status: 503, message: '503' } : null;
                  if (k.startsWith('where:holdings-change:')) return { ...ok(retained), failure };
                  if (k.startsWith('standing:venue-quotes:')) return { ...ok(quotes), failure };
                  if (k === 'standing:prices') return ok(prices);
                  if (k.startsWith('assets:venue:')) return ok(eth ? withEth : trading);
                  if (k.startsWith('assets:withdrawals:')) return ok({ asOf, value: [] });
                  if (k.startsWith('standing:partner:')) {
                    if (spending === undefined) return ok([]);
                    return { ...ok([{ assetId: 'USDC', balance: spending, heldAt: { label: 'Partner', asOf } }]), failure };
                  }
                  if (k.startsWith(`${own}:84532:`)) return ok({ ...w, rows: [] });
                  return ok(k.startsWith(`${own}:`) ? wallet : null);
                }}
              >
                <WhereItSits status={st} />
              </TestPolledProvider>
            </TestWalletProvider>
          </TestSessionProvider>
        </TestResourceProvider>,
      );
      await Promise.resolve();
    });
  try {
    await show(null);
    expect([
      tid('standing-no-total'),
      tid('assets-no-price-note'),
      tid('assets-prices-refused'),
      tid('standing-prices')?.getAttribute('data-state'),
    ]).toEqual([null, null, null, 'reading']);
    expect(host.textContent).not.toMatch(/No price (is )?published/);
    const published: ValuationPrices = { published: true, test: true, source: 'TEST', asOf, prices: [{ asset: 'USDC', usd: '1' }] };
    await show(published);
    const total = () => tid('standing-figure')?.getAttribute('data-total-usd');
    const spendingCard = () => host.querySelector('.app-accountcard[data-icon="pay"], [data-place="partner"]')?.textContent;
    const partner = () => tid('source-partner');
    expect(spendingCard()).toBeUndefined();
    await show(published, false, false, '1000');
    expect(total()).toBe('5310.00');
    expect(tid('source-partner')?.textContent).toContain('1,000');
    await show(published, true, false, '1000');
    expect(total()).toBe('4310.00');
    expect(tid('source-partner')?.textContent).not.toContain('1,000');
    expect(tid('standing-unread')).not.toBeNull();
    expect(spendingCard()).toContain('Unavailable');
    expect(partner()?.textContent).not.toContain('Withdraw');
    await show(published, false, false, '1250');
    expect(total()).toBe('5560.00');
    expect(tid('source-partner')?.textContent).toContain('1,250');
    expect(partner()?.textContent).toContain('Withdraw');
    expect(spendingCard()).toContain('$1,250.00');
    await show(published, false, false, '0');
    expect(total()).toBe('4310.00');
    expect(tid('standing-unread')).toBeNull();
    expect(spendingCard()).toContain('$0.00');
    expect(partner()?.textContent).toContain('Holds nothing');
    expect(partner()?.querySelector('table')).toBeNull();
    expect(partner()?.textContent).not.toContain('Withdraw');
    await show(published, false, false, '1250');
    expect(partner()?.textContent).toContain('Withdraw');
    expect(partner()?.querySelector('tr[data-asset="USDC"]')).not.toBeNull();
    try {
      act(() => {
        savePreferences({ hideBalances: true });
      });
      expect(spendingCard()).not.toContain('1,250');
      expect(partner()?.textContent).not.toMatch(/Withdraw|1,250/);
      await show(published, false, false, '0');
      expect(spendingCard()).not.toContain('$0.00');
      expect(partner()?.textContent).not.toMatch(/Holds nothing|Withdraw/);
      expect(tid('standing-worked-out')?.textContent).not.toMatch(/holds nothing/i);
      const checkMaskedVault = () => {
        expect(host.textContent).toContain('Some balances are unavailable and excluded.');
        expect(tid('standing-unread')).toBeNull();
        expect(host.querySelector('[data-testid="standing-part"][data-part="venue"]')?.outerHTML).not.toMatch(
          /data-state=|data-held=|<time/,
        );
      };
      checkMaskedVault();
      await show(published, false, false, '0', w, { ...v, rows: [] });
      checkMaskedVault();
      await show(published, false, false, '0', { ...w, rows: [{ symbol: 'DUST', amount: '100', token: null }] });
      expect(host.innerHTML).not.toMatch(/DUST|not valued|excluded from total|holds nothing/i);
    } finally {
      act(() => {
        savePreferences({ hideBalances: false });
      });
    }
    expect(spendingCard()).toContain('$0.00');
    const card = (icon: string) =>
      host.querySelector(
        `.app-accountcard[data-icon="${icon}"], [data-place="${icon === 'pay' ? 'partner' : icon === 'trade' ? 'venue' : icon}"]`,
      )?.textContent;
    expect(card('wallet')).toContain('100 DUST');
    expect(tid('standing-unpriced')?.textContent).toContain('DUST');
    await show(published, false, false, '0', { ...w, rows: [], unread: ['DUST'] });
    expect(card('wallet')).not.toContain('$0.00');
    expect(tid('standing-missing')?.textContent).toContain('DUST');
    await show(published, false, false, '0', { ...w, rows: [] }, { ...v, rows: [] });
    expect(card('wallet')).toContain('$0.00');
    expect(card('trade')).toContain('Unavailable');
    expect(total()).toBe('');
    expect(tid('standing-prices')?.textContent).not.toContain('None of what you hold');
    const vaultsLine = () => tid('source-venue-vaults-unread')?.textContent;
    expect(vaultsLine()).toMatch(/^What you hold in .+ vaults couldn’t be read just now, so it isn’t shown or counted here\.$/);
    await show(published, false, false, '0', { ...w, rows: [] }, { ...v, rows: [], vaults: { read: false, notOffered: true } });
    expect(card('trade')).toContain('$0.00');
    // #16853: the exchange's own refusal, "Hyperliquid does not offer vaultHoldings", was printed here.
    expect(vaultsLine()).toMatch(/^If you have money in a .+ vault, it isn’t shown or counted here\.$/);
    await show(
      published,
      false,
      false,
      '0',
      { ...w, rows: [] },
      { ...v, rows: [], vaults: { read: true, asOf, holdings: { positions: [], transfers: [], accountValue: null } } },
    );
    expect(card('trade')).toContain('$0.00');
    expect(total()).toBe('0.00');
    expect(tid('assets-allocation-fold')).toBeNull();
    expect(tid('standing-no-total')).toBeNull();
    expect(tid('standing-prices')?.textContent).not.toContain('None of what you hold');
    const inVault = { vault: own, name: 'TEST vault', asset: 'USDC', equity: '100', lockUpEndsAt: asOf };
    const holdings = { positions: [inVault], transfers: [], accountValue: { asset: 'USDC', amount: '4310' } };
    await show(published, false, false, '0', { ...w, rows: [] }, { ...v, vaults: { read: true, asOf, holdings } as VenueVaults });
    expect(total()).toBe('4310.00');
    expect(host.querySelector(`[data-vault="${own}"] [data-cell="amount"]`)?.getAttribute('data-value')).toBe('100');
    expect({ ...(tid('source-venue-account-value') as HTMLElement | null)?.dataset }).toMatchObject({
      venue: '4310',
      parts: '4310',
      addsUp: 'true',
    });
    await show(published, false, false, '0');
    expect(tid('assets-allocation-fold')?.querySelector('[data-group-row="USDC"]')).toBeTruthy();
    const now = () => host.querySelector('[data-venue-holdings-change] [data-change-asset="USDC"]')?.getAttribute('data-end');
    expect(now()).toBe('4210');
    await show(published, false, true);
    const best = () => host.querySelector('#movers [data-side="best"] [data-asset="ETH"]');
    expect(best()).not.toBeNull();
    expect(tid('standing-figure')?.getAttribute('data-total-usd')).toBe('6310.00');
    await show(published, true, true);
    expect(best()).toBeNull();
    expect(tid('standing-figure')?.getAttribute('data-total-usd')).toBe('4310.00');
    expect(now()).toBeUndefined();
    expect(host.querySelector('[data-venue-holdings-change] [data-kind="error"]')).not.toBeNull();
    await show(published, false, true);
    expect(best()).not.toBeNull();
    expect(now()).toBe('4210');
    try {
      act(() => {
        savePreferences({ hideBalances: true });
      });
      expect(host.querySelector('[data-venue-holdings-change], #movers')).toBeNull();
      expect(tid('assets-tiles')?.textContent).not.toMatch(/ETH|USDC/);
    } finally {
      act(() => {
        savePreferences({ hideBalances: false });
      });
    }
    expect(best()).not.toBeNull();
    expect(now()).toBe('4210');
    await show(published);
    expect(tid('standing-figure')?.getAttribute('data-total-usd')).toBe('4310.00');
    await show({ published: false, code: 'valuation.prices_unset' });
    expect([total(), tid('standing-prices')?.getAttribute('data-state'), Boolean(tid('assets-no-price-note'))]).toEqual([
      '4310.00',
      'unpublished',
      false,
    ]);
    await show({ published: false, code: 'valuation.prices_unset' }, false, true);
    expect([
      total(),
      tid('standing-no-total'),
      tid('standing-prices')?.getAttribute('data-state'),
      tid('assets-no-price-note')?.textContent,
    ]).toEqual(['4310.00', null, 'unpublished', 'No price is published for these assets here, so they are left out of the total.']);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

// Catches: a red but unsigned price drop and keyboard navigation committing the first arrow as the start.
it('chooses the start explicitly and preserves sub-tick price changes on both quote formats', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const points = ['102', '100.0005', '100.0004'].map((value, i) => ({ at: 'T' + i, value }));
  const press = (key: string) =>
    act(() => {
      host.querySelector('[role="slider"]')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
  try {
    for (const quote of ['USDC', 'USD']) {
      act(() => root.render(<HistoryChart key={quote} label="Price" kind="market" tickSize="0.01" quote={quote} points={points} />));
      act(() => host.querySelector('button')!.click());
      press('Home');
      press('ArrowRight');
      expect(host.querySelector('.app-scale__caliper')).toBeNull();
      press('Enter');
      press('End');
      const readout = host.querySelector('.app-scale__readout')!;
      expect(readout.textContent).toContain(quote === 'USD' ? 'Price change · −$0.0001' : 'Price change · −0.0001 USDC');
      expect(host.querySelector('.app-scale__values')?.textContent).toContain('100.0004');
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

// Catches: large P&L values overrunning the axis or losing the underlying precise value.
it('keeps long P&L compact on the rail and exact for inspection', () => {
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(
    <HistoryChart
      label="Profit"
      kind="pnl"
      points={[
        { at: 'a', value: '12345678.90123456' },
        { at: 'b', value: '-9876543.21098765' },
      ]}
    />,
  );
  expect([...view.querySelectorAll('.app-scale__values span')].map((e) => e.textContent)).toEqual(['+$12.3 mn', '−$9.88 mn']);
  expect(view.querySelector('[role="slider"]')?.getAttribute('aria-valuetext')).toContain('−$9,876,543.21098765');
});

// Catches: a full-height change labelled with the same rounded price at both ends.
it('discloses distinct bounds on tight ranges and aligns ordinary market precision', () => {
  const view = document.createElement('div');
  const draw = (low: string, high: string, tickSize: string) => {
    view.innerHTML = renderToStaticMarkup(
      <HistoryChart
        kind="market"
        label="Price"
        quote="USD"
        tickSize={tickSize}
        points={[
          { at: 'a', value: low },
          { at: 'b', value: high },
        ]}
      />,
    );
    return Array.from(view.querySelectorAll('.app-scale__values > span'), (e) => e.textContent);
  };
  expect(draw('100.000000000004', '100.000000000009', '0.01')).toEqual(['High', 'Low']);
  expect(view.querySelector('.app-scale__bounds')?.textContent).toContain('$100.000000000009');
  expect(view.querySelector('.app-scale__bounds')?.textContent).toContain('$100.000000000004');
  expect(draw('4.5342', '4.5795', '0.00000001')).toEqual(['4.57950', '4.53420']);
});

// Catches: a coin that jumps between two prices drawn as a barcode, and a calm coin losing its own line to an average.
it('averages a choppy market and says so, and leaves a calm one as it traded', () => {
  const hour = 3_600_000;
  const draw = (closeAt: (i: number) => string) => {
    const view = document.createElement('div');
    view.innerHTML = renderToStaticMarkup(
      <HistoryChart
        kind="market"
        label="Price"
        quote="USD"
        interval={hour}
        points={Array.from({ length: 168 }, (_, i) => ({ at: `h${i}`, time: i * hour, value: closeAt(i) }))}
      />,
    );
    return { line: view.querySelector('[data-line]')?.getAttribute('d') ?? '', said: view.textContent };
  };
  const choppy = draw((i) => (i % 2 ? '4.5795' : '4.5342'));
  expect(choppy.said).toContain('Average, then last trade. Shade: every trade.');
  const heights = [...choppy.line.matchAll(/ ([\d.]+)(?=L|$)/g)].map((m) => Number(m[1])).slice(1, -1);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(30);
  const calm = draw((i) => String(100 + i));
  expect(calm.said).not.toContain('Average, then');
  expect(calm.line.match(/[Ll]/g)).toHaveLength(167);
});

// Catches: a coin that stood at two prices 1% apart drawn as peaks over the full height, its year as a barcode, and a calm coin made flat.
it('draws a step between two prices at its true size, over a day and over a year, and keeps the full height for real moves', () => {
  const draw = (slots: number, step: number, closeAt: (i: number) => string | null) => {
    const view = document.createElement('div');
    view.innerHTML = renderToStaticMarkup(
      <HistoryChart
        kind="market"
        label="Price"
        quote="USD"
        interval={step}
        points={Array.from({ length: slots }, (_, i) => ({ at: `t${i}`, time: i * step, value: closeAt(i) }))}
      />,
    );
    const line = view.querySelector('[data-line]')?.getAttribute('d') ?? '';
    const heights = [...line.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
    return {
      share: Math.max(...heights) - Math.min(...heights),
      shade: [...(view.querySelector('path[opacity=".1"]')?.getAttribute('d') ?? '').matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => ({
        x: Number(m[1]),
        y: Number(m[2]),
      })),
      labels: [...view.querySelectorAll('.app-scale__values span')].map((el) => el.textContent),
      said: view.textContent,
    };
  };
  const minutes = 300_000,
    day = 86_400_000;
  const traded = (i: number) => i % 5 === 0 || i === 287;
  const today = draw(288, minutes, (i) => (traded(i) ? (i % 100 < 50 ? '4.5342' : '4.5795') : null));
  expect(today.share).toBeLessThan(20);
  expect(today.labels).toEqual(['4.5795', '4.5342']);
  const levels = ['4.6714', '4.6252', '4.5795', '4.5342'];
  const year = draw(365, day, (i) => (i === 180 ? '4.7652' : (levels[Math.floor(i / 122) + (i % 2)] ?? null)));
  expect(year.said).toContain('Average, then last trade. Shade: every trade.');
  expect(year.share).toBeLessThan(18);
  // The one wide day is shaded in its own part of the year, a sixteenth, and in no part beside it.
  const top = Math.min(...year.shade.map((p) => p.y));
  const wide = year.shade.filter((p) => p.y === top).map((p) => p.x);
  expect(Math.max(...wide) - Math.min(...wide)).toBeLessThan(65);
  const real = draw(288, minutes, (i) => (100 + Math.sin(i / 40) / 2 + (i % 2) / 100).toFixed(4));
  expect(real.said).not.toContain('Average, then');
  expect(real.share).toBeGreaterThan(80);
});
