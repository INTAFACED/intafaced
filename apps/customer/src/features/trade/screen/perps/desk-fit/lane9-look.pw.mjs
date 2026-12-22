import path from 'node:path';
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();
const shots = process.env.PERPS_FIT_SHOTS ?? '/tmp';
const known = (value) => ({ known: true, value });

for (const [width, height, side] of [
  [1440, 900, 'Short'],
  [2560, 1440, 'Long'],
  [5120, 1440, 'Short'],
])
  test(`look ${width}`, async ({ page }) => {
    await openDesk(page, width, height, async () => {
      const change = (what, edit) =>
        page.route(new RegExp(`/api/v1/venue/${what}(\\?|$)`), (route) => {
          const r = route.request();
          const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
          if (!answer) return route.fallback();
          return route.fulfill({ status: answer.status, json: { ...answer.json, value: answer.json.value.map(edit) } });
        });
      await change('markets', (m) => ({
        ...m,
        marginBalance: 'USDC-PERP',
        triggerSources: ['mark'],
        makerFeeBps: known('1.5'),
        takerFeeBps: known('4.5'),
        maintenanceMarginRate: known('0.0125'),
        funding: known({ rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: new Date(DEMO_NOW + 3_600_000).toISOString() }),
      }));
      await change('balances', (b) => (b.asset === 'USDC-PERP' ? { ...b, free: '22976.90', total: '25443.42' } : b));
    });
    const ticket = page.getByTestId('perps-ticket');
    await ticket.getByRole('button', { name: 'Market', exact: true }).click();
    if (side === 'Short') await ticket.locator('[data-lit-part="sides"]').getByRole('button', { name: 'Short' }).click();
    await ticket.getByRole('button', { name: '25%', exact: true }).click();
    await ticket.getByRole('button', { name: '% from entry', exact: true }).click();
    await ticket.getByTestId('venue-ticket-take_profit').fill('4');
    await ticket.getByRole('button', { name: 'USDC won or lost', exact: true }).click();
    await ticket.getByTestId('venue-ticket-stop_loss').fill(width === 5120 ? '1' : '250');
    await ticket.getByTestId('venue-ticket-stop_loss').blur();
    await expect(ticket.getByTestId('venue-ticket-take_profit-result')).toBeVisible();
    await page.screenshot({ path: path.join(shots, `look-${width}.png`) });
    await ticket.screenshot({ path: path.join(shots, `look-${width}-close.png`) });
  });
