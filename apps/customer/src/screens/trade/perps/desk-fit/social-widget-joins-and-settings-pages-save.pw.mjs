import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 14388: the Social widget (S19), added from the panel gallery, and the settings dialog's Social pages (S20, S31),
// pressed in a browser. The account's Social settings (`social.settings`) are answered in memory, as the desk's are.

test('desk at 1440x900: Social is added from the gallery, joins, and the settings’ Social pages save and read back', async ({ page }) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page, 'social.settings'));
  const shot = (name) =>
    process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-1440.png` }) : undefined;

  await page.getByTestId('perps-panel-add').click();
  await page.getByTestId('perps-gallery-social').click();
  const widget = page.getByTestId('social-widget');
  await expect(widget.getByRole('heading', { name: 'Social' })).toBeVisible();
  await expect(widget.getByRole('button', { name: 'About Social' })).toBeVisible();
  await expect(widget.getByTestId('social-empty-state')).toHaveText('To use Social on INTAFACED, first join it with your account.');
  await shot('social-gate');

  await widget.getByRole('button', { name: 'Join Social' }).click();
  await expect(widget.getByTestId('social-feed-empty')).toBeVisible();
  await shot('social-joined');

  await page.keyboard.press(',');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: 'Privacy', exact: true }).click();
  const privateProfile = settings.getByRole('switch', { name: 'Private profile' });
  await expect(privateProfile).toHaveAttribute('aria-checked', 'false');
  await privateProfile.click();
  await expect(privateProfile).toHaveAttribute('aria-checked', 'true');
  await expect(settings.getByTestId('perps-settings-social-blocked')).toHaveText('You have blocked nobody.');
  await shot('social-privacy');

  await settings.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(settings.getByTestId('perps-settings-social-status')).toHaveText('Joined');
  await shot('social-account');
  await settings.getByRole('button', { name: 'Leave Social' }).click();
  await expect(settings.getByTestId('perps-settings-social-status')).toHaveText('Not joined');
  await page.keyboard.press('Escape');
  await expect(widget.getByTestId('social-empty-state')).toBeVisible();

  // Read back: Privacy, opened again, shows the private profile the account keeps.
  await page.keyboard.press(',');
  await settings.getByRole('button', { name: 'Privacy', exact: true }).click();
  await expect(settings.getByRole('switch', { name: 'Private profile' })).toHaveAttribute('aria-checked', 'true');
});
