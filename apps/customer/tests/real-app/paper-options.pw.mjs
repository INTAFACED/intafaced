// World: book
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';

// intafaced#12722: the test stacks list TEST paper option contracts, so a tester can review, place and cancel a paper
// order. No hold is taken, and live options stay closed with their reason.

const LIVE_CLOSED =
  'Live options are closed. The rule for which asset settles an option is not published. The source of the expiry price is not set up.';

test('a tester places a paper option order and cancels it', async ({ page }) => {
  test.setTimeout(180_000);
  const who = await signUp(page, 'opt');
  await verify(page, who);
  await signIn(page, who);
  await page.goto('/trade/options');
  await expect(page.getByText(LIVE_CLOSED, { exact: true })).toBeVisible();

  const contract = page.getByRole('row').filter({ hasText: 'TESTBTC55000C/USDC' });
  await expect(contract).toContainText('Paper');
  await expect(contract).toContainText('Open');
  await contract.click();

  const ticket = page.getByRole('region', { name: 'Order ticket', exact: true });
  await ticket.getByLabel('Size in contracts', { exact: true }).fill('1');
  await ticket.getByLabel('Limit price', { exact: true }).fill('1200');
  await ticket.getByRole('button', { name: 'Review order', exact: true }).click();
  await expect(ticket).toContainText('1,200 USDC TEST');
  await ticket.getByRole('button', { name: 'Place order', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Place order', exact: true }).click();

  await page.getByRole('tab', { name: 'Orders', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel the order for TESTBTC55000C/USDC', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel order', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'TESTBTC55000C/USDC' })).toContainText('Cancelled');
});
