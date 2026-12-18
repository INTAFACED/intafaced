// World: restart, stack
import { test, expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { signUpUnchecked, testPerson } from './stack.mjs';
import { sheet } from './way-in.mjs';

// J-cex-spot-12, in the running app: the Buy room before the trading checks have cleared the person (#8). The TEST person is
// made while the owner's sanctions list is blank, so the checks could not run at sign-up.
const J = 'J-cex-spot-12';

test(`${J} #8 tries to buy before passing the trading checks: plain words, and "About you" opens for them`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const who = testPerson('cs12');
  await signUpUnchecked(page, who);
  await signIn(page, who);
  await page.goto('/trade/buy');
  await page.getByLabel('Amount in USD').fill('10');
  const refused = page.locator('[data-refusal="refused"]');
  await expect(refused).toContainText('Verify your identity first', { timeout: 30_000 });
  await expect(refused).not.toContainText(/\b[a-z]+(?:\.[a-z_]+)+\b|[a-z]_[a-z]/);
  await expect(page.getByRole('button', { name: /^Review/ }).first()).toBeDisabled();
  await stepPicture(page);
  await refused.getByRole('link', { name: 'Verify now', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'About you', exact: true })).toBeVisible();
  await expect(sheet(page).getByRole('form', { name: /trading checks/i })).toBeVisible();
  await expect(page).toHaveURL(/\/trade\/buy/);
});
