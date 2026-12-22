import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const readTables = (page, to) =>
  page.evaluate(async (to) => {
    const tables = [
      ...document.querySelectorAll('.lt-table-scroll > .lt-table[data-view], .pds-table .lt-table-scroll > .lt-table'),
    ].filter((table) => table.checkVisibility());
    const sliced = [];
    const onlyRead = (el) => {
      for (let at = el; at && at.tagName !== 'TD'; at = at.parentElement)
        if (getComputedStyle(at).overflow === 'hidden' && at.getBoundingClientRect().width <= 1) return true;
      return false;
    };
    for (const table of tables) {
      const scroller = table.parentElement;
      scroller.scrollLeft = to === 'end' ? scroller.scrollWidth : to;
    }
    for (let i = 0; i < 4; i++) await new Promise((next) => requestAnimationFrame(next));
    for (const table of tables) {
      const scroller = table.parentElement;
      const box = scroller.getBoundingClientRect();
      for (const row of table.rows) {
        let [from, until] = [box.left, box.right];
        for (const cell of row.cells) {
          const style = getComputedStyle(cell);
          if (
            style.position !== 'sticky' ||
            style.backgroundColor === 'rgba(0, 0, 0, 0)' ||
            (style.left === 'auto' && style.right === 'auto')
          )
            continue;
          const at = cell.getBoundingClientRect();
          if (at.left + at.right > box.left + box.right) until = Math.min(until, at.left);
          else from = Math.max(from, at.right);
        }
        for (const cell of row.cells) {
          if (getComputedStyle(cell).position === 'sticky' && cell.cellIndex === 0) continue;
          if (cell.dataset.align !== 'end') continue;
          const words = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
          while (words.nextNode()) {
            const holder = words.currentNode.parentElement;
            const shown = holder.checkVisibility({ opacityProperty: true }) && getComputedStyle(holder).color !== 'rgba(0, 0, 0, 0)';
            if (!words.currentNode.data.trim() || !shown || holder.closest('button:not(.lt-sort)') || onlyRead(holder)) continue;
            const range = document.createRange();
            range.selectNodeContents(words.currentNode);
            const text = range.getBoundingClientRect();
            const key = holder.closest('.lt-sort')?.getBoundingClientRect() ?? text;
            const [left, right] = [Math.max(text.left, key.left), Math.min(text.right, key.right)];
            if (right <= left) continue;
            if ((right > until + 1 && left < until - 1) || (left < from - 1 && right > from + 1))
              sliced.push(`${table.caption.textContent}: ${words.currentNode.data}`);
          }
        }
      }
    }
    return { tables: tables.map((table) => table.caption.textContent), sliced };
  }, to);

const shoot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/columns-${name}.png` });
};

const LAYOUTS = ['summit', 'trade', 'options', 'pnl', 'scanner'];

for (const [width, height] of [
  [1440, 900],
  [1710, 985],
  [2560, 1440],
]) {
  // Catches: a price cut by a table's edge into another price ("58,8" for 58,870.6), on the first look or part way through a sideways scroll, and two results under headings that both read "Open …"; the cut is made by the browser's layout, so no type, lint or happy-dom test can see it, and the other checks look at Summit's first rows only.
  test(`desk at ${width}x${height}: every layout's tables show a column whole or not at all, and each result has its own name`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
    });
    const found = {};
    for (const layout of LAYOUTS) {
      if (layout !== 'summit') {
        await page.getByTestId('perps-layout-add').click();
        await page.getByTestId(`perps-preset-${layout}`).first().click();
        await expect(page.locator('.summit-room')).toHaveCount(0);
      }
      const positions = page.getByTestId('venue-positions').first();
      if (layout !== 'scanner') await expect(positions.locator('tbody tr[data-symbol]')).toHaveCount(5, { timeout: 30_000 });
      else {
        const scan = page.getByTestId('perps-scan');
        await scan.getByRole('button', { name: 'Add filter', exact: true }).click();
        const form = page.getByRole('form', { name: 'Screen filters' });
        await form.getByRole('combobox', { name: 'Market kind' }).selectOption({ label: 'Spot' });
        await form.getByRole('button', { name: 'Apply', exact: true }).press('Enter');
        await expect(scan.locator('tbody tr[data-symbol]').first()).toBeVisible();
      }
      await readTables(page, 0);
      await shoot(page, `${layout}-${width}`);
      await expect.poll(async () => (await readTables(page, 0)).sliced, `${layout}, as it opens`).toEqual([]);
      const first = await readTables(page, 0);
      expect(first.tables.length, `${layout} has a table to read`).toBeGreaterThan(0);
      await expect.poll(async () => (await readTables(page, 70)).sliced, `${layout}, part way across`).toEqual([]);
      await expect.poll(async () => (await readTables(page, 'end')).sliced, `${layout}, at the far end`).toEqual([]);
      await readTables(page, 0);
      if (await positions.isVisible())
        found[layout] = await positions.evaluate((list) =>
          ['unrealised', 'unrealised-pct'].map((column) => {
            const at = [...list.querySelector('tbody tr').cells].findIndex((cell) => cell.dataset.cell === column);
            const key = list.querySelectorAll('thead th')[at].querySelector('.lt-sort');
            return `${key.textContent}${key.scrollWidth > key.clientWidth + 1 ? ' (cut)' : ''}`;
          }),
        );
    }
    for (const [layout, names] of Object.entries(found)) expect(names, layout).toEqual([layout === 'summit' ? 'Open P&L' : 'P&L', 'P&L %']);
  });
}

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  // Catches: the spot desk's tables cutting a price at their edge, since they share the table but not the perpetuals' panels; only a browser lays the columns out, and no other check opens a spot table to look.
  test(`spot at ${width}x${height}: a table shows a column whole or not at all`, async ({ page }) => {
    test.setTimeout(90_000);
    await openDesk(page, width, height, () => publishLiveFigures(page), '/trade/spot/PURR-USDC');
    const tab = page.getByRole('tab', { name: 'Trade history' }).or(page.getByRole('button', { name: 'Trade history', exact: true }));
    await tab.first().click();
    await shoot(page, `spot-${width}`);
    for (const to of [0, 70, 'end']) await expect.poll(async () => (await readTables(page, to)).sliced).toEqual([]);
  });

for (const [width, height] of [
  [1024, 768],
  [1440, 900],
])
  // Catches: Place again lost with the old Recent orders panel, or its key hidden with a column that is out of view; the render test finds the key in the page's tree whether or not a trader can see or press it.
  test(`desk at ${width}x${height}: History's Orders list keeps Place again, whole and pressable, and it only fills the ticket`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const sent = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET' && /\/api\/v1\/venue\/(?!preview)/.test(r.url())) sent.push(`${r.method()} ${new URL(r.url()).pathname}`);
    });
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
    });
    const blotter = page.getByTestId('venue-blotter');
    await blotter.getByRole('button', { name: 'History', exact: true }).click();
    await blotter.getByRole('button', { name: 'Orders', exact: true }).click();
    const row = blotter.locator('tr[data-client-order-id$="820002"]');
    await expect(row.locator('td[data-cell="status"]')).toHaveText('Cancelled');
    await row.hover();
    const again = row.getByRole('button', { name: /^Place again: / });
    await expect(again).toHaveCSS('opacity', '1');
    await shoot(page, `place-again-${width}`);
    await expect(again).toBeInViewport({ ratio: 1 });
    await again.click();
    await expect(page.getByTestId('perps-ticket-size').first()).toHaveValue('0.05');
    expect(sent).toEqual([]);
  });
