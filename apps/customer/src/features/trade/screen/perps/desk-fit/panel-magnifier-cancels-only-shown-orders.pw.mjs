import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

test('desk at 1710x985: an order ticked, then hidden by narrowing the panel to another market, is not cancelled with the selection', async ({
  page,
}) => {
  await openDesk(page, 1710, 985, () =>
    page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      return route.fulfill({ status: answer.status, json: { ...answer.json, cancelsPerAction: 10 } });
    }),
  );
  const blotter = page.getByTestId('perps-blotter');
  await blotter.getByText('Open orders', { exact: true }).click();
  const eth = blotter.getByRole('checkbox', { name: `Select order 0x${'910003'.padStart(32, '0')}` }).filter({ visible: true });
  await expect(eth).toHaveCount(1);
  await eth.check();
  await expect(blotter.getByRole('button', { name: 'Cancel selected (1)' })).toBeEnabled();

  await blotter.locator('.pd-head-search [data-testid="perps-market-search-open"]').click();
  await page.keyboard.type('btc');
  await page.keyboard.press('Enter');
  await expect(blotter.getByRole('button', { name: 'Showing BTC only. Show every market' })).toHaveText('BTC ×');
  await expect(eth).toHaveCount(0);
  await expect(blotter.getByRole('button', { name: 'Cancel selected (0)' })).toBeDisabled();
});
