import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Every ready-made layout that holds the positions, at a 1440 and a 1920 window, with a position open: no heading, figure
// or row key in the Positions panel is drawn over another (issue 13516: "Unrealised result" over "Margin", and the
// liquidation price under the close-size box, on the P&L and Two charts layouts).
const PRESETS = ['Trade', 'Chart focus', 'Two charts', 'P&L', 'Options'];
const WINDOWS = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

for (const size of WINDOWS) {
  test(`desk at ${size.width}x${size.height}: on every layout no heading, figure or key in the Positions panel covers another`, async ({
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
        // Each heading's and figure's words as drawn (a Range's box, so a heading wider than its column counts whole, unless
        // its button cuts it short with "…"), and each control of a position's keys.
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
        const at = (b) => `@${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.right - b.left)}x${Math.round(b.bottom - b.top)}`;
        const panel = `panel ${Math.round(list.getBoundingClientRect().width)}px wide`;
        return parts.flatMap((a, i) =>
          parts
            .slice(i + 1)
            .filter(
              (b) =>
                Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 0.5 &&
                Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 0.5,
            )
            .map((b) => `${a.name} ${at(a.box)} on ${b.name} ${at(b.box)} (${panel})`),
        );
      });
    }
    expect(found).toEqual(Object.fromEntries(PRESETS.map((tab) => [tab, []])));
  });
}
