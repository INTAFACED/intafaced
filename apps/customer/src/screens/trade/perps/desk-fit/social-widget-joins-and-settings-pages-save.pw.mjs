import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 14388: the Social widget (S19), added from the panel gallery, and the settings dialog's Social pages (S20, S31),
// pressed in a browser. The account's Social settings (`social.settings`) are answered in memory, as the desk's are, and so
// is the feed (`social.feed`, `social.post`, issue 14557): what is posted is read back into the feed.

/** svc-identity's feed, kept in memory: a post is answered as the service answers it and read back newest first. */
async function routeSocialFeed(page) {
  const posts = [];
  await page.route(/\/api\/identity\/trpc\/social\.(feed|post)(\?|$)/, (route) => {
    const reply = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: { data } }) });
    if (new URL(route.request().url()).pathname.endsWith('/social.feed')) return reply({ posts });
    const body = JSON.parse(route.request().postData() ?? '{}');
    const post = {
      id: `00000000-0000-4000-8000-${String(posts.length + 1).padStart(12, '0')}`,
      author: 'Ada',
      mine: true,
      body: body.body,
      createdAt: '2026-12-08T10:00:00.000Z',
    };
    posts.unshift(post);
    return reply(post);
  });
}

test('desk at 1440x900: Social is added from the gallery, joins, and the settings’ Social pages save and read back', async ({ page }) => {
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page, 'social.settings');
    await routeSocialFeed(page);
  });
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

  // Joined, the panel has a box to post in; a post is read back into the feed as an article.
  await widget.getByRole('textbox', { name: 'Write a post' }).fill('Hello from the desk');
  await widget.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(widget.getByRole('article')).toHaveCount(1);
  await expect(widget.getByRole('article')).toContainText('Hello from the desk');
  await expect(widget.getByRole('textbox', { name: 'Write a post' })).toHaveValue('');
  await shot('social-posted');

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
