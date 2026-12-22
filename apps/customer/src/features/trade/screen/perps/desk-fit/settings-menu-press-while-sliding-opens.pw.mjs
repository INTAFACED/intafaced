import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
test.use({ reducedMotion: 'no-preference' });

async function openGearMenuHeldAtStartOfSlide(page) {
  await page.evaluate(() => {
    const slides = () => document.querySelector('.lt-menu-layer')?.getAnimations({ subtree: true }) ?? [];
    let held = true;
    globalThis.slideHeld = false;
    globalThis.finishSlide = () => {
      held = false;
      for (const slide of slides()) slide.finish();
    };
    document.addEventListener('transitionrun', (event) => {
      if (!held || !(event.target instanceof Element) || !event.target.closest('.lt-menu-layer')) return;
      for (const slide of slides()) {
        slide.pause();
        slide.currentTime = 1;
      }
      globalThis.slideHeld = true;
    });
  });
  await page.getByTestId('perps-settings-key').click();
  await page.waitForFunction(() => globalThis.slideHeld);
}

test('the gear menu takes no press on Settings while it is still sliding in, stays open, and opens the settings once it has settled (issue 15979)', async ({
  page,
}) => {
  await openDesk(page, 1710, 985, () => routeDeskSettings(page));
  await openGearMenuHeldAtStartOfSlide(page);
  const settings = page.getByTestId('perps-menu-settings');
  const moving = await settings.boundingBox();
  await expect(settings.click({ timeout: 1000 })).rejects.toThrow(/intercepts pointer events/);

  await page.mouse.move(moving.x + moving.width / 2, moving.y + moving.height / 2);
  await page.mouse.down();
  await page.evaluate(() => globalThis.finishSlide());
  await page.mouse.up();
  await expect(settings).toBeVisible();
  expect((await settings.boundingBox()).y).toBeGreaterThan(moving.y + moving.height / 2);

  await settings.click();
  await expect(page.getByTestId('perps-settings-display')).toBeVisible();
});
