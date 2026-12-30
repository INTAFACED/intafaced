// World: book, restart
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo } from './venue.mjs';
import { button, coin } from './next-phone.mjs';
import { namedAccount } from './next-phone-wallet.mjs';
import { expectFront } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';

const phone = devices['iPhone 15'];
test.use({ ...phone, viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone-probe-f');

// Catches: an amount typed while the sheet is still coming up is lost.
test('an amount typed into a short as it opens stays there f', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey } = await wallet('BTC-PERP');
  const { chainId } = await venueInfo();
  await installTestWallet(page, { privateKey, chainId });
  const { listed } = run.read();
  await page.addInitScript(() => {
    const log = (window.__log = []);
    const name = (e) =>
      !e || !e.tagName ? String(e && e.nodeName) : e.tagName + '.' + (e.getAttribute('aria-label') || String(e.className)).slice(0, 40);
    const put = (what, more = '') => {
      if (log.length < 4000) log.push(`${performance.now().toFixed(1)} ${what} ${more}`);
    };
    for (const k of ['focus', 'blur']) {
      const was = HTMLElement.prototype[k];
      HTMLElement.prototype[k] = function (...a) {
        put(
          'call ' + k,
          name(this) +
            ' | ' +
            String(new Error().stack)
              .split('\n')
              .slice(1, 5)
              .join(' < ')
              .replace(/https?:\/\/[^/]+/g, ''),
        );
        return was.apply(this, a);
      };
    }
    for (const k of ['focusin', 'focusout', 'beforeinput', 'input', 'touchstart', 'touchend', 'pointerdown', 'mousedown', 'click'])
      addEventListener(
        k,
        (e) =>
          put(
            k,
            name(e.target) +
              (e.target && 'value' in e.target ? ` value=${e.target.value}` : '') +
              (e.relatedTarget ? ' rel ' + name(e.relatedTarget) : ''),
          ),
        true,
      );
    addEventListener('error', (e) => put('error', e.message));
    new MutationObserver((all) => {
      for (const m of all) {
        for (const n of m.addedNodes)
          if (n.nodeType === 1 && n.matches('.sh,.sh *') && (n.matches('.sh') || n.querySelector('input'))) put('added', name(n));
        for (const n of m.removedNodes)
          if (n.nodeType === 1 && (n.matches('.sh,input') || n.querySelector('input'))) put('removed', name(n));
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await signIn(page, listed, '/verification');
  await page.goto('/home');
  await expectFront(page, 'next');
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  const lost = [];
  const until = Date.now() + 150_000;
  let n = 0;
  for (; Date.now() < until && lost.length < 4; n++) {
    await coin(page);
    const busy = n % 3;
    // A slow phone: the page's own thread is taken for a while, again and again.
    if (busy)
      await page.evaluate((ms) => {
        setInterval(() => {
          const t = performance.now();
          while (performance.now() - t < ms);
        }, ms + 15);
      }, busy * 45);
    await button(page, 'Short').tap({ timeout: 30_000 });
    const field = (name) => page.getByRole('textbox', { name });
    await field(/^Worth/).fill('600');
    const first = await field(/^Worth/).inputValue();
    await field('Auto-close, a price').fill('62000');
    const second = await field(/^Worth/).inputValue();
    await field('Target, a price').fill('57000');
    await field('Target, a price').blur();
    // What an amount brings: the button that asks for the wallet. Without one the sheet stands still.
    const came = await page
      .getByRole('dialog', { name: 'Short Bitcoin', exact: true })
      .getByRole('button', { name: /^(Choose your wallet|Open your wallet|Allow trading)/ })
      .waitFor({ timeout: 4000 })
      .then(
        () => true,
        () => false,
      );
    const last = await field(/^Worth/).inputValue();
    if (!came || first !== '600' || second !== '600' || last !== '600') {
      const log = await page.evaluate(() => window.__log.slice(-90));
      lost.push(n);
      console.log(
        `LOST try ${n} busy ${busy}: right after "${first}", after the next field "${second}", at the end "${last}", wallet asked ${came}\n${log.join('\n')}`,
      );
    }
  }
  console.log(`TRIED ${n}, LOST ${lost.length}`);
  expect(lost).toEqual([]);
});
