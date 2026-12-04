import { node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The account panel (intafaced issue 12294): part of the desk's default layout, so nothing opens it. Its heading, its
// Deposit key and its first words lie inside the window and are what a pointer hits there, on a 390x844 phone too; before
// a wallet is connected it says to connect one, and with one it shows the equity.
for (const { width, height, wallet } of [
  { width: 390, height: 844, wallet: false },
  { width: 390, height: 844, wallet: true },
  { width: 1440, height: 900, wallet: true },
])
  test(`desk at ${width}x${height}${wallet ? '' : ' before a wallet is connected'}: the account panel shows whole inside the window`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    if (wallet) await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    // A phone with a wallet shows the account in the positions part; without one it is under the chart, its key the next step.
    if (width < 1024 && wallet) await showPart(page, 'Positions');
    const panel = page.getByTestId('perps-account');
    await expect(panel.getByRole('heading', { name: /Perp account/ })).toBeVisible();
    if (wallet) await expect(panel.getByTestId('perps-account-equity')).toContainText('USDC');
    else await expect(panel).toContainText('Connect the wallet your venue account belongs to, and its equity shows here.');

    const seen = await panel.evaluate((box) => {
      const parts = [
        box.querySelector('.account-head h2'),
        box.querySelector('.account-head .deposit'),
        box.querySelector('.account-note, .account-balance'),
      ];
      return parts.map((el, i) => {
        el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2);
        return {
          id: ['heading', 'deposit', 'words'][i],
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
          hits: el === at || el.contains(at),
        };
      });
    });
    for (const one of seen) {
      expect(one.hits, `${one.id} is the element at its own place: ${JSON.stringify(one)}`).toBe(true);
      expect(one.left, `${one.id}: ${JSON.stringify(one)}`).toBeGreaterThanOrEqual(0);
      expect(one.right, `${one.id}: ${JSON.stringify(one)}`).toBeLessThanOrEqual(width + 0.5);
      expect(one.top, `${one.id}: ${JSON.stringify(one)}`).toBeGreaterThanOrEqual(0);
      expect(one.bottom, `${one.id}: ${JSON.stringify(one)}`).toBeLessThanOrEqual(height + 0.5);
    }
  });
