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
  const out = (window.__taps = []);
  const at = () => Math.round(performance.now());
  const name = (el) => (el && el.nodeType === 1 ? `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 24)}[${(el.textContent ?? '').slice(0, 18)}]${el.isConnected ? '' : 'GONE'}` : String(el && el.nodeName));
  const go = () => [...document.querySelectorAll('.sh.on:not(.under) .go')].at(-1) ?? null;
  const ids = new WeakMap();
  let n = 0;
  const id = (el) => (el ? (ids.has(el) || ids.set(el, ++n), ids.get(el)) : 0);
  const place = () => {
    const g = go(), r = g?.getBoundingClientRect(), s = g?.closest('.sh'), q = s?.getBoundingClientRect();
    return g ? `go#${id(g)}(${g.textContent}) y${r.top.toFixed(1)}-${r.bottom.toFixed(1)} sheet y${q.top.toFixed(1)}-${q.bottom.toFixed(1)} still:${'still' in s.dataset} ${getComputedStyle(s).transform.slice(0, 44)}` : 'no go';
  };
  let last = null;
  const see = (e) => {
    const t = e.touches?.[0] ?? e.changedTouches?.[0] ?? e;
    last = { x: t.clientX, y: t.clientY };
    out.push(`${at()} ${e.type} ts${Math.round(e.timeStamp)} (${Math.round(t.clientX)},${Math.round(t.clientY)}) on ${name(e.target)} | under ${name(document.elementFromPoint(t.clientX, t.clientY))} | ${place()}`);
    if (e.type === 'pointerdown') {
      const from = performance.now();
      const step = () => {
        out.push(`${at()}   frame ${place()} | under ${name(document.elementFromPoint(last.x, last.y))}`);
        if (performance.now() - from < 700) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  };
  for (const k of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click'])
    addEventListener(k, see, { capture: true, passive: true });
  for (const k of ['pointerdown', 'touchstart', 'touchend', 'mousedown'])
    addEventListener(k, (e) => e.defaultPrevented && out.push(`${at()}   ${e.type} was prevented`), { passive: true });
};
for (let n = 1; n <= 14; n++)
  test(`look ${n}`, async ({ page }) => {
    test.setTimeout(170_000);
    page.setDefaultTimeout(30_000);
    const lines = [];
    const from = Date.now();
    const say = (words) => lines.push(`${Date.now() - from} ${words}`);
    page.on('console', (m) => (/LOOK/.test(m.text()) ? say(m.text()) : undefined));
    page.on('request', (r) => (r.method() === 'POST' && /venue/.test(r.url()) ? say(`-> ${new URL(r.url()).pathname}`) : undefined));
    page.on('requestfailed', (r) => (/venue/.test(r.url()) ? say(`failed ${r.method()} ${new URL(r.url()).pathname} ${r.failure()?.errorText}`) : undefined));
    page.on('pageerror', (e) => say(`error ${e.message}`));
    const { privateKey } = await wallet('BTC-PERP');
    const { chainId } = await venueInfo();
    await installTestWallet(page, { privateKey, chainId });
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
    let lost = 0;
    const press = async (sheet, until) => {
      const names = ['Open your wallet', 'Allow trading', 'Agree to the fee', 'Allow stops'];
      for (let i = 0; i < 8; i++) {
        let choice = null;
        await expect
          .poll(async () => {
            if ((await until.isVisible()) && (await until.isEnabled())) return (choice = 'ready');
            for (const name of names) {
              const step = button(sheet, name);
              if ((await step.isVisible()) && (await step.isEnabled())) return (choice = name);
            }
            return null;
          }, { timeout: 30_000 })
          .not.toBeNull();
        if (choice === 'ready') return;
        await page.evaluate(() => window.__taps.splice(0));
        say(`tap ${choice}`);
        await button(sheet, choice).tap({ timeout: 5000 });
        say(`tapped ${choice}`);
        const gone = await expect(button(sheet, choice)).toBeHidden({ timeout: 4000 }).then(() => true, () => false);
        const seen = await page.evaluate(() => window.__taps.slice());
        const clicked = seen.some((one) => / click /.test(one));
        if (!clicked || !gone) {
          lost += 1;
          console.log(`LOST look ${n} "${choice}" clicked:${clicked} gone:${gone}\n${lines.slice(-14).join('\n')}\n${seen.slice(0, 40).join('\n')}`);
        } else console.log(`FINE look ${n} "${choice}"\n${seen.filter((one) => !/ frame /.test(one)).join('\n')}`);
      }
    };
    const review = button(page, 'Review');
    await press(page.getByRole('dialog', { name: 'Short Bitcoin', exact: true }), review);
    await review.tap();
    await press(page.getByRole('dialog', { name: 'Short BTC', exact: true }), button(page, /^Hold to short BTC$/i));
    console.log(`DONE look ${n} lost ${lost}`);
  });
