import { expect } from './journey.mjs';
import { expectFront, openWallet } from './next-front.mjs';

// Unread notices also belong to the button. Check the whole handle separately.
export const namedAccount = (page, handle) => page.getByRole('button').filter({ has: page.getByText(handle, { exact: true }) });

export async function openAtHome(page) {
  await page.goto('/home');
  await expectFront(page, 'next');
  await openWallet(page, 'tap');
  await expect(page.getByRole('region', { name: 'What you own' }).getByText('Dollars in trading', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
}
