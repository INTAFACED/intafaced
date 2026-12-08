import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { hitAtMiddle, openOptionChain } from '../testing/options-world.test-util.mjs';

useDemoNode();

// J-derivatives-10: on the desk the option order's confirmation takes the press. Place order in it is what the
// pointer lands on, and pressing it sends the reviewed paper order.
test('desk at 1440x900: Place order in the paper option confirmation sends the reviewed order (#14650)', async ({ page }) => {
  const chain = await openOptionChain(page, 1440, 900);
  const sent = [];
  await page.route(/\/api\/v1\/orders(\?|$)/, (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, json: { error: { code: 'perps_fit.no_answer', message: 'Recorded only.' } } });
  });
  const contract = chain.locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
  await contract.scrollIntoViewIfNeeded();
  await contract.locator('.chain-strike').click();
  const ticket = page.getByTestId('perps-option-ticket');
  await ticket.getByRole('button', { name: 'Review order' }).click();
  await ticket.getByRole('button', { name: 'Place order' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  const place = confirm.getByRole('button', { name: 'Place order' });
  expect(await hitAtMiddle(place)).toBe('itself');
  await place.click();
  await expect(confirm).toBeHidden();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ symbol: 'TEST-BTC-25DEC26-60000-C', side: 'buy', amount: '1', price: '1890' });
});
