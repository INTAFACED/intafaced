import { openDesk, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

test('desk at 1440x900: after a flatten the all-clear line and its time show in the account panel with nothing scrolled', async ({
  page,
}) => {
  const legs = page.getByTestId('venue-flatten-legs');
  const answerWith = (change) => async (route) => {
    const r = route.request();
    const { status, json } = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    return route.fulfill({ status, json: { ...json, value: await change(json.value) } });
  };
  const eight = ([order]) =>
    Array.from({ length: 8 }, (_, i) => ({
      ...order,
      venueOrderId: `92000${i}`,
      venueClientOrderId: `0x0000000000000000000000000092000${i}`,
    }));
  await openDesk(page, 1440, 900, async () => {
    await routeOwnerSignedReview(page);
    await page.route(
      /\/api\/v1\/venue\/positions(\?|$)/,
      answerWith(() => []),
    );
    await page.route(
      /\/api\/v1\/venue\/orders\/open(\?|$)/,
      answerWith(async (value) => ((await legs.count()) ? [] : eight(value))),
    );
  });
  const panel = page.getByTestId('perps-account');
  const button = panel.getByRole('button', { name: 'Flatten everything', exact: true });
  await button.hover();
  await page.mouse.down();
  const confirm = page.getByTestId('venue-flatten-review').getByRole('button', { name: 'Confirm flatten', exact: true });
  await expect(confirm).toBeVisible();
  await page.mouse.up();
  await confirm.click();
  await expect(legs).toBeAttached();
  const verdict = panel.getByTestId('venue-flatten-verdict');
  await expect(verdict).toHaveAttribute('data-verdict', 'clear');
  await expect(legs.locator('li[data-state="done"]')).toHaveCount(8);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/flatten-clear-1440.png` });
  const seen = await panel.evaluate((box) => {
    const body = box.querySelector('.pd-panel-body');
    const bottom = (id) => box.querySelector(id).getBoundingClientRect().bottom;
    return {
      scrolled: body.scrollTop,
      body: body.getBoundingClientRect().bottom,
      time: bottom('[data-testid="venue-flatten-verdict"] time'),
      verdict: bottom('[data-testid="venue-flatten-verdict"]'),
    };
  });
  expect(seen.scrolled).toBe(0);
  const details = panel.getByTestId('venue-flatten').getByText('Details', { exact: true });
  await expect(legs).toBeHidden();
  await details.click();
  await expect(legs.getByRole('listitem')).toHaveCount(8);
  for (const part of ['time', 'verdict']) expect(seen[part], `${part}: ${JSON.stringify(seen)}`).toBeLessThanOrEqual(seen.body + 0.5);
});
