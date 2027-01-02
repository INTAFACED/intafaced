/**
 * The real MetaMask, as somebody has it: its published extension in a browser of its own, with an empty wallet made here whose words nobody sees.
 * Every address outside leads to this machine, so what it signs goes to the stand-ins alone. The steps follow tooling/walk/metamask.mjs.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const YES = ['confirm-footer-button', 'confirm-btn', 'confirmation-submit-button', 'page-container-footer-next'];

export async function metamask({ chromium, extension, pictures, say }) {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'metamask-')), {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1100, height: 760 },
    args: [
      '--no-sandbox',
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--host-resolver-rules=MAP * 127.0.0.1',
      '--ignore-certificate-errors',
    ],
  });
  ctx.setDefaultTimeout(20_000);
  const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const home = (page) => `chrome-extension://${new URL(worker.url()).host}/${page}.html`;
  const password = randomBytes(18).toString('base64url');
  const own = await ctx.newPage();
  await own.goto(home('home'));
  const press = (id) => own.getByTestId(id).click();
  await press('onboarding-create-wallet');
  await press('onboarding-create-with-srp-button');
  for (const id of ['create-password-new-input', 'create-password-confirm-input']) await own.getByTestId(id).fill(password);
  await press('create-password-terms');
  await press('create-password-submit');
  await press('passkey-maybe-later-button');
  await press('recovery-phrase-remind-later');
  await own.getByTestId('metametrics-i-agree').waitFor();
  for (const box of await own.locator('input[type=checkbox]').all()) if (await box.isChecked()) await box.click({ force: true });
  await press('metametrics-i-agree');
  await press('onboarding-complete-done');
  await wait(2_500);
  await own.goto(home('home'));
  await own.getByTestId('account-options-menu-button').waitFor();
  say('   MetaMask is there, with an empty wallet');

  let asking = null;
  let shots = 0;
  const one = (page) => page.locator(YES.map((id) => `[data-testid="${id}"]:visible`).join(', ')).first();
  /** What MetaMask asks now, in its own words; null when it asks nothing. */
  const asks = async () => {
    if (!asking || asking.isClosed()) asking = await ctx.newPage();
    if (
      !(await one(asking)
        .isVisible()
        .catch(() => false))
    ) {
      await asking.setViewportSize({ width: 400, height: 760 });
      await asking.goto(home('notification')).catch(() => {});
      await one(asking)
        .waitFor({ timeout: 2_500 })
        .catch(() => {});
    }
    if (
      !(await one(asking)
        .isVisible()
        .catch(() => false))
    )
      return null;
    const said = (await asking.locator('#app-content').innerText()).replace(/\s+/g, ' ').trim();
    if (pictures) await asking.screenshot({ path: path.join(pictures, `metamask-${String((shots += 1)).padStart(2, '0')}.png`) });
    return said;
  };
  /** Opens the page and does what a person does: presses what the page shows and says yes in the wallet, and says both. */
  const open = async (url) => {
    const page = await ctx.newPage();
    const there = await page.goto(url).then(
      () => true,
      () => false,
    );
    let on = there;
    const doing = (async () => {
      let last = '';
      while (on) {
        const words = await page
          .locator('#words')
          .textContent({ timeout: 1_000 })
          .catch(() => '');
        const button = page.locator('#go:visible');
        if (words && words !== last) say(`      page: ${(last = words)}`);
        if (await button.count().catch(() => 0)) await button.click({ timeout: 2_000 }).catch(() => {});
        await wait(400);
        const said = await asks().catch(() => null);
        if (said === null) continue;
        say(`      MetaMask: ${said.slice(0, 900)}`);
        const yes = one(asking);
        for (let i = 0; i < 40 && !(await yes.isEnabled().catch(() => false)); i += 1) {
          // A long text has to be read to its end first.
          await asking
            .locator('[data-testid*="scroll"]:visible')
            .first()
            .click({ timeout: 300 })
            .catch(() => {});
          await wait(250);
        }
        if (await yes.isEnabled().catch(() => false)) await yes.click().catch(() => {});
        else say('      MetaMask: its yes cannot be pressed');
        await wait(1_200);
      }
    })().catch(() => {});
    return {
      close: async () => {
        on = false;
        await doing;
        await page.close().catch(() => {});
      },
    };
  };
  /** Its address, as a page gets it after a yes. */
  const address = async (url) => {
    const page = await ctx.newPage();
    await page.goto(url);
    const got = page.evaluate(() => window.ethereum.request({ method: 'eth_requestAccounts' }));
    for (let i = 0; i < 20; i += 1) {
      const said = await asks();
      if (said !== null) {
        say(`      MetaMask: ${said.slice(0, 300)}`);
        await one(asking).click();
        break;
      }
    }
    const [it] = await got;
    await page.close();
    return it;
  };
  return { open, address, close: () => ctx.close() };
}
