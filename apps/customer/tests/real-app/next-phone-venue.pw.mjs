// World: book, restart
import { spawn } from 'node:child_process';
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
  const out = (window.__taps = []);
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
const PRESSES = 45;
for (let n = 1; n <= 8; n++)
  test(`look ${n}`, async ({ page }) => {
    test.setTimeout(290_000);
    page.setDefaultTimeout(30_000);
    const load = n % 2 ? [] : [1, 2, 3].map(() => spawn(process.execPath, ['-e', 'for(;;);'], { stdio: 'ignore' }));
    try {
      const lines = [];
      const from = Date.now();
      const say = (words) => lines.push(`${Date.now() - from} ${words}`);
      let posts = 0;
      page.on('console', (m) => (/LOOK/.test(m.text()) ? say(m.text()) : undefined));
      page.on('request', (r) => {
        if (r.method() !== 'POST' || !/venue/.test(r.url())) return;
        posts += 1;
        say(`-> ${new URL(r.url()).pathname}`);
      });
      page.on('requestfailed', (r) => (/venue/.test(r.url()) ? say(`failed ${r.method()} ${new URL(r.url()).pathname} ${r.failure()?.errorText}`) : undefined));
      page.on('pageerror', (e) => say(`error ${e.message}`));
      const { privateKey } = await wallet('BTC-PERP');
      const { chainId } = await venueInfo();
      const mine = await installTestWallet(page, { privateKey, chainId });
      await page.addInitScript(WATCH);
      const { listed } = run.read();
      await signIn(page, listed, '/verification');
      await coin(page);
      await button(page, 'Short').tap({ timeout: 30_000 });
      const field = (name) => page.getByRole('textbox', { name });
      await field(/^Worth/).fill('600');
      await field('Stop, a price').fill('62000');
      await field('Target, a price').fill('57000');
      await field('Target, a price').blur();
      const tally = {};
      /** One press of a button that asks the wallet, as the walk does it. True when a request left the page. */
      const press = async (sheet, name, i) => {
        const step = button(sheet, name);
        await expect.poll(async () => (await step.isVisible()) && (await step.isEnabled()), { timeout: 30_000 }).toBe(true);
        await page.evaluate(() => window.__taps.splice(0));
        const before = posts;
        say(`tap ${name}`);
        let slow = '';
        await step.tap({ timeout: 8000 }).catch((e) => (slow = e.message.split('\n').slice(0, 14).join(' / ')));
        say(`tapped ${name} ${slow}`);
        const went = await expect.poll(() => posts > before, { timeout: 3500 }).toBe(true).then(() => true, () => false);
        const of = (tally[name] ??= { pressed: 0, lost: 0, slow: 0 });
        of.pressed += 1;
        if (slow) of.slow += 1;
        else if (!went) {
          of.lost += 1;
          const seen = await page.evaluate(() => window.__taps.slice());
          console.log(`LOST look ${n} "${name}" press ${i} loaded:${load.length > 0}\n${lines.slice(-16).join('\n')}\n${seen.join('\n')}\nEND`);
        }
        return went;
      };
      const form = page.getByRole('dialog', { name: 'Short Bitcoin', exact: true });
      const opened = button(form, 'Open your wallet');
      await expect(opened).toBeVisible({ timeout: 30_000 });
      await opened.tap();
      for (let i = 1; i <= PRESSES; i++) {
        mine.rejectNext();
        await press(form, 'Agree to the fee', i);
      }
      const review = button(page, 'Review');
      for (let i = 0; i < 6 && !(await review.isVisible()); i++) {
        await press(form, 'Agree to the fee', `last ${i}`);
        await expect(review).toBeVisible({ timeout: 6000 }).catch(() => {});
      }
      const sure = page.getByRole('dialog', { name: 'Short BTC', exact: true });
      for (let i = 1; i <= PRESSES; i++) {
        await review.tap();
        mine.rejectNext();
        await press(sure, 'Allow trading', i);
        await button(sure, 'Close this page').tap();
        await expect(sure).toBeHidden();
        if (Date.now() - from > 255_000) break;
      }
      console.log(`DONE look ${n} loaded:${load.length > 0} ${JSON.stringify(tally)}`);
    } finally {
      for (const one of load) one.kill('SIGKILL');
    }
  });
