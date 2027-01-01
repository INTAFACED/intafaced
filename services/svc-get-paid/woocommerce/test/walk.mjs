/**
 * The whole way of a web shop, on the buttons a person presses. A seller connects a shop, somebody buys and presses twice, somebody else closes the
 * page, part goes back, and the month is saved as a file. The key stands in no picture and in no line of this.
 *
 *   echo 'await (await kit.webShop()).walk({ t, page, home, print })' > way.js && node tooling/walk/walk.mjs run way.js
 *
 * To try it by hand: `walk.mjs start`, then `const shop = await kit.webShop()`.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { expect } = createRequire(join(process.cwd(), 'package.json'))('@playwright/test');

export async function walk({ t, page, home, print, shop, out }) {
  const into = (name) => `${out}/${name}.png`;
  const must = (what, is, want) => {
    assert.deepEqual(is, want, what);
    print('ok', what, JSON.stringify(is));
  };
  const until = async (what, seconds, test) => {
    const began = Date.now();
    await expect.poll(test, { message: what, timeout: seconds * 1000, intervals: [1000] }).toBe(true);
    print(what, `after ${Math.round((Date.now() - began) / 1000)} s`);
  };

  // ---------------------------------------------------------------- the seller connects it
  await t.go('/my/get-paid');
  await page.getByRole('button', { name: /^Online shop/ }).click();
  await page.getByLabel('Shop name', { exact: true }).fill('Kopi Corner');
  await page.getByLabel('Shop address', { exact: true }).fill(shop.url);
  await t.snap('01-connect');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const values = page.locator('.gr-keys code');
  await values.nth(2).waitFor();
  const [address, wallet, key] = await values.allInnerTexts();
  await values.nth(2).evaluate((e) => (e.style.filter = 'blur(6px)'));
  await t.snap('02-three-values');

  const office = await (await shop.browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await office.goto(`${shop.url}/wp-login.php`);
  await office.fill('#user_login', 'owner');
  await office.fill('#user_pass', shop.password);
  await office.click('#wp-submit');
  await office.waitForURL(/wp-admin/);
  // It is there already. The one that a seller downloads takes its place.
  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download the plugin' }).click()]);
  await zip.saveAs(`${out}/${zip.suggestedFilename()}`);
  await office.goto(`${shop.url}/wp-admin/plugin-install.php?tab=upload`);
  await office.setInputFiles('#pluginzip', `${out}/${zip.suggestedFilename()}`);
  await office.click('#install-plugin-submit');
  await office.getByRole('link', { name: /^Replace \w+ with uploaded/ }).click();
  await office.getByText('Plugin updated successfully.').waitFor();
  await office.goto(`${shop.url}/wp-admin/admin.php?page=wc-settings&tab=checkout&section=intafaced`);
  const field = (name) => office.locator(`[name="woocommerce_intafaced_${name}"]`);
  await field('address').fill(address);
  await field('wallet').fill(wallet);
  await field('key').fill(key);
  await field('enabled').check();
  await office.locator('button[name="save"]').click();
  await office.getByText('Connected. Customers can pay').waitFor();
  await office.screenshot({ path: into('03-plugin-connected') });
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  // ---------------------------------------------------------------- two people buy there
  async function order(things, { film } = {}) {
    const size = { width: 1280, height: 800 };
    const context = await shop.browser.newContext({ viewport: size, ...(film && { recordVideo: { dir: out, size } }) });
    const buyer = await context.newPage();
    await buyer.goto(`${shop.url}/shop/`);
    if (film) await buyer.screenshot({ path: into('04-shop') });
    for (const thing of things) {
      const added = buyer.waitForResponse((r) => r.request().method() === 'POST' && r.ok());
      await buyer.locator('li.product', { hasText: thing }).locator('.add_to_cart_button').click();
      await added;
    }
    await buyer.goto(`${shop.url}/checkout/`);
    await buyer.getByLabel('Email address').fill('guest@example.com');
    await buyer.getByLabel('Country/Region').selectOption({ label: 'Indonesia' });
    await buyer.getByLabel('Province').selectOption({ label: 'Bali' });
    for (const [name, value] of [
      ['First name', 'Sample'],
      ['Last name', 'Guest'],
      ['Address', 'Example Street 1'],
      ['City', 'Ubud'],
      ['Postal code', '80571'],
    ])
      await buyer.getByLabel(name, { exact: true }).fill(value);
    const place = buyer.getByRole('button', { name: 'Place Order' });
    await buyer.getByText('wallet ends in').waitFor();
    await place.scrollIntoViewIfNeeded();
    if (film) await buyer.screenshot({ path: into('05-checkout') });
    await place.click();
    await buyer.waitForURL(/\/pay\//);
    await buyer.getByRole('button', { name: /^Use a new wallet/ }).click();
    const pay = buyer.getByRole('button', { name: /^Pay \$/ });
    await pay.waitFor();
    return { context, buyer, pay, id: Number(/Order (\d+)/.exec(await buyer.locator('body').innerText())[1]) };
  }
  const one = await order(['Coffee beans'], { film: true });
  await one.buyer.screenshot({ path: into('06-pay') });
  await one.pay.dblclick();
  await until('the page says Paid', 30, () =>
    one.buyer
      .getByText(/^(Paid|Received)$/)
      .first()
      .isVisible(),
  );
  await one.buyer.screenshot({ path: into('07-paid') });

  const two = await order(['Coffee beans', 'Ceramic cup']);
  // Their own wallet sends it. Closed before that, nothing has moved, and whoever signed has ten minutes before somebody else can pay.
  const sent = two.buyer.waitForResponse((r) => r.request().postData()?.includes('"eth_sendRawTransaction"') ?? false);
  await two.pay.click();
  await sent;
  await two.context.close();

  const three = await order(['Gift card']);
  await three.context.close();

  const isPaid = (id) => async () => (await shop.order(id)).status === 'processing';
  await until('the first order is paid in the shop', 120, isPaid(one.id));
  await until('so is the one whose page was closed', 120, isPaid(two.id));
  await one.context.close();
  const now = async (id) =>
    (({ status, total, refunds, paymentComplete }) => [status, total, refunds, paymentComplete])(await shop.order(id));
  must('pressed twice, paid once', await now(one.id), ['processing', '19.90', [], 1]);
  must('page closed, paid once', await now(two.id), ['processing', '43.90', [], 1]);
  must('never paid, never counted', await now(three.id), ['pending', '50.00', [], 0]);

  // ---------------------------------------------------------------- part of the first goes back
  await page.locator('.gr-row', { hasText: `Order ${one.id}` }).click();
  await page.getByRole('button', { name: 'Refund', exact: true }).click();
  await page.getByRole('textbox', { name: 'Refund amount' }).fill('7.25');
  await t.snap('08-refund');
  const hold = await page.getByRole('button', { name: 'Hold to refund $7.25' }).boundingBox();
  await page.mouse.move(hold.x + hold.width / 2, hold.y + hold.height / 2);
  await page.mouse.down();
  await until('the refund left', 20, () => page.getByText('$12.65 kept in your wallet.').isVisible());
  await page.mouse.up();
  await until('the shop wrote it down', 60, async () => (await shop.order(one.id)).refunds.length > 0);
  must('refunded in part', await now(one.id), ['processing', '19.90', ['7.25'], 1]);
  await office.goto(`${shop.url}/wp-admin/admin.php?page=wc-orders`);
  await office.screenshot({ path: into('09-shop-orders') });

  // ---------------------------------------------------------------- the month as a file
  await page.getByRole('button', { name: '← Get paid' }).click();
  await page.getByRole('button', { name: /^Online shop/ }).click();
  const coming = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save this month', exact: true }).click();
  const file = `${out}/10-month.csv`;
  await (await coming).saveAs(file);
  const text = await readFile(file, 'utf8');
  await page.getByText('Saved. Received $63.80, refunded $7.25.').waitFor();
  await t.snap('11-online-shop');
  must(
    'the file adds up',
    text.split(/\r?\n/).filter((line) => line.startsWith(',,Total')),
    [',,Total,,,,,,63.80,7.25,56.55,,,,'],
  );
  const phone = await home('phone');
  await phone.page.goto(`${address}/my/get-paid/web`);
  await phone.page.getByText(`Order ${three.id}`).waitFor();
  await phone.snap('12-phone');
}
