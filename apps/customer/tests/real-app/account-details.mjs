import { expect } from '@playwright/test';

export async function openAccountDetails(page) {
  await page.goto('/uc/account');
  await page.getByRole('link', { name: 'Account details', exact: true }).click();
  await expect(page).toHaveURL(/\/uc\/account\?at=details$/);
}
