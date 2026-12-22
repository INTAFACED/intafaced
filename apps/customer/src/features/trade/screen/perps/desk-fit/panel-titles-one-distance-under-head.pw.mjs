import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const NAMES = {
  account: /^(Perp account|Spot)$/,
  watchlist: /^Perpetuals$/,
  orders: /^Recent orders$/,
  positions: /^Positions( and orders)?$/,
  'order-entry': /^Order BTC-PERP$/,
  depth: /^Ladder BTC(-PERP)?$/,
  tape: /^Trades BTC(-PERP)?$/,
  pnl: /^Value and P&L$/,
  'closed-trades': /^Closed trades$/,
  scanner: /\S/,
};

for (const [width, height, layout] of [
  [1710, 985, 'Summit'],
  [1440, 900, 'Summit'],
  [1440, 900, 'P&L'],
  [1440, 900, 'Options'],
  [2560, 1440, 'Scanner'],
])
  test(`desk at ${width}x${height} on ${layout}: every panel's name stands once, in its 32 px head, in one type, and the secondary keys are filled`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layouts').getByRole('button', { name: layout, exact: true }).click();
    await expect(page.locator('.pd-panel-head').first()).toBeVisible();
    if (layout !== 'Scanner') {
      await expect(page.locator('[data-type="positions"] [data-testid="venue-blotter"]')).toBeVisible();
      await expect(page.getByRole('button', { name: /^Close \d+%$/ }).first()).toBeVisible();
    }
    const seen = await page.evaluate(() => {
      const drawn = (el) => {
        const box = el.getBoundingClientRect();
        return box.width > 2 && box.height > 2;
      };
      const words = (el) => el.innerText.replace(/\s+/g, ' ').trim();
      return [...document.querySelectorAll('.pd-panel[data-type]')].filter(drawn).flatMap((panel) => {
        const type = panel.dataset.type;
        const head = panel.querySelector(':scope > .pd-panel-head');
        if (!head || ['chart', 'asset', 'option-chain'].includes(type)) return [];
        const names = [
          ...panel.querySelectorAll('[data-panel-title], .pd-head-tabs [aria-pressed="true"], .pd-head-tabs [aria-selected="true"]'),
        ].filter(drawn);
        const [name] = names;
        const cs = name && getComputedStyle(name);
        const box = name?.getBoundingClientRect();
        const bar = head.getBoundingClientRect();
        return [
          {
            type,
            names: names.map(words),
            head: Math.round(bar.height),
            inHead: names.every((one) => head.contains(one)),
            middle: box && Math.abs(box.top + box.height / 2 - (bar.top + bar.height / 2)) <= 1.5,
            font: cs && Number.parseFloat(cs.fontSize),
            whole: name && name.scrollWidth <= name.clientWidth + 1,
          },
        ];
      });
    });
    const why = JSON.stringify(seen);
    expect(seen.length, why).toBeGreaterThan(layout === 'Scanner' ? 1 : 2);
    for (const one of seen) {
      expect(one.names.length, `${one.type} has one name: ${why}`).toBe(1);
      const besideOptions = layout === 'Options' && one.type === 'order-entry';
      expect(one.names[0], why).toMatch(besideOptions ? /^Perp order BTC-PERP$/ : (NAMES[one.type] ?? /\S/));
      const tabbed = one.type === 'positions' && one.font === 12;
      expect(one, why).toMatchObject({ head: 32, inHead: true, middle: true, whole: true, font: tabbed ? 12 : 13 });
    }
    const looks = await page.evaluate(() => {
      const keys = {
        deposit: document.querySelector('.account-head .deposit'),
        close: [...document.querySelectorAll('[data-type="positions"] button')].find((b) => /^Close \d+%$/.test(b.textContent.trim())),
      };
      return Object.entries(keys).flatMap(([id, el]) => {
        if (!el) return [];
        const cs = getComputedStyle(el);
        const panel = getComputedStyle(el.closest('.pd-panel')).backgroundColor;
        return [
          {
            id,
            edge: `${cs.borderTopWidth} ${cs.boxShadow}`,
            filled: cs.backgroundColor !== panel && cs.backgroundColor !== 'rgba(0, 0, 0, 0)',
          },
        ];
      });
    });
    if (layout !== 'Scanner') expect(looks.length).toBeGreaterThan(0);
    for (const key of looks) expect(key, JSON.stringify(looks)).toMatchObject({ edge: '0px none', filled: true });
  });

// Catches: the coin and scanner panels keeping margins of their own beside the other widgets; no other test reads where their titles start.
test('desk at 1440x900: the name of the coin starts 12 px in under its head, and the name of the scan stands in the head after its link square', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  await page.getByTestId('perps-layout-add').first().click();
  await page.getByTestId('perps-preset-scanner').first().click();
  await expect(page.locator('[data-type="asset"] .scan-name')).toBeVisible();
  await expect(page.locator('[data-type="scanner"] .scan-title')).toBeVisible();
  const places = await page.evaluate(() =>
    Object.fromEntries(
      Object.entries({ asset: '.scan-name', scanner: '.scan-title [data-panel-title]' }).map(([type, selector]) => {
        const panel = document.querySelector(`[data-type="${type}"]`);
        const words = document.createRange();
        words.selectNodeContents(panel.querySelector(selector));
        const at = words.getBoundingClientRect();
        const head = panel.querySelector('.pd-panel-head').getBoundingClientRect();
        return [
          type,
          { in: Math.round(at.left - panel.getBoundingClientRect().left), middle: Math.round(at.top + at.height / 2 - head.bottom) },
        ];
      }),
    ),
  );
  expect(places).toEqual({ asset: { in: 12, middle: 18 }, scanner: { in: 34, middle: -16 } });
});
