import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const PRESETS = ['Summit', 'Trade', 'Chart focus', 'Two charts', 'P&L', 'Options'];
const WINDOWS = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];

for (const size of WINDOWS) {
  test(`desk at ${size.width}x${size.height}: on every layout no heading, figure or key in the Positions panel covers another, and Close shows its whole 100`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-trade').click();
    const layouts = page.getByRole('navigation', { name: 'Layouts' });
    const found = {};
    for (const tab of PRESETS) {
      await layouts.getByRole('button', { name: tab, exact: true }).click();
      await expect(layouts.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-current', 'true');
      const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
      await expect(positions.locator('tbody tr')).toHaveCount(2);
      if (process.env.PERPS_FIT_SHOTS)
        await page.screenshot({
          path: `${process.env.PERPS_FIT_SHOTS}/positions-${tab.toLowerCase().replace(/[^a-z]+/g, '-')}-${size.width}.png`,
        });
      found[tab] = await positions.evaluate((list) => {
        const words = (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const b = range.getBoundingClientRect();
          const clip = el.querySelector('.lt-sort')?.getBoundingClientRect() ?? b;
          return { left: Math.max(b.left, clip.left), right: Math.min(b.right, clip.right), top: b.top, bottom: b.bottom };
        };
        const heads = [...list.querySelectorAll('thead th')].filter((th) => th.getClientRects().length > 0 && th.textContent.trim());
        const cells = [...list.querySelectorAll('tbody td:not([data-cell="actions"])')].filter((td) => td.textContent.trim());
        const keys = [...list.querySelectorAll('tbody td[data-cell="actions"] :is(button, input)')].filter(
          (el) => el.getClientRects().length > 0,
        );
        const parts = [
          ...heads.map((el) => ({ name: `heading "${el.textContent.trim()}"`, box: words(el) })),
          ...cells.map((el) => ({
            name: `${el.closest('tr').dataset.symbol} ${el.dataset.cell} "${el.textContent.trim()}"`,
            box: words(el),
          })),
          ...keys.map((el) => ({
            name: `${el.closest('tr').dataset.symbol} key "${el.getAttribute('aria-label') ?? el.textContent.trim()}"`,
            box: el.getBoundingClientRect(),
          })),
        ];
        const pen = document.createElement('canvas').getContext('2d');
        const cut = [...list.querySelectorAll('tbody [data-testid="venue-close"] input')].flatMap((field) => {
          const style = getComputedStyle(field);
          pen.font = style.font;
          const needs = pen.measureText(field.value).width;
          const room = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          return field.value === '100' && needs <= room ? [] : [`share "${field.value}" needs ${needs.toFixed(1)} of ${room.toFixed(1)}`];
        });
        const at = (b) => `@${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.right - b.left)}x${Math.round(b.bottom - b.top)}`;
        const panel = `panel ${Math.round(list.getBoundingClientRect().width)}px wide`;
        const covered = parts.flatMap((a, i) =>
          parts
            .slice(i + 1)
            .filter(
              (b) =>
                Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 0.5 &&
                Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 0.5,
            )
            .map((b) => `${a.name} ${at(a.box)} on ${b.name} ${at(b.box)} (${panel})`),
        );
        return [...covered, ...cut];
      });
    }
    expect(found).toEqual(Object.fromEntries(PRESETS.map((tab) => [tab, []])));
  });
}
