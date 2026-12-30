// World: book, restart
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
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
const run = nextVenue('phone-probe-c');

// Catches: an amount typed while the sheet is still coming up is lost.
test('an amount typed into a short as it opens stays there c', async ({ page, browser }) => {
  test.setTimeout(400_000);
  page.setDefaultTimeout(30_000);
  const { privateKey } = await wallet('BTC-PERP');
  const { chainId } = await venueInfo();
  const { listed } = run.read();
  await signIn(page, listed, '/verification');
  let storageState = await page.context().storageState();
  await page.close();
  const lost = [];
  const until = Date.now() + 200_000;
  let n = 0;
  for (; Date.now() < until && lost.length < 4; n++) {
    // Another machine load for each: none, as many as there are cores, twice as many.
    const load = Array.from({ length: (n % 3) * cpus().length }, () => spawn(process.execPath, ['-e', 'for(;;);']));
    const context = await browser.newContext({
      ...phone,
      viewport: { width: 393, height: 852 },
      storageState,
      baseURL: new URL(process.env.PROBE_BASE ?? 'http://127.0.0.1:3210').href,
    });
    try {
      const one = await context.newPage();
      one.setDefaultTimeout(30_000);
      await installTestWallet(one, { privateKey, chainId });
      await one.addInitScript(() => {
        const log = (window.__log = []);
        const name = (e) =>
          !e || !e.tagName ? String(e && e.nodeName) : e.tagName + '.' + (e.getAttribute('aria-label') || String(e.className)).slice(0, 40);
        const put = (what, more = '') => {
          if (log.length < 9000) log.push(`${performance.now().toFixed(1)} ${what} ${more}`);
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

      await one.goto('/home');
      await expectFront(one, 'next');
      await expect(namedAccount(one, listed.handle)).toBeVisible({ timeout: 30_000 });
      await one.reload();
      await expect(namedAccount(one, listed.handle)).toBeVisible({ timeout: 30_000 });
      await coin(one);
      await button(one, 'Short').tap({ timeout: 30_000 });
      const worth = one.getByRole('textbox', { name: /^Worth/ });
      const how = n % 4 ? 'typed at once' : 'cursor first';
      let took = null;
      if (n % 4) {
        await worth.fill('600');
        await one.getByRole('textbox', { name: 'Auto-close, a price' }).fill('62000');
        await one.getByRole('textbox', { name: 'Target, a price' }).fill('57000');
      } else {
        await worth.focus();
        // What takes the cursor away again within the first seconds, with nobody touching anything.
        took = await expect(worth)
          .not.toBeFocused({ timeout: 2500 })
          .then(
            () => 'the cursor',
            () => null,
          );
        await one.keyboard.insertText('600');
      }
      const came = await one
        .getByRole('dialog', { name: 'Short Bitcoin', exact: true })
        .getByRole('button', { name: /^(Choose your wallet|Open your wallet|Allow trading)/ })
        .waitFor({ timeout: 8000 })
        .then(
          () => true,
          () => false,
        );
      const last = await worth.inputValue();
      if (took || !came || last !== '600') {
        lost.push(n);
        const log = await one.evaluate(() => window.__log.slice(-120));
        console.log(
          `LOST try ${n}, load ${load.length}, ${how}: took ${took}, at the end "${last}", wallet asked ${came}\n${log.join('\n')}`,
        );
      } else if (n < 2) console.log(`KEPT try ${n}, ${how}\n${(await one.evaluate(() => window.__log.slice(-40))).join('\n')}`);
    } finally {
      for (const p of load) p.kill('SIGKILL');
      // A login is renewed at every opening and the one before it ends.
      storageState = await context.storageState();
      await context.close();
    }
  }
  console.log(`TRIED ${n}, LOST ${lost.length}`);
  expect(lost).toEqual([]);
});
