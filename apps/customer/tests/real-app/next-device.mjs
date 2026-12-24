import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, restartWithSetting, toUnits } from './stack.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { testDeposit, venueInfo, venueRecord } from './venue.mjs';
import { expectSignedIn, signOutThere, expectFront, openToTrade } from './next-front.mjs';
import { wallet, FRONT } from './next-venue.mjs';

const wait = { timeout: 30_000 };

export async function switchAccounts(run, page, context, phone) {
  test.setTimeout(300_000);
  const { listed, other } = run.read();
  const { chainId } = await venueInfo();
  const account = async (tab, who, extra, amount) => {
    const { privateKey, owner } = await wallet('BTC-PERP');
    expect(await testDeposit(owner, 'USDC', extra, `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    const summary = (await venueRecord(owner, '/account-summary')).value;
    expect(toUnits(summary.equity)).toBe(toUnits(amount.replace(/[$,]/g, '')));
    if (phone) {
      await installTestWallet(tab, { chainId, privateKey });
      await signIn(tab, who, '/verification');
      await tab.goto('/home');
      await expectFront(tab, 'next');
      await expect(tab.locator('html')).toHaveAttribute('data-phone', '');
      await tab.getByRole('button', { name: /^Open your wallet/ }).tap(wait);
      await expect(tab.getByRole('region', { name: 'What you own' }).getByText('Dollars in trading', { exact: true })).toBeVisible(wait);
    } else await openToTrade(tab, who, privateKey);
    const name = tab.getByRole('button').filter({ has: tab.getByText(who.handle, { exact: true }) });
    for (const path of ['/money', '/home']) {
      await tab.goto(path);
      const total = phone
        ? path === '/money'
          ? tab
              .getByRole('region', { name: 'Where it lies' })
              .getByRole('button', { name: /^Trading\b/ })
              .getByText(/^\$/)
          : tab
              .getByRole('heading', { name: /^(Everything you have|What could be read|In your trading account)$/ })
              .locator('../..')
              .locator('strong')
              .filter({ has: tab.getByRole('img', { name: /^\$/ }) })
        : path === '/money'
          ? tab.getByRole('region', { name: 'All your money' }).locator('strong')
          : tab
              .getByRole('heading', { name: /^(Everything you have|What could be read|In your trading account)$/ })
              .locator('..')
              .locator('strong');
      for (const reload of [false, true]) {
        if (reload) await tab.reload();
        await expectFront(tab, 'next');
        if (!phone) await expectSignedIn(tab, who);
        else if (path === '/home') await expect(name).toBeVisible(wait);
        if (phone) await expect(tab.locator('html')).toHaveAttribute('data-phone', '');
        await expect(total).toHaveText(amount, { ...wait, useInnerText: true });
      }
    }
    if (phone) {
      if (who === other)
        await tab.evaluate((amount) => {
          const stale = document.createElement('b');
          stale.textContent = amount;
          document.body.append(stale);
          return new Promise((resolve) =>
            requestAnimationFrame(() => {
              stale.remove();
              resolve();
            }),
          );
        }, first);
      await name.tap();
      await tab.getByRole('button', { name: 'Sign out', exact: true }).tap(wait);
      const confirm = tab.getByRole('heading', { name: 'Sign out here', exact: true }).locator('..');
      await confirm.getByRole('button', { name: 'Sign out', exact: true }).tap(wait);
    } else await signOutThere(tab);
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
}
