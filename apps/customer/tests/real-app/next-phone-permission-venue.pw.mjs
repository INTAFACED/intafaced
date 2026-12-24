// World: book, restart
import { test, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo } from './venue.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { button, coin, allow } from './next-phone.mjs';

test.use({ ...devices['iPhone 15'], viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('permission');
function observe() {
  const began = performance.now();
  const out = (window.permissionLog = []);
  const known =
    /^(Review|Choose your wallet|Open your wallet|Allow trading|Agree to the fee|Allow stops|Waiting for your wallet|Hold to (buy|short) BTC)$/i;
  const mark = (k, s) => out.push([Math.round(performance.now() - began), k, known.test(s) ? s : 'other']);
  const labels = () =>
    Array.from(document.querySelectorAll('[role=dialog] button'))
      .map((b) => b.textContent)
      .filter((s) => known.test(s))
      .join('/');
  let last = '';
  new MutationObserver(() => {
    let now = labels();
    if (now !== last) out.push([Math.round(performance.now() - began), 'offers', (last = now)]);
  }).observe(document, { childList: true, subtree: true, characterData: true });
  for (const k of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'click']) {
    addEventListener(k, (e) => mark(k, e.target.closest?.('button')?.textContent), { capture: true, passive: true });
  }
}
for (let n = 0; n < 6; n++)
  test('watch the permission buttons ' + n, async ({ page: first, context }) => {
    test.setTimeout(450_000);
    const { chainId } = await venueInfo();
    await signIn(first, run.read().listed, '/verification');
    for (let i = 0; i < 5; i++) {
      const page = await context.newPage();
      const { privateKey } = await wallet('BTC-PERP');
      const testWallet = await installTestWallet(page, { chainId, privateKey });
      page.setDefaultTimeout(30000);
      await page.addInitScript(observe);
      const posts = [];
      page.on('request', (r) => {
        if (r.method() === 'POST' && r.url().includes('/venue/')) posts.push(new URL(r.url()).pathname.split('/').at(-1));
      });
      try {
        await coin(page);
        const sell = (n + i) % 2 === 0;
        await button(page, sell ? 'Short' : 'Buy').tap();
        const form = page.getByRole('dialog', { name: sell ? 'Short Bitcoin' : 'Buy Bitcoin', exact: true });
        const field = async (name, value) => form.getByRole('textbox', { name }).fill(value);
        if (sell) {
          await field(/^Worth/, '600');
          await field('Stop, a price', '62000');
          await field('Target, a price', '57000');
          await form.getByRole('textbox', { name: 'Target, a price' }).blur();
        } else {
          await field(/^You pay/, '80');
          await form.getByRole('textbox', { name: /^You pay/ }).blur();
        }
        const asked = new Set();
        const review = button(form, 'Review');
        await allow(form, review, asked, testWallet);
        await review.tap();
        const sheet = page.getByRole('dialog', { name: sell ? 'Short BTC' : 'Buy BTC', exact: true });
        await allow(sheet, button(sheet, sell ? /^Hold to short BTC$/i : /^Hold to buy BTC$/i), asked, testWallet);
        console.log('OBSERVED', n, i, posts.join(','), testWallet.requests.length);
      } catch (e) {
        const log = await page.evaluate(() => window.permissionLog);
        console.log('EVENTS', n, i, posts.join(','), testWallet.requests.length, JSON.stringify(log.slice(-46)));
        throw e;
      } finally {
        await page.close();
      }
    }
  });
