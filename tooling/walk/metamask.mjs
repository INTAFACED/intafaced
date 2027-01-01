/**
 * The real MetaMask in a walk: `const mm = await kit.metamask()`, a browser of its own beside the walk's, with MetaMask's published extension and an
 * empty wallet that it makes there. Nobody ever sees its recovery words: the page that would show them is skipped, its password is made here and
 * never said, and both are gone with the machine. Its pages are the walk's own addresses, so it can sign for nothing outside.
 *
 *   mm.t              the page, for the ready steps: await kit.signUp(mm.t, kit.freshTester()), mm.t.go('/home'), mm.t.snap('home')
 *   await mm.asks()   what MetaMask asks now, in its own words, with a picture; null when it asks nothing
 *   await mm.yes()    presses its yes, and answers with what it was asked; also mm.no()
 *   await mm.lock()   await mm.unlock()
 *   await mm.ready(address)   adds t.long, t.close, t.out … for the account at the exchange
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as kit from './kit.mjs';
import { everyday } from './steps.mjs';

/** External: https://github.com/MetaMask/metamask-extension/releases, with the checksum that stands there beside the file. */
const VERSION = '13.61.1';
const SHA256 = '8ca334c5d086f2b269c7f7f820b90ce631282d1074780127b0a06c673f3b3d1c';
const WINDOW = { width: 400, height: 640 };
const YES = ['confirm-footer-button', 'confirm-btn'];
const NO = ['confirm-footer-cancel-button', 'cancel-btn'];

async function extension(dir) {
  const from = `https://github.com/MetaMask/metamask-extension/releases/download/v${VERSION}/metamask-chrome-${VERSION}.zip`;
  const r = await fetch(from, { signal: AbortSignal.timeout(kit.LONG) });
  if (!r.ok) kit.fail(`MetaMask's release answered ${r.status}`);
  const zip = Buffer.from(await r.arrayBuffer());
  const is = createHash('sha256').update(zip).digest('hex');
  if (is !== SHA256) kit.fail(`this is another file than MetaMask ${VERSION}: ${is}`);
  writeFileSync(path.join(dir, 'metamask.zip'), zip);
  const to = path.join(dir, 'extension');
  execFileSync('unzip', ['-q', path.join(dir, 'metamask.zip'), '-d', to]);
  if (!JSON.parse(readFileSync(path.join(to, 'manifest.json'), 'utf8')).version.startsWith(VERSION))
    kit.fail('another version than its name says');
  return to;
}

export async function metamask() {
  const dir = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'metamask-'));
  const at = await extension(dir);
  const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
  // The walk's own browser is the small one without extensions. This is the whole one, and it draws by itself.
  const ctx = await chromium.launchPersistentContext(path.join(dir, 'home'), {
    channel: 'chromium',
    headless: true,
    ...kit.SIZES.laptop,
    baseURL: kit.PUBLIC,
    args: [
      `--disable-extensions-except=${at}`,
      `--load-extension=${at}`,
      `--host-resolver-rules=MAP *.${kit.ZONE}:443 ${kit.here.door}, MAP *.intafaced.com 127.0.0.1:1`,
      `--ignore-certificate-errors-spki-list=${kit.here.spki}`,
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
  // Here it would show the recovery words.
  await press('recovery-phrase-remind-later');
  await own.getByTestId('metametrics-i-agree').waitFor();
  for (const box of await own.locator('input[type=checkbox]').all()) if (await box.isChecked()) await box.click({ force: true });
  await press('metametrics-i-agree');
  await press('onboarding-complete-done');
  // It opens itself beside the page then, and until it did it would come back to this one.
  await kit.wait(2500);
  await own.goto(home('home'));
  await own.getByTestId('account-options-menu-button').waitFor();

  let shots = 0;
  const shot = async (page, name) => {
    await page.screenshot({ type: 'webp', quality: 75, path: path.join(kit.here.out, `${name}.webp`) });
    return `${name}.webp`;
  };
  const one = (page, ids) => page.locator(ids.map((id) => `[data-testid="${id}"]:visible`).join(', ')).first();
  // MetaMask puts its questions beside the page, where no step can press. The same window stands at an address of its own. One that asks something stays
  // as it is: opened anew it can take that for a no.
  let asking = null;
  const open = async () => {
    const question = () => one(asking, [...YES, 'unlock-password']);
    if (asking && !asking.isClosed() && (await kit.vis(question()))) return asking;
    if (!asking || asking.isClosed()) asking = await ctx.newPage();
    await asking.setViewportSize(WINDOW);
    await asking.goto(home('notification'));
    // Its own start page can stand there for a moment before the question does.
    await kit.shows(question(), 4000);
    return asking;
  };
  const asks = async () => {
    const page = await open();
    if (await kit.vis(page.getByTestId('unlock-password'))) return 'It is locked.';
    if (!(await kit.vis(one(page, YES)))) return null;
    // It lets nobody run a script in its page, so only what Playwright reads from outside works there.
    const said = (await page.locator('#app-content').innerText()).replace(/\s+/g, ' ').trim();
    await shot(page, `metamask-${++shots}`);
    return said;
  };
  const answer = async (ids) => {
    const said = await asks();
    if (said === null) return null;
    await one(asking, ids).click();
    await kit.wait(1500);
    return said;
  };
  const page = await ctx.newPage();
  const t = {
    ctx,
    page,
    size: 'laptop',
    mailedCode: kit.mailedCode,
    go: (to) => kit.go(page, to),
    settle: () => kit.settlePage(page),
    snap: (name) => shot(page, `metamask-page-${name}`),
  };
  return {
    t,
    asks,
    yes: () => answer(YES),
    no: () => answer(NO),
    async lock() {
      await own.goto(home('home'));
      await press('account-options-menu-button');
      await press('global-menu-lock');
      await own.getByTestId('unlock-password').waitFor();
    },
    async unlock() {
      const window = await open();
      await window.getByTestId('unlock-password').fill(password);
      await window.getByTestId('unlock-submit').click();
      await kit.wait(2500);
    },
    ready: (address) =>
      Object.assign(
        t,
        everyday(t, () => address.toLowerCase()),
      ),
    close: () => ctx.close(),
  };
}
