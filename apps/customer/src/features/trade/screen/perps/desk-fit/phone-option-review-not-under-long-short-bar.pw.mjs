import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { hitAtMiddle, openOptionChain } from '../testing/options-world.test-util.mjs';

useDemoNode();

// S17: on a phone the option ticket keeps its own foot. The perpetual's Long/Short bar is not drawn over Review
// order or Cancel, so a tap on Review order reviews the paper option and never opens the perpetual ticket.
test('desk at 390x844: a tap on the option ticket Review order reviews the option, not the perpetual Short (#14649)', async ({ page }) => {
  const chain = await openOptionChain(page, 390, 844);
  const contract = chain.locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
  await contract.scrollIntoViewIfNeeded();
  await contract.locator('.chain-strike').click();
  const ticket = page.getByTestId('perps-option-ticket');
  const review = ticket.getByRole('button', { name: 'Review order' });
  await expect(review).toBeVisible();
  await expect(page.getByTestId('venue-phone-bar')).toBeHidden();
  expect(await hitAtMiddle(review)).toBe('itself');
  expect(await hitAtMiddle(ticket.getByRole('button', { name: 'Cancel', exact: true }))).toBe('itself');
  await review.click();
  await expect(ticket.getByRole('button', { name: 'Place order' })).toBeVisible();
  await expect(ticket).toBeVisible();
});
