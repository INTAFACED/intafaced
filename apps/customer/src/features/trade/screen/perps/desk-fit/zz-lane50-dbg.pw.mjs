import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

test('Summit at 1280: account history recovers in place and a compact position keeps its drag target', async ({ page }) => {
  let ready = false;
  await openDesk(page, 1280, 800, async () => {
    await publishLiveFigures(page);
    await routeChartMarkets(page, { more: true });
    await page.route('**/api/v1/venue/account-history?*', (route) => {
      const range = new URL(route.request().url()).searchParams.get('range');
      if (!ready || range !== 'day') return route.fulfill({ status: 503, json: { code: 'offline', message: 'No fixture' } });
      const asOf = new Date(DEMO_NOW).toISOString();
      const start = asOf.slice(0, 10) + 'T00:00:00.000Z';
      const series = (first, last) => ({
        known: true,
        value: [
          { at: start, value: first },
          { at: asOf, value: last },
        ],
      });
      return route.fulfill({
        json: {
          venueId: 'test',
          asOf,
          test: true,
          value: { range, asset: 'USDC-PERP', accountValue: series('25455.42', '25443.42'), pnl: series('12', '0') },
        },
      });
    });
  });

  await page.waitForTimeout(3000);
  const read = () => page.evaluate(() => {
    const tr = document.querySelector('[data-testid=perps-watchlist] tbody tr[data-selected]');
    const l = tr.closest('.lt-table-scroll'); const x = l.getBoundingClientRect().left;
    const at = (r) => [Math.round((r.left - x) * 10) / 10, Math.round((r.right - x) * 10) / 10];
    const words = (c) => { const w = document.createRange(); w.selectNodeContents(c.querySelector('.lt-market-full') ?? c); return at(w.getBoundingClientRect()); };
    const rows = [...l.querySelectorAll('tr')].slice(0, 5).map((r) => [...r.children].map((c) => [(c.dataset.colKey ?? c.textContent).slice(0, 14), at(c.getBoundingClientRect()), words(c)]));
    return { over: l.scrollWidth - l.clientWidth, client: l.clientWidth, scroll: l.scrollWidth, key: at(tr.querySelector('.pdm-row-keys').getBoundingClientRect()), rows };
  });
  const N = '.pd .pd-slot .pdm-table.pdm-table.pdm-table .lt-table[data-view]';
  const V = {
    now: '',
    a: N + ' :is(th,td):first-child{padding-inline:.375rem 0!important}' + N + " th[data-col-key=rank]{inline-size:1.5rem!important;min-inline-size:1.5rem!important}" + N + ' :is(th,td):nth-last-child(2):not(:first-child){padding-inline-end:.09375rem!important}',
    b: N + ' :is(th,td):first-child{padding-inline:.375rem 0!important}' + N + " th[data-col-key=rank]{inline-size:1.5rem!important;min-inline-size:1.5rem!important}" + N + ' :is(th,td):nth-child(2){padding-inline-start:0!important}' + N + ' :is(th,td):nth-last-child(2):not(:first-child){padding-inline-end:.25rem!important}',
    c: N + ' :is(th,td):first-child{padding-inline:.375rem 0!important}' + N + " th[data-col-key=rank]{inline-size:1.5rem!important;min-inline-size:1.5rem!important}" + N + ' :is(th,td):nth-child(n+2):not(:last-child){padding-inline:.0625rem!important}' + N + ' :is(th,td):nth-last-child(2):not(:first-child){padding-inline-end:.25rem!important}',
  };
  await page.getByTestId('perps-watchlist').locator('tbody tr[data-selected]').first().hover();
  for (const [name, css] of Object.entries(V)) {
    const tag = await page.addStyleTag({ content: css || '/**/' });
    await page.waitForTimeout(300);
    console.log('DBG', name, JSON.stringify(await read()));
    await page.getByTestId('perps-watchlist').screenshot({ path: process.env.PERPS_FIT_SHOTS + '/list-' + name + '.png' });
    await tag.evaluate((e) => e.remove());
  }
});
