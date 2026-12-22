import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { test } from '@playwright/test';

useDemoNode();

const dump = (page) =>
  page.evaluate(async () => {
    const out = [];
    for (const table of document.querySelectorAll('.lt-table')) {
      if (!table.checkVisibility() || !/Markets|Scan|Results|market/i.test(table.caption?.textContent ?? '')) continue;
      const scroller = table.parentElement;
      out.push(`TABLE ${table.caption?.textContent} view=${table.hasAttribute('data-view')} rows=${table.tBodies[0]?.rows.length} parent=${scroller.className} sw=${scroller.scrollWidth} cw=${scroller.clientWidth}`);
      for (const to of [0, 70]) {
        scroller.scrollLeft = to;
        for (let i = 0; i < 30; i++) await new Promise((next) => requestAnimationFrame(next));
        const box = scroller.getBoundingClientRect();
        out.push(`at ${scroller.scrollLeft} box ${box.left.toFixed(1)}-${box.right.toFixed(1)} heads=${table.querySelectorAll('thead th').length}`);
        for (const row of [table.tHead.rows[0], ...[...table.tBodies[0].rows].slice(0, 5)])
          out.push(
            `${row.dataset.selected ?? '-'} n=${row.cells.length} ` +
              [...row.cells]
                .map((cell) => {
                  const a = cell.getBoundingClientRect();
                  const r = document.createRange();
                  r.selectNodeContents(cell);
                  const t = r.getBoundingClientRect();
                  const s = getComputedStyle(cell);
                  return `[${cell.textContent.slice(0, 12)}|${cell.dataset.colKey ?? ''}|${a.left.toFixed(1)}-${a.right.toFixed(1)}|t${t.left.toFixed(1)}-${t.right.toFixed(1)}|p${s.paddingLeft},${s.paddingRight}|${s.position}|${cell.dataset.align}|${cell.hasAttribute('data-cut') ? 'CUT' : ''}]`;
                })
                .join(' '),
          );
      }
    }
    return out;
  });

test('probe spot', async ({ page }) => {
  await openDesk(page, 2560, 1440, () => publishLiveFigures(page), '/trade/spot/PURR-USDC');
  await page.waitForTimeout(4000);
  throw new Error('PROBE ' + (await dump(page)).join(' || '));
});
test('probe trade and scanner', async ({ page }) => {
  await openDesk(page, 2560, 1440, async () => {
    await publishLiveFigures(page);
    await routeBusyAccount(page);
  });
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-trade').first().click();
  await page.waitForTimeout(3000);
  const first = await dump(page);
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-scanner').first().click();
  await page.waitForTimeout(6000);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/probe-scanner.png` });
  throw new Error('PROBE ' + [...first, 'SCANNER', ...(await dump(page))].join(' || '));
});
