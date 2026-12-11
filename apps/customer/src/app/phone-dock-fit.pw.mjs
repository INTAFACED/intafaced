import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage, startDemoNode } from '../../tests/demo-world/page.mjs';

const PHONES = [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
];
const MENUS = [
  { path: '/home', key: 'Account menu' },
  { path: '/money', key: 'Account menu' },
  { path: '/trade', key: 'Account menu' },
];
const SLACK = 1;

let node;
test.beforeAll(async () => {
  node = await startDemoNode();
});
test.afterAll(async () => {
  await node?.close();
});

for (const phone of PHONES) {
  for (const { path, key } of MENUS) {
    test(`${path} at ${phone.width}x${phone.height}: every control in the ${key} is clear of the bottom dock`, async ({ page }) => {
      await page.setViewportSize(phone);
      await prepareDemoPage(page, {
        signedIn: true,
        node: node.url,
        refusal: { code: 'phone_dock_fit.no_answer', message: 'The demo world has no answer for this call.' },
      });
      await page.goto(path);
      await connectDemoWallet(page, { signedIn: true });
      await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

      const dock = page.getByRole('navigation', { name: 'Customer doors on phone', exact: true });
      await expect(dock).toBeVisible();
      const opener = page.getByRole('banner').getByRole('button', { name: key, exact: true });
      await opener.click();
      await expect(opener).toHaveAttribute('aria-expanded', 'true');
      const menu = page.locator(`[id="${await opener.getAttribute('aria-controls')}"]`);
      await expect(menu).toBeVisible();

      const dockTop = (await dock.boundingBox()).y;
      const menuBox = await menu.boundingBox();
      expect(menuBox.y + menuBox.height, `the ${key} runs under the bottom dock (dock top ${dockTop})`).toBeLessThanOrEqual(
        dockTop + SLACK,
      );

      const controls = menu.locator('a[href], button, input, select, textarea, [role="radio"], [role="switch"], [role="tab"]');
      const count = await controls.count();
      expect(count, `the ${key} holds controls`).toBeGreaterThan(0);
      const hidden = [];
      for (let i = 0; i < count; i += 1) {
        const control = controls.nth(i);
        if (!(await control.isVisible())) continue;
        await control.scrollIntoViewIfNeeded();
        const reached = await control.evaluate((el) => {
          const b = el.getBoundingClientRect();
          const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          if (at && (at === el || el.contains(at) || at.contains(el))) return null;
          const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ');
          return `${name || el.tagName} (under ${at?.closest('[aria-label]')?.getAttribute('aria-label') ?? at?.tagName ?? 'nothing'})`;
        });
        if (reached) hidden.push(reached);
      }
      expect(hidden, `controls in the ${key} a tap cannot reach`).toEqual([]);
    });
  }
}

const ROOMS = ['/home', '/trade', '/coin/HYPE', '/trade/spot/PURR-USDC', '/charts', '/trade/screener'];
for (const path of ROOMS) {
  test(`${path} from 1024 px wide: the bell and the account menu are in view and the page does not scroll sideways`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'top_bar_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto(path);
    const bar = page.getByRole('banner').first();
    await expect(bar.getByRole('button', { name: 'Account menu', exact: true })).toBeVisible();
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const over = [];
    for (let width = 1024; width <= 1440; width += 8) {
      await page.setViewportSize({ width, height: 768 });
      const seen = await page.evaluate(() => {
        const edge = document.documentElement.clientWidth;
        const keys = [...document.querySelectorAll('header button')].filter((el) =>
          /^(Account menu|Notifications)/.test(el.getAttribute('aria-label') ?? ''),
        );
        return { edge, page: document.documentElement.scrollWidth, keys: keys.map((el) => Math.ceil(el.getBoundingClientRect().right)) };
      });
      expect(seen.keys, `the bell and the account menu at ${width} px`).toHaveLength(2);
      if (Math.max(seen.page, ...seen.keys) > seen.edge) over.push({ width, ...seen });
    }
    expect(over, 'widths where the page or the bar is wider than the window').toEqual([]);
  });
}
