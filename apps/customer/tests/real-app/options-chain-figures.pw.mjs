// World: restart
import { test, expect } from './journey.mjs';
import { signIn, signUp } from './desk.mjs';
import { signOutBrowser } from './stack.mjs';
import { venueForThisFile } from './venue.mjs';

// intafaced#12743: the perp desk's options chain shows the stack's own contracts with their figures, each marked TEST.

venueForThisFile(test);

test("the perp desk's options chain shows its TEST figures", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const who = await signUp(page, 'ocf');
  await signOutBrowser(page.context());
  await signIn(page, who);
  await page.goto('/trade/perps?symbol=BTC-PERP');
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
  const contract = page.getByTestId('perps-option-chain').locator('[data-symbol="TESTBTC65000C/USDC"]');
  await expect(contract.getByRole('cell')).toHaveText(['', '65,000 TEST', '312 TEST', '845 TEST', '21.8% TEST', '1,890 TEST'], {
    timeout: 30_000,
  });
});
