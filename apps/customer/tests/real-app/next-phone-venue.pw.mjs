// World: book, restart
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { CHAIN_ID, fundOnTestChain, testChain } from './dex.mjs';
import { chainUsd, mineBlocks } from './chain-node.mjs';
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { api, restartWithSetting, toUnits } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo, venueRecord } from './venue.mjs';
import { expectFront } from './next-front.mjs';
import { nextVenue, wallet, START, FRONT } from './next-venue.mjs';
import { afterClosing } from './next-balances.mjs';

const phone = devices['iPhone 15'];
test.use({ ...phone, viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const coin = async (page) => {
  await page.goto('/home');
  await expectFront(page, 'next');
  await expect(page.locator('html')).toHaveAttribute('data-phone', '');
  await button(page.getByRole('navigation', { name: 'Rooms' }), 'Markets').tap({ timeout: 30_000 });
  await button(page.getByRole('region', { name: 'Markets', exact: true }), /^(Bitcoin|BTC)\b/).tap({ timeout: 30_000 });
};

async function allow(sheet, until, asked) {
  const names = ['Open your wallet', 'Allow trading', 'Agree to the fee', 'Allow stops'];
  const next = async () => {
    if ((await until.isVisible()) && (await until.isEnabled())) return 'ready';
    for (const name of names) {
      const step = button(sheet, name);
      if (!asked.has(name) && (await step.isVisible()) && (await step.isEnabled())) return name;
    }
    return null;
  };
  for (let i = 0; i <= names.length; i++) {
    let choice = null;
    await expect
      .poll(async () => (choice = await next()), {
        timeout: 30_000,
        message: 'Only a new permission or the final action can follow a grant',
      })
      .not.toBeNull();
    if (choice === 'ready') return;
    const grant = button(sheet, choice);
    // A late reply may replace the prompt as it scrolls into view. Only count a tap that was delivered.
    try {
      await grant.tap({ timeout: 5000 });
      asked.add(choice);
    } catch (e) {
      if ((await grant.isVisible()) || (await next()) === null) throw e;
    }
  }
  throw new Error('trading permission did not settle');
}

const WATCH = () => {
  const out = (window.__taps = window.__taps ?? []);
  const id = new WeakMap();
  let n = 0;
  const name = (el) => {
    if (!el || el.nodeType !== 1) return String(el && el.nodeName);
    if (!id.has(el)) id.set(el, ++n);
    return `${el.tagName.toLowerCase()}#${id.get(el)}.${String(el.className).slice(0, 24)}`;
  };
  // Nothing here asks where anything stands: that would lay the page out and could hide what is looked for.
  for (const k of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click'])
    addEventListener(
      k,
      (e) => {
        const t = e.touches?.[0] ?? e.changedTouches?.[0] ?? e;
        out.push(`${Math.round(performance.now())} ${k} ts${Math.round(e.timeStamp)} (${Math.round(t.clientX)},${Math.round(t.clientY)}) ${name(e.target)}`);
      },
      { capture: true, passive: true },
    );
};
const names = ['Open your wallet', 'Allow trading', 'Agree to the fee', 'Allow stops'];
for (let n = 1; n <= 15; n++)
  test(`look ${n}`, async ({ page: first }) => {
    test.setTimeout(290_000);
    const from = Date.now();
    const { chainId } = await venueInfo();
    const { listed } = run.read();
    await signIn(first, listed, '/verification');
    const context = first.context();
    let page = first;
    for (let round = 1; Date.now() - from < 85_000; round++) {
      if (round > 1) {
        const old = page;
        page = await context.newPage();
        await old.close();
      }
      page.setDefaultTimeout(30_000);
      const posts = [];
      page.on('request', (r) => (r.method() === 'POST' && /venue/.test(r.url()) ? posts.push(new URL(r.url()).pathname.slice(14)) : undefined));
      const { privateKey } = await wallet('BTC-PERP');
      await installTestWallet(page, { privateKey, chainId });
      await page.addInitScript(WATCH);
      const mark = (words) => page.evaluate((w) => window.__taps.push(`${Math.round(performance.now())} == ${w}`), words).catch(() => {});
      await coin(page);
      await button(page, 'Short').tap({ timeout: 30_000 });
      const field = (name) => page.getByRole('textbox', { name });
      await field(/^Worth/).fill('600');
      await field('Stop, a price').fill('62000');
      await field('Target, a price').fill('57000');
      await field('Target, a price').blur();
      const asked = new Set();
      let lost = null;
      const allow = async (sheet, until) => {
        const next = async () => {
          if ((await until.isVisible()) && (await until.isEnabled())) return 'ready';
          for (const name of names) {
            const step = button(sheet, name);
            if (!asked.has(name) && (await step.isVisible()) && (await step.isEnabled())) return name;
          }
          return null;
        };
        for (let i = 0; i <= names.length; i++) {
          let choice = null;
          const came = await expect.poll(async () => (choice = await next()), { timeout: 12_000 }).not.toBeNull().then(() => true, () => false);
          if (!came) return void (lost = `after ${[...asked].at(-1)}`);
          if (choice === 'ready') return;
          const grant = button(sheet, choice);
          await mark(`tap ${choice}`);
          try {
            await grant.tap({ timeout: 5000 });
            await mark(`tapped ${choice}`);
            asked.add(choice);
          } catch (e) {
            await mark(`not tapped ${choice}: ${e.message.split('\n')[0]}`);
            if ((await grant.isVisible()) || (await next()) === null) return void (lost = `tap refused ${choice}`);
          }
        }
      };
      const review = button(page, 'Review');
      await allow(page.getByRole('dialog', { name: 'Short Bitcoin', exact: true }), review);
      if (!lost) {
        await mark('tap Review');
        await review.tap();
        await allow(page.getByRole('dialog', { name: 'Short BTC', exact: true }), button(page, /^Hold to short BTC$/i));
      }
      const all = await page.evaluate(() => window.__taps.slice());
      if (lost) console.log(`LOST look ${n}.${round} ${lost} posts ${posts.join(',')}\n${all.slice(-140).join('\n')}\nEND`);
      else console.log(`FINE look ${n}.${round} posts ${posts.join(',')}${round === 1 && n < 3 ? `\n${all.slice(-90).join('\n')}\nEND` : ''}`);
    }
  });
