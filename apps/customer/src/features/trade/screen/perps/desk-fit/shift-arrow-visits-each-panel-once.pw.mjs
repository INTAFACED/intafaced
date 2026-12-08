import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The widget keys (S08): on every ready-made layout, Shift with ↓ pressed once per panel visits each panel once and the
// next press returns to the first; Shift with ↑ goes back the other way. The keys press nothing, so no menu, list or
// dialog opens on the way (issue 13363: on Chart focus the first press stuck in the chart's market search, and on Trade
// the second opened the account panel's menu).
const PRESETS = [
  { tab: 'Trade', panels: ['perps-account', 'perps-markets', 'perps-chart', 'perps-blotter', 'perps-ticket', 'perps-orders'] },
  { tab: 'Chart focus', panels: ['perps-chart', 'perps-blotter', 'perps-ticket'] },
  { tab: 'Two charts', panels: ['perps-chart', 'perps-chart-2', 'perps-blotter', 'perps-ticket'] },
  { tab: 'Scanner', panels: ['perps-asset', 'perps-scanner', 'perps-chart', 'perps-ticket'] },
  { tab: 'P&L', panels: ['perps-pnl', 'perps-closed-trades', 'perps-blotter', 'perps-ticket'] },
  {
    tab: 'Options',
    panels: ['perps-account', 'perps-markets', 'perps-chart', 'perps-option-chain', 'perps-orders', 'perps-blotter', 'perps-ticket'],
  },
];

/** The panel the focus is in, by its test id, or null when it is outside every panel. */
const focusedPanel = (page) =>
  page.evaluate(
    () => document.activeElement?.closest('[data-panel]')?.querySelector('section.pd-panel')?.getAttribute('data-testid') ?? null,
  );

/** Anything a key could have opened: a menu, a list of choices or a dialog. */
const opened = (page) =>
  page
    .locator('[role="menu"], [role="listbox"], [role="dialog"], [aria-expanded="true"]')
    .evaluateAll((els) => els.filter((el) => el.getClientRects().length > 0).map((el) => el.outerHTML.slice(0, 160)));

test('desk at 1440x900: on each preset Shift with ↓ visits every panel once and comes round to the first, ↑ goes back, nothing opens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  for (const preset of PRESETS) {
    await layouts.getByRole('button', { name: preset.tab, exact: true }).click();
    await expect(layouts.getByRole('button', { name: preset.tab, exact: true })).toHaveAttribute('aria-current', 'true');
    // The tab keeps the focus, outside every panel: the first press goes to the first panel.
    expect(await focusedPanel(page), preset.tab).toBeNull();
    // What stands open before the keys (a fold shown open is drawn so at rest): the keys leave exactly that.
    const before = await opened(page);
    const visited = [];
    for (let i = 0; i < preset.panels.length; i += 1) {
      await page.keyboard.press('Shift+ArrowDown');
      visited.push(await focusedPanel(page));
      expect(await opened(page), `${preset.tab}, press ${i + 1}`).toEqual(before);
    }
    expect([...visited].sort(), preset.tab).toEqual([...preset.panels].sort());
    await page.keyboard.press('Shift+ArrowDown');
    expect(await focusedPanel(page), `${preset.tab}: round to the first`).toBe(visited[0]);
    await page.keyboard.press('Shift+ArrowUp');
    expect(await focusedPanel(page), `${preset.tab}: ↑ back to the last`).toBe(visited.at(-1));
    expect(await opened(page), `${preset.tab}, after ↑`).toEqual(before);
  }
});
