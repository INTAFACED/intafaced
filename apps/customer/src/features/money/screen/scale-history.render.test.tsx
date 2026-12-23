// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import { savePreferences } from '../../../shared/preferences';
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
