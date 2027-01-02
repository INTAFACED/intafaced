// World: book, restart
// Throwaway: who empties the amount (intafaced#23635). Never merged.
import { spawn } from 'node:child_process';
import { test, expect, devices } from './journey.mjs';
import { signOutBrowser } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo } from './venue.mjs';
import { button, coin, allow, inFull, openReview } from './next-phone.mjs';
import { namedAccount, openAtHome } from './next-phone-wallet.mjs';
import { expectFront, signInThere } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { coinsOnRecord } from './next-coins.mjs';

const phone = devices['iPhone 15'];
/** What React holds for the field: the props and the states of everything above it, up to the sheet. */
const inside = (el) => {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
  const out = [`DOM "${el.value}"`];
  const of = (f, w) => {
    for (let i = 0; f && i < 12; f = f.return, i++) {
      const states = [];
      for (let h = f.memoizedState; h && typeof h === 'object' && 'next' in h && states.length < 30; h = h.next)
        states.push(
          typeof h.memoizedState === 'string' || h.memoizedState === null ? JSON.stringify(h.memoizedState) : typeof h.memoizedState,
        );
      out.push(
        `${w} ${typeof f.type === 'string' ? f.type : (f.type?.name ?? '?')} value=${f.memoizedProps?.value} text=${f.memoizedProps?.text} lanes=${f.lanes}/${f.childLanes} ${states.join(',')}`,
      );
    }
  };
  of(el[key], 'now');
  of(el[key]?.alternate, 'other');
  return out.join('\n');
};
test.use({ ...phone, viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone-tryh');

// Catches a phone sale reducing a future or selling the whole coin balance instead of the quantity in the sheet.
test('try h types an amount many times', async ({ page }) => {
  test.setTimeout(1_100_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: (await venueInfo()).chainId });
  const { listed } = run.read();
  const broke = [];
  page.on('pageerror', (e) => broke.push(`the page broke: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && broke.push(`console: ${m.text().slice(0, 200)}`));
  await page.addInitScript(() => {
    const all = (window.__log = []);
    const put = (w) => all.push(`${Math.round(performance.now())} ${w}`) > 500 && all.shift();
    const name = (e) => `${e?.tagName ?? e}:${e?.getAttribute?.('aria-label') ?? ''}:${e?.dataset?.id ?? ''}`;
    const from = () =>
      (new Error().stack ?? '')
        .split('\n')
        .slice(2, 9)
        .map((l) => l.replace(/https?:\/\/[^/]+\//, '').slice(-70))
        .join(' < ');
    const { set, get } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(HTMLInputElement.prototype, 'value', {
      configurable: true,
      enumerable: true,
      get,
      set(v) {
        put(`SET ${name(this)} "${get.call(this)}" -> "${v}" ${from()}`);
        set.call(this, v);
      },
    });
    for (const k of ['focus', 'blur']) {
      const was = HTMLElement.prototype[k];
      HTMLElement.prototype[k] = function (...a) {
        put(`${k}() ${name(this)} while on ${name(document.activeElement)} ${from()}`);
        return was.apply(this, a);
      };
    }
    for (const k of ['focusin', 'focusout', 'beforeinput', 'input', 'change', 'click', 'touchstart', 'pointerdown'])
      addEventListener(k, (e) => put(`${k} ${name(e.target)} "${e.target?.value ?? ''}"`), true);
    const walk = (nodes, w) => {
      for (const n of nodes)
        if (n.nodeType === 1)
          for (const x of [n, ...n.querySelectorAll('input,[role=dialog],.f-tabs,.broken')])
            if (x.matches('input,[role=dialog],.f-tabs,.broken')) put(`${w} ${name(x)} ${x.className}`);
    };
    new MutationObserver((cs) => {
      for (const c of cs) {
        walk(c.removedNodes, 'gone');
        walk(c.addedNodes, 'came');
      }
    }).observe(document, { childList: true, subtree: true });
  });
  // The first visit, in a browser that was never here. Keep what it remembers and expire just the session.
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await signInThere(page, listed);
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await signOutBrowser(page.context());
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await signInThere(page, listed);
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await openAtHome(page);
  await coinsOnRecord(
    page,
    owner,
    async (buy, typed) => {
      if (!buy) {
        const bad = [];
        const since = Date.now();
        let tries = 0,
          loads = 0,
          stops = 0;
        const bitcoin = page.getByRole('dialog', { name: 'Bitcoin', exact: true });
        while (Date.now() - since < 840_000 && bad.length < 5) {
          const load = loads++ % 2 ? Array.from({ length: 2 + (loads % 9) }, () => spawn(process.execPath, ['-e', 'for(;;);'])) : [];
          try {
            broke.length = 0;
            await coin(page);
            const stands = [
              null,
              button(bitcoin, 'Candles'),
              bitcoin.getByText('What it is', { exact: true }),
              bitcoin.getByText(/^\$[1-9]/).last(),
            ][loads % 4];
            if (stands) await expect(stands).toBeVisible();
            const first = [
              ['Sell', /^You sell/, '0.001'],
              ['Short', /^(Worth|Size)/, '600'],
              ['Buy', /^You pay/, '200'],
            ][loads % 3];
            for (const [press, field, typed] of [first]) {
              await button(bitcoin, press).tap();
              const at = page.getByRole('textbox', { name: field });
              await at.fill(typed);
              const one = await at.inputValue();
              await at.blur();
              // It may go a moment later too: looked at on every frame for a second.
              const gone = await at.evaluate(
                (el, was) =>
                  new Promise((done) => {
                    const t0 = performance.now();
                    const look = () => {
                      const now = [...document.querySelectorAll('.f-amount input')].at(-1);
                      if (!el.isConnected || now?.value !== was)
                        done(`after ${Math.round(performance.now() - t0)} ms: "${now?.value}", field still there: ${el.isConnected}`);
                      else if (performance.now() - t0 > 1000) done('');
                      else requestAnimationFrame(look);
                    };
                    look();
                  }),
                typed,
              );
              tries++;
              if (one !== typed || gone)
                bad.push(
                  `### load ${loads} ${press} busy ${load.length}: read "${one}", ${gone}\n${[...broke, await at.evaluate(inside).catch((e) => e.message), ...(await page.evaluate(() => window.__log.slice(-90)))].join('\n')}`,
                );
            }
          } catch (e) {
            if (stops++ < 2) bad.unshift(`--- stopped: ${e.message.slice(0, 500)}`);
          } finally {
            for (const l of load) l.kill('SIGKILL');
          }
        }
        const told = `TRIED ${tries} in ${loads} loads, stopped ${stops}, emptied ${bad.filter((x) => x.startsWith('###')).length}`;
        throw new Error([told, ...bad].join('\n'));
      }
      await coin(page);
      const side = buy ? 'Buy' : 'Sell';
      await button(page.getByRole('dialog', { name: 'Bitcoin', exact: true }), side).tap();
      const form = page.getByRole('dialog', { name: side + ' Bitcoin', exact: true });
      const amount = form.getByRole('textbox', { name: buy ? /^You pay/ : /^You sell/ });
      await amount.fill(typed);
      await amount.blur();
      const asked = new Set();
      const review = button(form, 'Review');
      await openReview(form, review, asked, browserWallet);
      const sheet = page.getByRole('dialog', { name: buy ? 'Buy BTC' : 'Sell part of your BTC', exact: true });
      const hold = button(sheet, buy ? /^Hold to buy BTC$/i : /^Hold to sell part of your BTC$/i);
      await allow(sheet, hold, asked, browserWallet);
      return { hold, size: sheet.getByText('Size', { exact: true }).locator('..').locator('b') };
    },
    async () => {
      await page.goto('/home');
      return (owned, shown) => owned.getByText(shown + ' BTC', { exact: true });
    },
    6,
    // The first order opens its receipt by itself. The next one says it in a row.
    (title, wait) => inFull(page, title, wait),
  );
});
