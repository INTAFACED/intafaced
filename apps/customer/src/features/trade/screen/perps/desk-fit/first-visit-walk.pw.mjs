import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;
const SIZES = [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
];
const asOf = (value) => ({ venueId: 'hyperliquid-testnet', asOf: new Date(DEMO_NOW).toISOString(), test: true, value });
const NOTHING_OPEN = { positions: [], 'orders/open': [], fills: [] };
const NO_MONEY = { ...NOTHING_OPEN, balances: [{ asset: 'USDC-PERP', free: '0', locked: '0', total: '0' }] };
const PEOPLE = {
  'signed-out': { signedIn: false },
  'no-wallet': { signedIn: true, wallet: false },
  'not-connected': { signedIn: true },
  'no-money': { signedIn: true, connect: true, reads: NO_MONEY },
  'no-session': { signedIn: true, connect: true, reads: NOTHING_OPEN },
  'after-a-week': { signedIn: true, connect: true },
};

for (const [w, h] of SIZES)
  for (const [name, who] of Object.entries(PEOPLE))
    test(`walk ${w} ${name}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await prepareDemoPage(page, {
        signedIn: who.signedIn,
        node: who.wallet === false ? undefined : node.url,
        refusal: { code: 'perps_fit.no_answer', message: 'No answer.' },
      });
      for (const [read, value] of Object.entries(who.reads ?? {}))
        await page.route(new RegExp(`/api/v1/venue/${read}(\\?|$)`), (route) => route.fulfill({ json: asOf(value) }));
      await page.goto('/trade/futures');
      const ticket = page.getByTestId('perps-ticket').first();
      await ticket.waitFor({ timeout: 60_000 });
      if (who.connect) {
        await page.getByRole('button', { name: 'Connect Demo Wallet' }).first().click();
        const sheet = page.getByRole('button', { name: 'Continue in wallet' });
        const real = page.getByTestId('venue-ticket').first();
        await sheet.or(real).first().waitFor();
        if (await sheet.isVisible()) await sheet.click();
        await real.waitFor();
      }
      await page.getByTestId('perps-chart').locator('canvas').first().waitFor({ timeout: 60_000 });
      await page.screenshot({ path: `${dir}/walk-${w}-${name}.png`, animations: 'disabled', timeout: 90_000 });
      await ticket.screenshot({ path: `${dir}/walk-${w}-${name}-ticket.png`, animations: 'disabled', timeout: 90_000 });
    });
