import { openDesk, routeDeskAlerts, routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;
const FLOATS =
  '[role="dialog"], [role="menu"], [role="listbox"], [role="alertdialog"], dialog[open], .lo-panel, .lt-menu, .lt-pop, .lt-tip, .lo-menu';

const floats = (page) =>
  page.evaluate((selector) => {
    const all = [...document.querySelectorAll(selector)].filter((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && ['fixed', 'absolute'].includes(s.position);
    });
    return all.map((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return {
        id: (el.dataset.testid ?? el.id ?? '') + '|' + el.className,
        role: el.getAttribute('role') ?? el.tagName,
        name: el.getAttribute('aria-label') ?? '',
        box: [r.left, r.top, r.right, r.bottom].map(Math.round),
        out: r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight,
        bg: s.backgroundColor,
        img: s.backgroundImage.slice(0, 60),
        blur: s.backdropFilter,
        radius: s.borderRadius,
        border: s.border,
        shadow: s.boxShadow.slice(0, 90),
        font: `${s.fontFamily.slice(0, 24)} ${s.fontSize}`,
        cutX: el.scrollWidth > el.clientWidth + 1,
      };
    });
  }, FLOATS);

for (const [w, h] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
]) {
  for (const layout of w === 5120 ? ['trade'] : []) {
    test(`look ${w} keys ${layout}`, async ({ page }) => {
      test.setTimeout(420_000);
      const rows = [];
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
      await openDesk(
        page,
        w,
        h,
        async () => {
          await routeDeskSettings(page);
          await routeDeskAlerts(page);
        },
        `/trade/futures?layout=${layout}`,
      );
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${dir}/a-${layout}-${w}.jpg`, type: 'jpeg', quality: 82 });
      const count = await page.locator('main button[aria-expanded="false"]:visible, main button[aria-haspopup]:visible').count();
      for (let i = 0; i < count; i++) {
        const key = page.locator('main button[aria-expanded="false"]:visible, main button[aria-haspopup]:visible').nth(i);
        if (!(await key.count())) break;
        const name = ((await key.getAttribute('aria-label')) ?? (await key.innerText().catch(() => ''))).trim().replace(/\s+/g, ' ');
        const before = (await floats(page)).map((f) => f.id);
        if (await key.isDisabled()) {
          rows.push({ i, name, disabled: true });
          continue;
        }
        const at = await key.boundingBox();
        await key.focus();
        try {
          await key.click({ timeout: 3000 });
        } catch (e) {
          rows.push({ i, name, failed: String(e).slice(0, 160) });
          continue;
        }
        await page.waitForTimeout(450);
        const now = (await floats(page)).filter((f) => !before.includes(f.id));
        const slug = `${w}-${layout}-${String(i).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}`;
        if (now.length) await page.screenshot({ path: `${dir}/k-${slug}.jpg`, type: 'jpeg', quality: 82 });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(250);
        const left = (await floats(page)).filter((f) => !before.includes(f.id)).map((f) => f.id);
        const focus = await page.evaluate(
          () =>
            document.activeElement?.getAttribute('aria-label') ??
            document.activeElement?.textContent?.slice(0, 40) ??
            document.activeElement?.tagName,
        );
        rows.push({ i, name, key: at && [at.x, at.y, at.x + at.width, at.y + at.height].map(Math.round), opened: now, stays: left, focus });
        if (left.length) {
          await page.keyboard.press('Escape');
          await page.mouse.click(3, h - 3);
          await page.waitForTimeout(200);
        }
      }
      writeFileSync(`${dir}/keys-${layout}-${w}.json`, JSON.stringify({ rows, errors }, null, 1));
    });
  }

  test(`look ${w} settings`, async ({ page }) => {
    test.setTimeout(240_000);
    await openDesk(
      page,
      w,
      h,
      async () => {
        await routeDeskSettings(page);
        await routeDeskAlerts(page);
      },
      '/trade/futures?layout=trade',
    );
    await page.waitForTimeout(1000);
    await page.keyboard.press(',');
    await page.getByTestId('perps-settings').waitFor();
    for (const id of [
      'display',
      'orders',
      'daily-loss',
      'chart-display',
      'chart-price',
      'chart-data',
      'chart-trading',
      'social-privacy',
      'social-account',
      'reset',
    ]) {
      const tab = page.getByTestId(`perps-settings-tab-${id}`);
      if (!(await tab.count())) continue;
      await tab.click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${dir}/s-${w}-${id}.jpg`, type: 'jpeg', quality: 82 });
      await page.locator('.lo-settings-content').evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await page.screenshot({ path: `${dir}/s-${w}-${id}-end.jpg`, type: 'jpeg', quality: 82 });
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+/');
    for (const id of ['general', 'trading', 'chart']) {
      await page.getByTestId(`perps-shortcuts-tab-${id}`).click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${dir}/t-${w}-${id}.jpg`, type: 'jpeg', quality: 82 });
    }
    await page.keyboard.press('Escape');
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-connect-device').click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}/t-${w}-connect.jpg`, type: 'jpeg', quality: 82 });
  });

  for (const layout of ['trade'])
    test(`look ${w} signed out ${layout}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await prepareDemoPage(page, { signedIn: false, node: node.url, refusal: { code: 'perps_fit.no_answer', message: 'No answer.' } });
      await page.goto(`/trade/futures?layout=${layout}`);
      await page.waitForTimeout(2500);
      await page.screenshot({ path: `${dir}/o-${layout}-${w}.jpg`, type: 'jpeg', quality: 82 });
      const words = await page.evaluate(() => document.querySelector('main')?.innerText ?? '');
      writeFileSync(`${dir}/o-${layout}-${w}.txt`, words);
    });

  test(`look ${w} refused`, async ({ page }) => {
    await openDesk(
      page,
      w,
      h,
      async () => {
        await page.route(
          /\/api\/(v1\/venue\/(markets|tickers|candles|book|trades|account|positions|orders|fills|best-prices)|identity|notify)/,
          (route) =>
            route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ code: 'venue.unavailable', message: 'down' }),
            }),
        );
      },
      '/trade/futures?layout=trade',
    );
    await page.waitForTimeout(3500);
    await page.screenshot({ path: `${dir}/r-trade-${w}.jpg`, type: 'jpeg', quality: 82 });
    writeFileSync(`${dir}/r-trade-${w}.txt`, await page.evaluate(() => document.querySelector('main')?.innerText ?? ''));
  });
}
