import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

test('desk at 390x844: one open order’s names are drawn once, and no Long and Short bar is pinned over the dock', async ({ page }) => {
  await openDesk(page, 390, 844, () =>
    page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      return route.fulfill({ status: answer.status, json: { ...answer.json, value: answer.json.value.slice(0, 1) } });
    }),
  );
  const blotter = page.getByTestId('perps-blotter');
  await blotter.getByText('Open orders', { exact: true }).click();
  await expect(blotter.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(1);
  const names = await blotter.locator('thead').first().boundingBox();
  expect(names?.height ?? 0, 'the column names above the one order').toBeLessThanOrEqual(1);

  // The desk's one Long and Short is the book's, in the page: nothing is pinned above the dock for text to show around.
  await expect(page.getByTestId('venue-phone-bar')).toHaveCount(0);
});
