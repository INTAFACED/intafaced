import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The what's-new list in the top bar (issue 12944). At 1440x900 its key beside the bell carries a dot; the list opens
// dated and newest first, whole inside the window with no entry's words cut; after a reload the dot has gone. At 390x844
// the key sits in the bar's menu, so the menu's key carries the dot too; the list opens inside the window, with nothing to
// scroll sideways in it or on the page.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: the what's-new key shows a dot, opens its list whole, and has no dot after a reload`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const phone = width < 1024;
    const news = page.getByTestId('perps-news-key');
    const more = page.getByTestId('perps-bar-more');
    if (phone) {
      await expect(more).toHaveClass(/\bhas-dot\b/);
      await more.click();
    }
    await expect(news).toBeVisible();
    await expect(news).toHaveClass(/\bhas-dot\b/);
    await expect(news).toHaveAccessibleName('What’s new, unread');
    // The dot is drawn: the key's ::after is a box of its own, in a colour.
    const dot = await news.evaluate((key) => {
      const after = getComputedStyle(key, '::after');
      return { content: after.content, width: parseFloat(after.width), background: after.backgroundColor };
    });
    expect(dot.content, JSON.stringify(dot)).not.toBe('none');
    expect(dot.width, JSON.stringify(dot)).toBeGreaterThan(0);
    expect(dot.background, JSON.stringify(dot)).not.toBe('rgba(0, 0, 0, 0)');
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/news-dot-${width}.png` });

    await news.click();
    const list = page.getByTestId('perps-news');
    await expect(list).toBeVisible();
    await expect(list.getByRole('heading', { name: 'What’s new on the desk' })).toBeVisible();
    await expect(list.locator('li').first()).toContainText('Dec 4, 2026');
    await expect(list.locator('li').first()).toContainText('The desk opens on its chart');
    await expect(news).not.toHaveClass(/\bhas-dot\b/);
    if (phone) await expect(more).not.toHaveClass(/\bhas-dot\b/);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/news-${width}.png` });

    const fit = await list.evaluate((box) => {
      const r = box.getBoundingClientRect();
      const cut = [...box.querySelectorAll('time, h2, h3, p')]
        .filter((el) => el.scrollWidth > el.clientWidth + 0.5)
        .map((el) => el.textContent);
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        sideways: box.scrollWidth - box.clientWidth,
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        cut,
        window: { width: innerWidth, height: innerHeight },
      };
    });
    expect(fit.left, JSON.stringify(fit)).toBeGreaterThanOrEqual(-0.5);
    expect(fit.right, JSON.stringify(fit)).toBeLessThanOrEqual(width + 0.5);
    expect(fit.top, JSON.stringify(fit)).toBeGreaterThanOrEqual(-0.5);
    expect(fit.bottom, JSON.stringify(fit)).toBeLessThanOrEqual(height + 0.5);
    expect(fit.sideways, `the list scrolls sideways: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(0);
    expect(fit.page, `the page scrolls sideways: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(0);
    expect(fit.cut, `words cut in the list: ${JSON.stringify(fit)}`).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();

    await page.reload();
    await connectDemoWallet(page, { signedIn: true });
    if (phone) {
      await expect(more).toBeVisible();
      await expect(more).not.toHaveClass(/\bhas-dot\b/);
      await more.click();
    }
    await expect(news).toBeVisible();
    await expect(news).not.toHaveClass(/\bhas-dot\b/);
    await expect(news).toHaveAccessibleName('What’s new');
  });
}
