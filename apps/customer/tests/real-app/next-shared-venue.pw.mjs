// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, restartWithSetting, toUnits } from './stack.mjs';
import { testDeposit, venueInfo, venueRecord } from './venue.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { nextVenue, wallet, FRONT } from './next-venue.mjs';

const run = nextVenue('shared-device');
const wait = { timeout: 30_000 };

// Catches another person's balance flashing before the right one arrives. A final screenshot would miss it.
test('after sign-out the next person on the same browser sees only their own name and money', async ({ page, context }) => {
  test.setTimeout(300_000);
  const { listed, other } = run.read();
  const { chainId } = await venueInfo();
  const account = async (tab, who, extra, amount) => {
    const { privateKey, owner } = await wallet('BTC-PERP');
    expect(await testDeposit(owner, 'USDC', extra, `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    const summary = (await venueRecord(owner, '/account-summary')).value;
    expect(toUnits(summary.equity)).toBe(toUnits(amount.replace(/[$,]/g, '')));
    await openToTrade(tab, who, privateKey);
    const name = tab.getByRole('button', { name: who.handle, exact: true });
    for (const path of ['/money', '/home']) {
      await tab.goto(path);
      const total =
        path === '/money'
          ? tab.getByRole('region', { name: 'All your money' }).locator('strong')
          : tab
              .getByRole('heading', { name: /^(Everything you have|What could be read|In your trading account)$/ })
              .locator('..')
              .locator('strong');
      for (const reload of [false, true]) {
        if (reload) await tab.reload();
        await expectFront(tab, 'next');
        await expect(name).toBeVisible(wait);
        if (tab !== page && !reload)
          await tab.evaluate(async (old) => {
            const stale = document.createElement('p');
            stale.textContent = old;
            document.body.prepend(stale);
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
            stale.remove();
          }, first);
        await expect(total).toHaveText(amount, { ...wait, useInnerText: true });
      }
    }
    await name.click();
    await tab.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expectFront(tab, 'today');
  };
  const first = '$1,042.67';
  await account(page, listed, '42.67', first);
  restartWithSetting('identity', FRONT, (await api(other)).userId);
  // A second wallet needs its own provider. Keep the same browser profile, including every cache and cookie.
  const next = await context.newPage();
  try {
    let exposed = false;
    await next.exposeFunction('previousPersonShown', () => {
      exposed = true;
    });
    await next.addInitScript(
      ({ handle, first }) => {
        const check = () => {
          const words = document.body?.innerText ?? '';
          if (words.includes(handle) || words.includes(first)) {
            observer.disconnect();
            void window.previousPersonShown();
          }
        };
        const observer = new MutationObserver(check);
        observer.observe(document, { childList: true, subtree: true, characterData: true });
      },
      { handle: listed.handle, first },
    );
    await account(next, other, '13.24', '$1,013.24');
    expect(exposed, 'previous name or total was visible during the second session').toBe(false);
  } finally {
    await next.close();
    restartWithSetting('identity', FRONT, listed.userId);
  }
});
