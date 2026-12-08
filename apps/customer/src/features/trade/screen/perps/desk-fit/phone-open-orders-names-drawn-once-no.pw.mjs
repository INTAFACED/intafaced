import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Issue 12942: the positions part holds the open orders; the one Long and Short there is the bar at the window's foot,
// and the order's Cancel key scrolls clear of it.
test('desk at 390x844: one open order’s names are drawn once, and its Cancel key is clear of the Long and Short bar at the foot', async ({
  page,
}) => {
  await openDesk(page, 390, 844, () =>
    page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      return route.fulfill({ status: answer.status, json: { ...answer.json, value: answer.json.value.slice(0, 1) } });
    }),
  );
  await showPart(page, 'Positions');
  const blotter = page.getByTestId('perps-blotter');
  await blotter.getByText('Open orders', { exact: true }).click();
  const cancel = blotter.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toHaveCount(1);
  const names = await blotter.locator('thead').first().boundingBox();
  expect(names?.height ?? 0, 'the column names above the one order').toBeLessThanOrEqual(1);

  const bar = page.getByTestId('venue-phone-bar');
  await expect(bar).toHaveCount(1);
  await expect(bar).toBeInViewport({ ratio: 1 });
  await cancel.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
  const key = await cancel.boundingBox();
  const foot = await bar.boundingBox();
  expect(key.y + key.height, JSON.stringify({ key, foot })).toBeLessThanOrEqual(foot.y);
});
