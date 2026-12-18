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

      const dock = page.getByRole('navigation', { name: 'Main', exact: true });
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

const VISITOR_ROOMS_BEHIND_A_SHEET_AND_ON_THEIR_OWN = ['/register', '/markets'];
for (const phone of PHONES) {
  for (const path of VISITOR_ROOMS_BEHIND_A_SHEET_AND_ON_THEIR_OWN) {
    test(`${path} signed out at ${phone.width}x${phone.height}: nothing in the top bar overlaps and each of its words is on one line`, async ({
      page,
    }) => {
      await page.setViewportSize(phone);
      await prepareDemoPage(page, {
        signedIn: false,
        node: node.url,
        refusal: { code: 'visitor_bar_fit.no_answer', message: 'The demo world has no answer for this call.' },
      });
      await page.goto(path);
      const bar = page.locator('header.app-topbar-p');
      const signUpFoundByWordsSinceTheBarBehindASheetIsInert = bar.locator('a', { hasText: 'Sign up' });
      await expect(signUpFoundByWordsSinceTheBarBehindASheetIsInert).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const parts = await bar.evaluate((header) =>
        [...header.children]
          .filter((el) => el.getBoundingClientRect().width > 0)
          .map((el) => {
            const b = el.getBoundingClientRect();
            const name = (el.getAttribute('aria-label') || el.querySelector('input')?.placeholder || el.textContent || el.tagName)
              .trim()
              .replace(/\s+/g, ' ');
            const words = [...el.querySelectorAll('*'), el].flatMap((node) =>
              [...node.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()),
            );
            const linesPerWord = words.map((text) => {
              const range = document.createRange();
              range.selectNodeContents(text);
              return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
            });
            const field = el.querySelector('input');
            const shown = field && getComputedStyle(field).opacity !== '0';
            const pen = document.createElement('canvas').getContext('2d');
            if (shown) pen.font = getComputedStyle(field).font;
            const wordCutShort = shown ? pen.measureText(field.value || field.placeholder).width > field.clientWidth + 1 : false;
            return {
              name,
              left: b.left,
              right: b.right,
              top: b.top,
              bottom: b.bottom,
              lines: Math.max(0, ...linesPerWord),
              clipped: wordCutShort,
            };
          }),
      );
      const overlaps = [];
      for (let i = 0; i < parts.length; i += 1)
        for (let j = i + 1; j < parts.length; j += 1) {
          const [a, b] = [parts[i], parts[j]];
          if (a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1)
            overlaps.push(`${a.name} over ${b.name}`);
        }
      const faults = [
        ...overlaps,
        ...parts.filter((p) => p.lines > 1).map((p) => `${p.name} on ${p.lines} lines`),
        ...parts.filter((p) => p.clipped).map((p) => `${p.name} cut short`),
      ];
      expect(faults, 'parts of the bar that overlap, break over lines or are cut short').toEqual([]);
      const edge = await page.evaluate(() => document.documentElement.clientWidth);
      expect(Math.max(...parts.map((p) => p.right)), 'the bar runs past the screen').toBeLessThanOrEqual(edge + 1);
    });
  }
}

test('/helpdetail at 390x844: the first panel starts where the phone bar ends', async ({ page }) => {
  await page.setViewportSize(PHONES[0]);
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'help_article_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/helpdetail?id=kb-deposit-trading');
  const panel = page.locator('[data-room="help"] .app-panel').first();
  await expect(panel).toBeVisible();
  await expect(page.locator('[data-room="help"] [aria-busy="true"]')).toHaveCount(0);
  const barEnd = await page.locator('header.app-topbar-p').evaluate((el) => el.getBoundingClientRect().bottom);
  const top = (await panel.boundingBox()).y;
  expect(Math.abs(top - barEnd), `the first panel starts at ${top}, the phone bar ends at ${barEnd}`).toBeLessThanOrEqual(SLACK);
});

const barParts = (page) =>
  page.evaluate(() => {
    const shown = (el) => el && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden';
    const first = (selector) => [...document.querySelectorAll(selector)].find(shown) ?? null;
    const tabs = first('nav[aria-label="Main"].app-tabbar');
    const tab = tabs?.querySelector('a');
    const look = (el) => {
      if (!el) return null;
      const s = getComputedStyle(el);
      return {
        font: s.fontSize,
        weight: s.fontWeight,
        radius: s.borderRadius,
        border: s.borderTopWidth,
        height: Math.round(el.getBoundingClientRect().height),
      };
    };
    const bell = first('header button[aria-label^="Notifications"]');
    const account = first('header button[aria-label="Account menu"]');
    const signIn = first('header a[href^="/login"]');
    return {
      tabs: look(tabs),
      tab: look(tab),
      bell: bell ? [...(bell.querySelector('svg')?.classList ?? [])].filter((c) => c.startsWith('lucide')).join(' ') : null,
      account: account
        ? account.className
            .split(' ')
            .filter((c) => c === 'app-avatar' || c === 'tb-icon-button')
            .join(' ')
        : null,
      signIn: signIn?.textContent.trim() ?? null,
      signInKind: signIn?.className ?? null,
    };
  });
for (const signedIn of [true, false]) {
  for (const size of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    test(`/trade ${signedIn ? 'signed in' : 'signed out'} at ${size.width}x${size.height}: the bell, the account, the sign-in words and the tab bar are Home's`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await prepareDemoPage(page, {
        signedIn,
        node: node.url,
        refusal: { code: 'app_bars_alike.no_answer', message: 'The demo world has no answer for this call.' },
      });
      const seen = {};
      for (const path of ['/home', '/trade']) {
        await page.goto(path);
        await expect(page.getByRole('banner').first()).toBeVisible();
        if (signedIn) await expect(page.locator('header button[aria-label="Account menu"]').first()).toBeAttached();
        else await expect(page.locator('header a[href^="/login"]').first()).toBeAttached();
        await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
        seen[path] = await barParts(page);
      }
      if (signedIn) {
        expect(seen['/home'].bell, "Home's bell").toBe('lucide lucide-bell');
        expect(seen['/home'].account, "Home's account key").toBe('app-avatar');
        expect(Boolean(seen['/home'].tabs), "Home's tab bar below 1024px only").toBe(size.width < 1024);
      } else expect(seen['/home'].signIn, "Home's sign-in words").toBe('Sign in');
      expect(seen['/trade'], "/trade's bar parts against Home's").toEqual(seen['/home']);
    });
  }
}

for (const phone of PHONES) {
  for (const path of ['/home', '/notifications', '/help']) {
    test(`${path} at ${phone.width}x${phone.height}: every key in the phone bar takes a 44 px tap`, async ({ page }) => {
      await page.setViewportSize(phone);
      await prepareDemoPage(page, {
        signedIn: true,
        node: node.url,
        refusal: { code: 'phone_bar_taps.no_answer', message: 'The demo world has no answer for this call.' },
      });
      await page.goto(path);
      await connectDemoWallet(page, { signedIn: true });
      await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
      await expect(page.locator('header.app-topbar-p button[aria-label^="Notifications"]')).toBeVisible();
      const taps = await page.locator('header.app-topbar-p').evaluate((bar) => {
        const keys = [...bar.querySelectorAll('a, button, [role="button"]')].filter((el) => el.getBoundingClientRect().width > 0);
        return keys.map((el) => {
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const reach = (dx, dy) => {
            let d = 0;
            while (d < 40) {
              const t = document.elementFromPoint(cx + dx * (d + 1), cy + dy * (d + 1));
              if (!t || !el.contains(t)) break;
              d++;
            }
            return d;
          };
          const name = el.getAttribute('aria-label') ?? el.textContent.trim();
          return `${name} ${reach(-1, 0) + reach(1, 0) + 1}x${reach(0, -1) + reach(0, 1) + 1}`;
        });
      });
      expect(taps.length, 'keys in the phone bar').toBeGreaterThan(0);
      const short = taps.filter((t) =>
        t
          .split(' ')
          .at(-1)
          .split('x')
          .some((n) => Number(n) < 44),
      );
      expect(short, `phone bar keys under 44 px: ${taps.join(', ')}`).toEqual([]);
    });
  }
}
