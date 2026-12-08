import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// After "Flatten everything", the all-clear line and the time it was read lie inside the account panel with nothing scrolled
// (J-derivatives-33 #3, intafaced issue 13475). Eight TEST orders make eight lines, as tall as that journey's five legs; the
// demo world refuses each cancel, and the venue's read afterwards, which lists none, settles them as done.
test('desk at 1440x900: after a flatten the all-clear line and its time show in the account panel with nothing scrolled', async ({
  page,
}) => {
  // TEST answers: no position, and eight copies of the demo world's first resting order until the flatten's lines are shown.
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
  await expect(legs).toBeVisible();
  await page.mouse.up();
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
  for (const part of ['time', 'verdict']) expect(seen[part], `${part}: ${JSON.stringify(seen)}`).toBeLessThanOrEqual(seen.body + 0.5);
});
