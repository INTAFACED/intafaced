// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { ChangeInValueCard, ValueOverTimeCard, type ValueTime } from './pnl/ValueOverTime';
import { valueLine, type BankValueBridge } from './value-time-model';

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
